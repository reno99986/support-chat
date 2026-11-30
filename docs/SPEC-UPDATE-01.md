# SupportChat — Spec Update 01

> Status: disetujui · 2026-11-27 (keputusan §B.9 dan §C.11 memakai rekomendasi)
> Melengkapi [`SPEC.md`](SPEC.md) (MVP v1). Bagian SPEC.md yang berubah disebut di setiap fitur.
> Isi: **(A)** Chat baru (sudah jadi) · **(B)** Resolve per pesan + "Diselesaikan oleh" · **(C)** Sinkron riwayat dari WhatsApp

---

## Ringkasan

| # | Fitur | Status | Masalah yang diselesaikan |
|---|---|---|---|
| A | Chat baru | ✅ sudah di `main` (`adabaaf`) | Staff tidak bisa memulai chat ke nomor yang belum pernah menghubungi |
| B | Resolve per pesan | ✅ selesai di kode · milestone 8 | Satu chat (terutama grup) bisa berisi beberapa kendala sekaligus. Status `resolved` per percakapan terlalu kasar, dan tidak tercatat siapa yang menyelesaikan |
| C | Sinkron riwayat | rencana · milestone 9 | Inbox kosong saat pertama dipasang, dan pesan bisa terlewat kalau SupportChat atau OpenWA sempat mati |

---

## A. Chat baru (sudah diimplementasi)

Ringkasan untuk dokumentasi:

- Tombol **Chat baru** di sebelah kotak pencarian inbox. Semua staff bisa memakainya.
- Isian: nomor (format bebas: `0812…`, `+62 812…`, `812…`, `00<kode negara>…`) dan nama (opsional).
- Server menormalkan nomor, lalu mengecek ke OpenWA `GET /sessions/:id/contacts/check/:number`.
  - Tidak terdaftar → `404` "Nomor +62… tidak terdaftar di WhatsApp".
  - Sudah ada percakapan → percakapan lama dibuka. Nama tampilan yang sudah diatur tidak ditimpa.
  - Belum ada → kontak + percakapan `individual` dibuat dengan chat ID kanonis dari WhatsApp.
- Pesan pertama dikirim lewat composer seperti biasa.
- API: `POST /api/conversations` `{ phone, name? }` → `{ id, created }`.

**Perubahan SPEC.md:** §1.3 (bukan lagi "di luar scope"), §6 Percakapan & pesan (endpoint baru).

---

## B. Resolve per pesan + "Diselesaikan oleh"

### B.1 Konsep

Status selesai pindah dari **percakapan** ke **pesan masuk**.

- Setiap pesan masuk dari pelanggan berstatus **belum selesai** sampai ada staff yang menyelesaikannya.
- Saat diselesaikan, SupportChat mencatat **siapa** dan **kapan**. Bubble-nya menampilkan:
  `✓ Diselesaikan oleh Budi · 14:05`
- Status percakapan tidak lagi diubah manual. Status dihitung dari pesannya:
  - ada pesan belum selesai → **Open**
  - semua pesan masuk selesai → **Selesai**
- Pesan baru dari pelanggan otomatis membuat percakapan Open lagi. Perilaku "pesan baru membuka ulang percakapan" tetap sama, hanya penyebabnya sekarang jelas: ada pesan baru yang belum selesai.

Contoh di grup pelanggan:

```
[Andi]  Printer kasir error lagi           ✓ Diselesaikan oleh Budi · 10:12
[Sari]  Stok di cabang 3 belum masuk        ● belum selesai
[Andi]  Makasih min                         ✓ Diselesaikan oleh Budi · 10:12
```

Laporan Sari tetap terlihat menunggu, walaupun Budi sudah menutup laporan Andi.

### B.2 Pesan yang perlu diselesaikan

| Jenis pesan | Perlu diselesaikan? |
|---|---|
| Pesan masuk dari pelanggan (teks, media, stiker, lokasi, kontak, dll.) | Ya |
| Pesan keluar (staff, dari HP, auto-reply) | Tidak |
| Pesan masuk yang ditarik pelanggan (revoked) | Tidak. Otomatis keluar dari hitungan "belum selesai" |
| Notifikasi panggilan (`type = call`) | Ya. Panggilan tak terjawab tetap perlu ditindaklanjuti |
| Pesan hasil sinkron riwayat (§C) | Ikut aturan §C.5 |

