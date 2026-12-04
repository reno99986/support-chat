# SPEC-UPDATE-04 — Milestone 13: Pengingat "belum dibalas" ke grup

Basis: commit 2854223 (milestone 12). Menggantikan rencana milestone 10 (forward ke nomor pribadi per staff), yang belum pernah diimplementasi.

## Ringkasan

Kalau pesan masuk di sebuah percakapan belum dibuka atau dibalas siapa pun selama N menit (default 5), SupportChat mengirim satu pesan pengingat dari nomor support ke grup WhatsApp tim. Pengingat ini bukan forward pesan mentah, melainkan pesan teks buatan SupportChat. Isinya:
- judul percakapan;
- maksimal 3 cuplikan pesan (sisanya ditulis "+N pesan lainnya");
- link ke percakapan.

## Keputusan (default spec dipakai)

| # | Keputusan |
|---|---|
| 1 | Semua percakapan, atau hanya **percakapan asal** yang dipilih admin (`settings.forward.sourceChatIds`, grup maupun pribadi; kosong = semua). Bisa juga dimatikan per percakapan (panel Info → "Pengingat ke grup") |
| 2 | Satu grup tujuan global (`settings.forward.targetChatId`) |
| 3 | Sekali per episode; tidak kirim ulang kalau masih belum dibuka |
| 4 | 24 jam; opsi "Hanya di jam kerja" memakai `business_hours` |
| 5 | 3 cuplikan per percakapan |
| §4.5 | Opsi "hanya jika menyebut/me-reply nomor support" **belum dibuat** (perlu konfirmasi pemilik) |

## Episode

- **Mulai:** pesan masuk mengisi `conversations.unread_since` dengan `COALESCE(unread_since, waktu pesan)`. Grup internal tidak pernah memulai episode.
- **Berakhir:** `unread_since` dan `forwarded_at` dikosongkan saat:
  - percakapan dibuka (`markConversationRead`);
  - ada balasan keluar yang lebih baru dari staff atau dari HP.
- **Bukan balasan:** auto-reply dan pesan pengingat sendiri (`source = 'forward'`). Keduanya tidak mengubah unread maupun episode.
- **Tanpa backfill:** episode lama tidak diisi dari data sebelumnya. Episode yang lebih tua dari 24 jam diabaikan.

## Worker (`server/plugins/forward.ts` → `runForward` di `server/services/forward.ts`)

Worker berjalan tiap 60 detik, dengan putaran pertama 30 detik setelah start. Timer dibersihkan di hook `close`.

1. Berhenti kalau fitur mati, grup tujuan belum dipilih, atau (dengan opsi jam kerja) di luar jam kerja.
2. Pilih kandidat yang memenuhi semua syarat berikut:
   - `unread_since` ≤ sekarang − jeda, dan ≥ sekarang − 24 jam;
   - `forwarded_at` masih NULL;
   - tidak di Sampah;
   - `forward_mode = 'default'` dan bukan percakapan internal;
   - status open dan `unread_count` > 0;
   - bukan grup tujuan itu sendiri;
   - kalau `sourceChatIds` diisi: `chat_id` termasuk di daftar itu.
3. Kalau WhatsApp belum `ready` (status tersimpan, atau dicek langsung ke OpenWA), lewati tanpa menandai apa pun.
4. Klaim tiap kandidat dengan `UPDATE … SET forwarded_at = now WHERE forwarded_at IS NULL`. Hanya yang berhasil diklaim yang dikirim.
5. Kirim satu pesan digest: maksimal `maxPerRun` percakapan dirinci, sisanya ditulis "…dan N percakapan lain".
6. Catat hasilnya di `notification_forwards`.
   - **Gagal pertama:** klaim dilepas, lalu dicoba sekali lagi di putaran berikutnya.
   - **Gagal kedua:** berhenti.
7. Echo pengingat dicatat di percakapan grup tujuan dengan `source = 'forward'`.

