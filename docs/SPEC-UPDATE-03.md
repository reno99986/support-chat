# SPEC-UPDATE-03 — Milestone 12: Sampah (soft delete) & hitungan berbasis tiket

Basis: commit 4211873 (milestone 11: tiket). Migrasi: `0005_trash.sql` (hanya ADD COLUMN / INDEX + menambah nilai enum).

## Keputusan

| Topik | Keputusan |
|---|---|
| Hapus percakapan / pesan | Soft delete ke Sampah, bukan permanen |
| Pesan baru ke percakapan di Sampah | Percakapan dipulihkan otomatis (masuk maupun echo dari HP); pesan yang dibuang per-pesan tetap di Sampah |
| Retensi | Tidak ada hapus otomatis; hapus permanen manual oleh admin |
| Izin | Staff: buang pesan. Admin: buang percakapan. Pulihkan: penghapus atau admin. Hapus permanen & kosongkan: admin |
| Pesan di tiket aktif | Status dikunci mengikuti tiket; 1 tiket aktif = 1 "belum selesai" |
| Tiket dibatalkan / dihapus | Pesannya kembali jadi pesan lepas dengan status terakhirnya |
| Label header | `N belum selesai`, tooltip "x pesan · y tiket" |

## A. Sampah

- Kolom `deleted_at`, `deleted_by_user_id` di `conversations` dan `messages`. `chat_id` tetap unik, sehingga percakapan di Sampah tetap memegang chat-nya; itu dasar pemulihan otomatis.
- Helper `notDeleted(table)` (`server/db/soft-delete.ts`) dipakai di:
  - inbox, unread, pencarian (termasuk full-text);
  - isi chat, kirim pesan / lampiran / catatan, patch percakapan;
  - hitungan;
  - daftar & detail tiket (tiket dari percakapan di Sampah ikut tersembunyi; jumlah pesan tiket tidak menghitung pesan di Sampah).
- Ingest:
  - **Pesan baru** ke percakapan di Sampah memulihkannya dan mengirim SSE `conversation.restored { auto: true }`.
  - **Ack / edit / reaksi / revoke** memperbarui baris di Sampah tanpa memulihkan.
  - **Kiriman ulang / riwayat** untuk `wa_message_id` yang sudah ada (termasuk di Sampah) dilewati.
- "Chat baru" ke nomor yang percakapannya di Sampah juga memulihkannya.
- Setelah buang, pulihkan, atau hapus permanen pesan, nilai berikut dihitung ulang di transaksi yang sama:
  - angka percakapan;
  - `unread_count`, dibatasi ke jumlah pesan masuk setelah balasan terakhir;
  - `last_message_*`.

| Method & path | Izin |
|---|---|
| `DELETE /api/conversations/:id` | admin — sekarang pindah ke Sampah |
| `POST /api/conversations/:id/restore` | penghapus / admin |
| `DELETE /api/conversations/:id/permanent` | admin, hanya untuk yang sudah di Sampah (409 kalau belum) |
| `POST /api/messages/trash { ids }` | staff/admin, satu percakapan |
| `POST /api/messages/restore { ids }` | penghapus / admin; 409 kalau percakapannya masih di Sampah |
| `DELETE /api/messages/permanent { ids }` | admin, menghapus file lampiran di disk; link tiket ikut hilang, tiket kosong tetap ada |
| `GET /api/trash?type=conversation\|message&cursor=&conversationId=` | semua user |
| `POST /api/trash/empty { confirm: "KOSONGKAN" }` | admin |

SSE baru:
- `conversation.restored`, `message.trashed`, `message.restored`.
- `conversation.deleted` sekarang berarti "masuk Sampah". Dengan `permanent: true` artinya dihapus permanen.

UI:
- "Pindahkan ke Sampah" di menu ⋮ chat dan klik kanan daftar (admin).
- "Hapus pesan" di menu bubble dan di mode pilih banyak.
- Toast dengan tombol **Urungkan**.
- Penanda "N pesan di Sampah · Lihat" di chat.
- Halaman `/trash` (ikon di header) dengan tab Percakapan / Pesan.

## B. Hitungan berbasis tiket

```
belum_selesai = pesan_lepas_belum_selesai + tiket_aktif
progress      = pesan_lepas(in_progress) + tiket(in_progress)
testing       = pesan_lepas(testing)     + tiket(testing)
```

- Pesan lepas = pesan masuk yang tidak ditarik, tidak di Sampah, dan tidak ada di tiket aktif.
- Tiket aktif = `open` / `in_progress` / `testing`.
- Status tiket baru: `cancelled` (Dibatalkan). `resolved` = Selesai.

Semua angka dihitung dari sumbernya oleh `recomputeConversationCounts(tx, id)` (`server/services/resolve.ts`). Fungsi ini dipanggil di setiap jalur yang mengubah pesan atau tiket.

Status pesan dikunci:
- **Satu pesan:** resolve, unresolve, atau ubah status untuk pesan di tiket aktif ditolak 409 "Ubah status lewat tiket #T-xxxx".
- **Banyak pesan:** pesan yang terkunci dilewati (`skipped`).
- **UI:** dropdown status di bubble diganti badge tiket plus status tiket.

Perubahan status tiket:
- **Tiket → dikerjakan / dites:** `work_status` pesan disetel sama.
- **Tiket → selesai:** semua pesannya di-resolve dengan `resolution = 'ticket'`.
- **Dibuka lagi:** pesan mengikuti status tiket lagi.
- **Dibatalkan:** pesan tidak diubah, sehingga kembali lepas dengan status terakhirnya. Pesan dari tiket yang dibatalkan boleh dipindah ke tiket lain.
- Auto-selesai tiket dari jalur pesan dihapus, karena pesan terkunci tidak bisa diselesaikan sendiri.

"Selesaikan semua" menyelesaikan semua pesan lepas dan menandai semua tiket aktif Selesai. Dialog konfirmasinya menyebut "x pesan dan y tiket".

Setelah deploy, jalankan sekali `npm run db:recompute` (`scripts/recompute-counts.ts`) untuk memperbaiki angka lama.

## Belum dikerjakan
- Riwayat "dipulihkan otomatis karena pesan baru" hanya dikirim sebagai event SSE. Belum ada tabel riwayat percakapan untuk menyimpannya.