Reaksi emoji bukan pesan baru (disimpan di pesan yang direaksi), jadi tidak menambah hitungan.

### B.3 Cara menyelesaikan

1. **Per pesan.** Arahkan kursor (atau tekan lama di HP) ke bubble masuk → menu **Selesaikan**.
   Pilihan di menu:
   - **Selesaikan pesan ini.** Hanya pesan itu.
   - **Selesaikan sampai sini** *(default)*. Pesan itu dan semua pesan belum selesai **sebelumnya**:
     - di chat pribadi: semua pesan masuk sebelumnya;
     - di grup: hanya pesan sebelumnya **dari pengirim yang sama**, supaya laporan anggota lain tidak ikut tertutup.
2. **Selesaikan semua.** Tombol di header chat (menggantikan tombol "Selesai" yang sekarang). Menyelesaikan semua pesan belum selesai di percakapan itu.
3. **Balas & selesaikan** *(opsional, lihat §B.9 pertanyaan 4)*. Saat membalas dengan quote ke pesan yang belum selesai, ada centang "Selesaikan setelah terkirim".

**Membatalkan.** Klik label "Diselesaikan oleh …" → **Batalkan**. Pesan kembali belum selesai.
Yang boleh membatalkan: staff yang menyelesaikan, atau admin. Pesan yang selesai tanpa nama penyelesai (data lama atau riwayat impor) boleh dibatalkan semua staff.

Semua aksi tercatat di pesan (`resolved_by_user_id`, `resolved_at`), dan disiarkan realtime ke semua staff.

### B.4 Tampilan

**Bubble masuk**
- Belum selesai: titik/garis tipis warna amber di sisi kiri bubble.
- Selesai: baris kecil hijau di bawah bubble: `✓ Diselesaikan oleh Budi · 14:05`. Tooltip berisi tanggal lengkap.
  Kalau beberapa pesan berurutan diselesaikan sekaligus oleh orang yang sama, label hanya tampil di bubble **terakhir** dari rangkaian itu, supaya tidak berulang.
- Pesan hasil impor yang dianggap selesai otomatis: label abu-abu `Riwayat` (tanpa nama staff).

**Header chat**
- Chip `3 belum selesai`. Klik → lompat ke pesan belum selesai paling lama.
- Tombol **Selesaikan semua** (nonaktif kalau tidak ada yang belum selesai).
- Kalau semua selesai: teks `Selesai · terakhir oleh Budi, 14:05`.

**Inbox**
- Badge jumlah belum selesai (beda dari badge belum dibaca: belum dibaca = belum dibuka siapa pun; belum selesai = belum ditangani).
- Percakapan selesai menampilkan `Selesai · Budi` di baris cuplikan.
- Filter:

| Filter | Isi |
|---|---|
| Semua | Semua percakapan |
| Menunggu | Ada pesan belum selesai **dan** pesan terakhir dari pelanggan (belum dibalas) |
| Belum selesai | Ada pesan belum selesai (menggantikan filter *Open*) |
| Selesai | Tidak ada pesan belum selesai (menggantikan filter *Resolved*) |
| Grup | Percakapan grup |

### B.5 Model data

```
messages
  + resolved_at          DATETIME(3) NULL
  + resolved_by_user_id  BIGINT NULL → users
  + resolution           ENUM('staff','auto_import','legacy') NULL
       -- staff: diselesaikan staff · auto_import: aturan §C.5 · legacy: migrasi data lama
  + imported             BOOL DEFAULT false   -- baris berasal dari sinkron riwayat
  INDEX (conversation_id, resolved_at)

conversations
  + open_count               INT DEFAULT 0     -- jumlah pesan masuk belum selesai
  + last_resolved_at         DATETIME(3) NULL
  + last_resolved_by_user_id BIGINT NULL → users
  status                     -- tetap ada, tapi DIHITUNG: open_count > 0 ? 'open' : 'resolved'
```