Format pesan dibuat oleh `renderReminder()`, fungsi murni yang punya unit test:
- format WhatsApp `*tebal*` dan `_miring_`;
- cuplikan maksimal 100 karakter;
- label media sama dengan preview di inbox;
- karakter `* _ ~ \`` di teks pelanggan diganti karakter yang mirip;
- jam memakai `business_hours.timezone`;
- panjang total maksimal 3.000 karakter (jumlah cuplikan dikurangi kalau perlu).

## Grup internal

Grup yang dipilih sebagai tujuan otomatis ditandai `is_internal = 1`. Grup tujuan lama dikembalikan jadi percakapan biasa. Grup internal:
- tidak memicu pengingat maupun auto-reply;
- tidak dihitung di unread global (judul tab browser);
- tidak membunyikan notifikasi staff (event `message.created` membawa `internal: true`);
- disembunyikan dari inbox, kecuali di filter **Internal**.

## Admin

Pengaturan ada di **Admin → Pengingat** (`/admin/reminders`):
- toggle aktif (default **mati**);
- pilihan grup tujuan, diambil dari percakapan grup yang ada;
- **percakapan asal** (pilih banyak, grup atau chat pribadi, bisa dicari). Kosong = semua percakapan. Grup tujuan otomatis dibuang dari daftar asal; maksimal 200;
- jeda (menit) dan jumlah maksimal percakapan per pesan;
- opsi "Hanya di jam kerja";
- tombol **Kirim tes**;
- riwayat 20 pengingat terakhir.

API (admin): `GET/PUT /api/forward`, `POST /api/forward/test`.

## Migrasi `0006_forward.sql`

Isinya hanya CREATE TABLE, ADD COLUMN, dan menambah nilai enum:
- `conversations`: kolom `unread_since`, `forwarded_at`, `forward_mode`, `is_internal`, plus index `unread_since`;
- `messages.source`: nilai baru `'forward'`;
- tabel baru `notification_forwards`.

Env baru: `NUXT_PUBLIC_APP_URL=https://support.inotive.my.id`. Tanpa variabel ini, pengingat tetap terkirim tapi tanpa link.

## Perbaikan error lama di log produksi (§4.6)

- **`TypeError: Cannot read properties of undefined (reading 'id')` (27 Nov)**
  - **Penyebab:** respons `send-text` dan echo `message.sent` menyisipkan `wa_message_id` yang sama hampir bersamaan. Pihak yang kalah mendapat ER_DUP_ENTRY, lalu membaca ulang dengan consistent read. Karena snapshot REPEATABLE READ berasal dari awal transaksi, baris yang baru di-commit tidak terlihat.
  - **Perbaikan:** pembacaan ulang setelah duplikat memakai `FOR UPDATE` (locking read) di `insertMessageOnce`, `findOrCreateConversation`, dan `upsertContact`.
  - **Test:** ada test regresi. Tanpa perbaikan, test ini menghasilkan TypeError yang sama.
- **"Gagal update conversations" di webhook (29 Nov)**
  - **Dugaan penyebab:** deadlock antar-webhook pada baris percakapan yang sama.
  - **Perbaikan:** webhook sekarang mengulang ingest saat `ER_LOCK_DEADLOCK` atau `ER_LOCK_WAIT_TIMEOUT`.
  - **Log:** sekarang hanya mencatat kode dan pesan driver MySQL (`describeDbError`). Sebelumnya pesan error Drizzle memuat SQL lengkap beserta params yang berisi isi pesan pelanggan.

## Batasan yang diketahui

- Kalau echo `message.sent` milik **auto-reply** tiba sebelum respons `send-text`, echo itu sempat tercatat sebagai "dari HP" dan mengakhiri episode. Akibatnya pengingat tidak terkirim untuk episode itu. Ini jarang terjadi, karena respons OpenWA biasanya datang lebih dulu.
- Obrolan antar-anggota di grup pelanggan juga memulai episode (§4.5). Mitigasinya: sekali per episode, dan pengingat bisa dimatikan per percakapan.