Pesan dianggap **perlu diselesaikan** kalau `direction = 'in' AND is_revoked = false AND resolved_at IS NULL`.

**Konsistensi `open_count`.** `open_count` dan `status` selalu diperbarui di transaksi yang sama dengan perubahan pesan:
- pesan masuk baru → `+1`;
- resolve / unresolve → `−n` / `+n`;
- revoked pada pesan belum selesai → `−1`.

Ada juga fungsi `recountOpen(conversationId)` (hitung ulang dari tabel `messages`) untuk perbaikan, dipanggil di akhir sinkron riwayat dan dari script maintenance.

**Migrasi data lama** (sekali, saat deploy milestone 8):
- percakapan `resolved` → semua pesan masuknya `resolution = 'legacy'`;
- percakapan `open` → pesan masuk **sebelum** pesan keluar terakhir: `legacy`; pesan masuk **setelah** pesan keluar terakhir: tetap belum selesai;
- lalu `open_count` dihitung ulang untuk semua percakapan.

### B.6 API

| Method | Endpoint | Keterangan |
|---|---|---|
| `POST` | `/api/messages/:id/resolve` | Body `{ scope: 'single' \| 'until_here' }` (default `until_here`). Mengembalikan `{ messageIds, conversation }` |
| `DELETE` | `/api/messages/:id/resolve` | Batalkan. Hanya penyelesai atau admin (`403` kalau bukan) |
| `POST` | `/api/conversations/:id/resolve-all` | Selesaikan semua pesan belum selesai |
| `PATCH` | `/api/conversations/:id` | Field `status` **dihapus**. `title` tetap |

`POST /api/conversations/:id/messages` (kirim teks) dan `…/attachments` mendapat field opsional `resolveQuoted: boolean`, untuk *Balas & selesaikan*. Pesan yang di-quote ikut diselesaikan setelah OpenWA mengonfirmasi terkirim.

`GET /api/conversations?filter=` menerima `waiting | unresolved | resolved | group | all`. Nilai lama `open` dipetakan ke `unresolved`.

`ChatMessage` (respons pesan) mendapat:
`resolvedAt`, `resolvedBy: { id, name } | null`, `resolution`, `imported`.

`ConversationSummary` mendapat:
`openCount`, `lastResolvedAt`, `lastResolvedBy: { id, name } | null`.

**SSE baru:** `messages.resolved` `{ conversationId, messageIds, resolvedBy | null }`. `null` berarti dibatalkan. `conversation.updated` tetap dikirim.

### B.7 Aturan lain

- Resolve **tidak** mengirim apa pun ke pelanggan. Ini murni penanda internal.
- Resolve **tidak** mengubah `unread_count`.
- Auto-reply tidak terpengaruh.
- Resolve pada pesan yang sudah selesai tidak mengubah penyelesainya (idempoten).

### B.8 Kriteria terima

- [ ] Menyelesaikan satu pesan di grup tidak menutup laporan anggota grup lain.
- [ ] Label "Diselesaikan oleh <nama staff> · <jam>" muncul di semua browser staff dalam < 2 detik.
- [ ] Pesan baru dari pelanggan pada percakapan yang sudah Selesai membuatnya muncul lagi di filter *Belum selesai*.
- [ ] Pesan yang ditarik pelanggan tidak lagi dihitung belum selesai.
- [ ] Staff tidak bisa membatalkan resolve milik staff lain (`403`), admin bisa.
- [ ] Setelah migrasi, percakapan yang dulu `resolved` tetap Selesai, dan yang `open` hanya menyisakan pesan setelah balasan terakhir.
- [ ] Unit test: perhitungan `open_count` (masuk, resolve, unresolve, revoke, race dua staff resolve bersamaan), scope `until_here` di chat pribadi vs grup, migrasi.

### B.9 Keputusan

1. **Scope default menu Selesaikan:** *sampai sini*. *Pesan ini saja* tetap tersedia di menu.
2. **Batalkan resolve:** hanya staff yang menyelesaikan, atau admin.
3. **Tombol "Buka lagi" percakapan:** dihapus. Status percakapan selalu dihitung dari pesannya.
4. **Balas & selesaikan:** opsional, dikerjakan setelah inti milestone 8 selesai. Kalau dibuat, centangnya default **mati**.

---

### B.10 Tambahan (milestone 8.1)

- **Menu bubble:** klik kanan (PC), tekan lama (HP dan PC, 0,5 detik dengan mouse). Isinya status pesan,
  tiket, Balas, Salin teks, Pilih beberapa pesan. ("Selesaikan sampai sini" dihapus dari UI; endpoint
  `POST /api/messages/:id/resolve` tetap ada.)
- **Status pesan (dropdown):** Belum selesai · Sedang dikerjakan · Sedang dites · Selesai. Dikerjakan/dites
  tetap dihitung belum selesai (`open_count`), dengan subtotal `conversations.progress_count` / `testing_count`.
  Kolom `messages.work_status` (`in_progress`|`testing`), `work_status_at`, `work_status_by_user_id`.
  Menyelesaikan pesan mengosongkan `work_status`. Mengembalikan pesan yang sudah selesai mengikuti aturan
  batalkan (penyelesai atau admin); di mode pilih banyak pesan yang tidak boleh diubah dilewati (`skipped`).
- **Pilih banyak:** pilih pesan lalu Selesaikan / ubah status / salin sekaligus.
  `POST /api/conversations/:id/status` body `{ messageIds, status }`.
- **Hapus percakapan (admin):** menu "⋮" di header chat atau klik kanan di inbox, dengan konfirmasi.
  Menghapus pesan, lampiran (termasuk file di disk), dan catatan dari SupportChat saja; chat di WhatsApp
  tidak terhapus, dan pesan baru membuat percakapan baru. `DELETE /api/conversations/:id`, event SSE
  `conversation.deleted`.

## C. Sinkron riwayat dari WhatsApp

### C.1 Tujuan

1. **Impor awal.** Mengisi inbox dengan chat dan pesan yang sudah ada di WhatsApp sebelum SupportChat dipasang.
2. **Menambal celah.** Mengambil pesan yang terlewat saat SupportChat mati lebih lama dari jendela retry webhook OpenWA (default 3 percobaan, jeda eksponensial mulai 5 detik, ±35 detik total), atau saat OpenWA/session sempat terputus.

Sumber kebenaran tetap WhatsApp di HP nomor support. Riwayat yang sudah dihapus dari HP tidak bisa diambil.

### C.2 Endpoint OpenWA yang dipakai

| Endpoint | Kegunaan |
|---|---|
| `GET /sessions/:id/chats?limit&offset` | Daftar chat, urut terbaru. Memberi `id`, `name`, `kind`, `timestamp` pesan terakhir |
| `GET /sessions/:id/messages/:chatId/history?limit&deep=true` | Pesan satu chat, langsung dari WhatsApp. Maks 100, atau 2000 dengan `deep=true` (tanpa media) |

**Batasan dari OpenWA:**
- Hanya engine **whatsapp-web.js**. Baileys membalas `501`. SupportChat menampilkan "Sinkron riwayat butuh engine whatsapp-web.js".
- Riwayat `deep` tidak membawa isi media, dan endpoint media OpenWA **tidak bisa** mengunduh media hasil backfill (hanya media yang diterima saat session berjalan). Lihat §C.6.
- Pengirim grup ber-ID privasi (`@lid`) tidak diterjemahkan ke nomor telepon di endpoint ini. Nama pengirim diambil dari `contact` kalau ada.
- API key OPERATOR harus diizinkan membaca chat dan pesan untuk session ini.

### C.3 Mode sinkron

| Mode | Pemicu | Cakupan |
|---|---|---|
| **Impor manual** | Admin → WhatsApp → **Sinkron riwayat** | N chat terbaru (default 50, maks 500), M pesan per chat (default 200, maks 2000) |
| **Tambal otomatis** | Session berubah ke `ready` setelah sebelumnya tidak ready, dan saat SupportChat start | Hanya chat yang `timestamp`-nya di `/chats` lebih baru dari `last_message_at` di SupportChat; ambil 100 pesan terakhir per chat itu |

Tambal otomatis bisa dimatikan di Pengaturan (`sync.auto_gap_fill`, default **on**).

Hanya **satu** job sinkron berjalan pada satu waktu. Kalau tambal otomatis terpicu saat impor manual masih berjalan, pemicunya diabaikan (impor manual sudah mencakup chat yang sama).

### C.4 Alur job

1. Ambil `/chats` bertahap (`limit=100`, `offset`), sampai N chat. Lewati `kind = status | channel | broadcast`, dan grup kalau flag `groups` mati.
2. Untuk tiap chat, **berurutan** (bukan paralel, supaya WhatsApp Web tidak terbebani):
   1. Panggil `/history` dengan `deep=true` dan `limit = M`.
   2. Ubah setiap pesan ke format ingest yang sama dengan webhook, dengan mode **impor**:
      - upsert kontak, percakapan, dan pesan berdasarkan `wa_message_id`. Pesan yang sudah ada **dilewati** dan tidak diubah, jadi nama staff pengirim dan status ack tetap;
      - `imported = true`;
      - `fromMe` → `source = 'phone'` (staff pengirim tidak diketahui), `ack_status = 'sent'`;
      - **tidak** memicu auto-reply, notifikasi, atau suara, dan **tidak** menambah `unread_count`;
      - ringkasan percakapan (`last_message_*`) hanya diperbarui kalau pesan impor lebih baru.
   3. Terapkan aturan resolve impor (§C.5), lalu `recountOpen`.
   4. Kirim SSE `conversation.updated` untuk percakapan itu.
   5. Jeda 300 ms. Kalau OpenWA membalas `409`/`503`, coba lagi sampai 3 kali dengan jeda 2 s, 5 s, 10 s. Kalau tetap gagal, chat dicatat gagal dan job lanjut ke chat berikutnya.
3. Simpan ringkasan hasil di `sync_runs`.

Job berjalan di proses Nuxt (sesuai batasan satu instance). Kalau proses restart di tengah job, job ditandai `interrupted` saat start, dan admin bisa menjalankannya lagi. Hasilnya tetap aman karena impor idempoten.

**Pengecekan format ID (wajib saat implementasi).** Dedup bergantung pada `id` dari `/history` yang **sama persis** dengan `id` di webhook `message.received` / `message.sent` (contoh `true_628…@c.us_3EB0…`). Ini harus diuji dengan satu pesan nyata sebelum impor besar. Kalau ternyata berbeda (misalnya `@lid` vs `@c.us`), ID dinormalisasi dulu sebelum dicocokkan.

### C.5 Aturan resolve untuk pesan impor

Supaya impor ratusan chat lama tidak membanjiri filter *Belum selesai*:

- Pesan masuk impor yang **lebih lama** dari pesan keluar terakhir di chat itu → otomatis selesai (`resolution = 'auto_import'`, label `Riwayat`).
- Pesan masuk impor **setelah** pesan keluar terakhir (pelanggan belum dibalas):
  - lebih baru dari **N hari** (default 3, `sync.open_window_days`) → tetap **belum selesai**, supaya tidak terlewat;
  - lebih lama dari itu → otomatis selesai (`auto_import`).
- Pesan yang ditambal otomatis (mode tambal celah) **tidak** pakai batas N hari. Pesan masuk yang terlewat selalu belum selesai, karena memang belum pernah dilihat staff.

### C.6 Media pesan impor

- Attachment dibuat dengan status baru **`unavailable`**. Mimetype, nama file, dan ukuran tetap disimpan kalau ada.
- Bubble menampilkan kartu "📎 dokumen.pdf · Media lama tidak tersedia, lihat di HP".
- *(Opsional, bisa ditunda)* Tombol **Coba ambil media** per chat: memanggil `/history?includeMedia=true&limit=50` (tanpa `deep`), lalu mengisi attachment `unavailable` yang ID pesannya cocok. Ini lambat dan hanya menjangkau 50–100 pesan terakhir.

### C.7 Model data

```
attachments.status  + 'unavailable'

sync_runs
  id, mode ENUM('manual','gap_fill'), started_by_user_id NULL → users,
  params JSON (chats, perChat, includeGroups),
  status ENUM('running','done','failed','cancelled','interrupted'),
  chats_total INT, chats_done INT, chats_failed INT,
  messages_imported INT, messages_skipped INT,
  error TEXT NULL, started_at, finished_at NULL

settings.sync  JSON
  { auto_gap_fill: true, open_window_days: 3, default_chats: 50, default_per_chat: 200 }
```

### C.8 API (admin saja)

| Method | Endpoint | Keterangan |
|---|---|---|
| `POST` | `/api/wa/sync` | Mulai impor manual `{ chats, perChat, includeGroups }`. `409` kalau ada job berjalan |
| `GET` | `/api/wa/sync` | Job terakhir + yang sedang berjalan (progres) |
| `POST` | `/api/wa/sync/cancel` | Hentikan job berjalan. Chat yang sudah diimpor tetap tersimpan |

**SSE:** `sync.progress` `{ runId, status, chatsDone, chatsTotal, messagesImported }`, maksimal 1× per detik. Dikirim ke admin.

### C.9 UI — Admin → WhatsApp

Kartu **Sinkron riwayat**:
- Isian: jumlah chat, pesan per chat, centang "Termasuk grup".
- Tombol **Mulai sinkron** dan **Hentikan**.
- Progress bar: `23 / 50 chat · 1.240 pesan baru · 2 gagal`.
- Riwayat 5 job terakhir: waktu, mode (manual/tambal otomatis), oleh siapa, hasil.
- Teks bantuan: "Media lama tidak ikut diimpor. Pesan lama yang sudah dibalas ditandai Riwayat."

Pengaturan (Admin → Pengaturan): toggle *Tambal otomatis setelah WhatsApp tersambung ulang*, dan *Batas hari pesan impor dianggap belum selesai*.

### C.10 Kriteria terima

- [ ] Impor 50 chat di instalasi kosong mengisi inbox, tanpa notifikasi atau suara di browser staff dan tanpa auto-reply.
- [ ] Menjalankan impor dua kali tidak menghasilkan pesan dobel, dan tidak mengubah nama staff pada pesan yang dikirim lewat SupportChat.
- [ ] Matikan SupportChat 5 menit, kirim 3 pesan dari HP pelanggan, nyalakan lagi: setelah tambal otomatis, ketiga pesan muncul sebagai **belum selesai**.
- [ ] Stop dan start session di OpenWA: tambal otomatis berjalan sekali setelah status kembali `ready`.
- [ ] Di engine Baileys, tombol sinkron menampilkan pesan yang jelas (bukan error mentah).
- [ ] Unit test: pemetaan `IncomingMessage` history → baris pesan, aturan resolve impor (§C.5), dedup dengan webhook, satu job pada satu waktu.

### C.11 Keputusan

1. **Batas default impor manual:** 50 chat × 200 pesan per chat (bisa diubah admin saat menjalankan, maks 500 × 2000).
2. **Batas N hari** pesan impor yang belum dibalas tetap terbuka: **3 hari**.
3. **Engine session:** harus whatsapp-web.js. Dicek sebelum milestone 9 dimulai (lihat catatan di bawah).

---

## Milestone lanjutan

| # | Isi | Hasil yang bisa dicek |
|---|---|---|
| 8 | Resolve per pesan (§B) + migrasi data lama | Grup dengan dua laporan bisa diselesaikan terpisah, label "Diselesaikan oleh" tampil realtime |
| 9 | Sinkron riwayat (§C): impor manual, tambal otomatis, media `unavailable` | Inbox terisi riwayat lama; pesan yang terlewat saat downtime muncul kembali |

Milestone 8 dikerjakan dulu, karena aturan resolve pesan impor (§C.5) bergantung pada kolom resolve dari milestone 8.

**Deploy:** keduanya memerlukan migrasi database (otomatis lewat `scripts/deploy.sh`). Migrasi milestone 8 mengubah data lama (§B.5), jadi **backup database dulu** sebelum deploy.
