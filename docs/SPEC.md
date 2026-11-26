# SupportChat — Spesifikasi MVP

> Status: draft v1 · 2026-11-26
> Stack: Nuxt (satu proses, `ssr: false`) · MySQL · Drizzle ORM · deploy di CloudPanel
> Alamat: `https://support.inotive.my.id`

---

## 1. Ringkasan

### 1.1 Masalah
Satu nomor WhatsApp support perlu dipakai oleh 6–7 staff atau lebih sekaligus. WhatsApp hanya mengizinkan 1 HP + 4 perangkat tertaut per nomor.

### 1.2 Solusi
OpenWA (sudah berjalan di `wa.inotive.my.id`) memakai **satu** slot perangkat tertaut dan meneruskan semua event pesan lewat webhook ke **SupportChat**. SupportChat adalah web app tempat semua staff membaca dan membalas bersama, tanpa batas jumlah staff.

```
Pelanggan ──WA──► Nomor Support ◄──── OpenWA (session support, 1 linked device)
                                          │ webhook (HMAC)          ▲ REST send-*
                                          ▼                          │
                                   SupportChat (Nuxt, 1 proses) ─────┘
                                     │  MySQL · disk storage
                                     │  SSE realtime
                                     ▼
                              Browser staff 1..N
```

### 1.3 Di luar scope MVP
- Lebih dari satu nomor WhatsApp
- Aplikasi mobile native (web sudah responsif)
- SLA, laporan, statistik performa staff
- Assign otomatis atau round-robin, sistem claim
- Integrasi dengan sistem lain (CRM, Eppenda, dan sebagainya)
- Impor riwayat chat sebelum OpenWA tersambung
- Membuat atau menghapus session WhatsApp dari SupportChat (dilakukan manual di OpenWA, lihat §4.1)

---

## 2. Peran & hak akses

Ada dua peran: **admin** dan **staff**. Admin sekaligus "superadmin" yang mengatur fitur.

| Aksi | Staff | Admin |
|---|:-:|:-:|
| Lihat semua percakapan (pribadi & grup) | ✓ | ✓ |
| Balas teks & attachment, ubah status open/resolved | ✓ | ✓ |
| Edit nama tampilan kontak / judul percakapan | ✓ | ✓ |
| Tulis catatan internal, pakai template balasan *(jika fitur aktif)* | ✓ | ✓ |
| Hapus catatan internal | milik sendiri | semua |
| Kelola template balasan | – | ✓ |
| Kelola akun (buat, ubah, nonaktifkan, reset password) | – | ✓ |
| Feature flags, jam kerja, auto-reply, batas upload | – | ✓ |
| Lihat status session WhatsApp & QR scan ulang | – | ✓ |

Semua staff **bebas membalas** percakapan mana pun, tanpa claim. Tabrakan balasan dicegah dengan indikator presence (§3.1).

---

## 3. Fitur

### 3.1 Inti (selalu aktif)

**Inbox**
- Daftar percakapan, urut berdasarkan `last_message_at` terbaru
- Filter: *Semua*, *Menunggu balasan* (pesan terakhir dari pelanggan dan status `open`), *Open*, *Resolved*, *Grup*
- Pencarian berdasarkan nama kontak, nomor, judul grup, atau isi pesan
- Badge jumlah belum dibaca, cuplikan pesan terakhir, ikon grup

**Tampilan chat**
- Bubble masuk/keluar dengan waktu
- Pesan keluar menampilkan pengirimnya: nama staff, "dari HP" (balasan langsung dari HP pemilik nomor), atau "Auto-reply"
- Status ack: ⏱ pending · ✓ sent · ✓✓ delivered · ✓✓ biru read · ⚠ failed
- Penanda *pesan dihapus* (revoked) dan *diedit*
- Reaksi emoji tampil kecil di bubble
- Reply/quote: balas pesan tertentu dengan `quotedMessageId`
- Grup: nama pengirim tampil di atas setiap bubble masuk
- Riwayat dimuat bertahap saat di-scroll ke atas (infinite scroll)

**Composer**
- Teks maksimal 4096 karakter. Enter untuk kirim, Shift+Enter untuk baris baru
- Lampiran: gambar, video, audio, dokumen, dengan caption maksimal 1024 karakter
- Pilih file lewat tombol, drag & drop, atau paste gambar

**Status percakapan**
- `open` / `resolved`, diubah manual oleh staff
- Pesan baru dari pelanggan otomatis membuka ulang percakapan yang `resolved`

**Indikator presence (pengganti claim)**
- Staff lain melihat "**Budi** sedang melihat" atau "**Budi** sedang mengetik…" di header chat dan di item inbox
- Dikirim lewat heartbeat setiap 5 detik dan kedaluwarsa setelah 15 detik

**Banner status WhatsApp**
- Kalau session tidak `ready`, semua user melihat banner merah: "WhatsApp terputus, hubungi admin". Admin mendapat link ke panel WhatsApp.

### 3.2 Feature flags (bisa di-enable/disable admin)

Disimpan di `settings.features` dan diubah di halaman **Admin → Pengaturan**. Setiap flag dicek di **server** (endpoint menolak dengan `403 feature_disabled`) dan di **UI** (elemen disembunyikan). Perubahan disiarkan lewat SSE `settings.updated`, sehingga langsung berlaku tanpa reload.

| Flag | Default | Perilaku |
|---|:-:|---|
| `groups` | on | Chat grup masuk inbox. Kalau off, event dari `@g.us` diabaikan (percakapan grup lama tetap ada, tapi tidak menerima pesan baru). |
| `notes` | on | Catatan internal per percakapan, hanya terlihat oleh staff |
| `canned_responses` | on | Template balasan, dipanggil dengan mengetik `/shortcut` di composer, lalu dipilih dari popup |
| `notifications` | on | Notifikasi desktop + suara untuk pesan masuk baru. Setiap user bisa mematikan suara untuk dirinya sendiri (disimpan di localStorage). |
| `auto_reply` | off | Balasan otomatis di luar jam kerja (lihat §3.3) |

### 3.3 Auto-reply luar jam kerja

- **Jam kerja:** diatur per hari (Senin–Minggu), masing-masing berisi beberapa rentang `HH:mm–HH:mm` atau ditandai libur. Zona waktu `Asia/Jakarta`.
- **Pemicu:** pesan masuk dari pelanggan di luar jam kerja.
- **Batas:** maksimal sekali per percakapan per **cooldown** (default 12 jam, bisa diatur), dicatat di `conversations.auto_reply_sent_at`.
- **Grup:** default tidak dikirim ke grup (opsi `auto_reply.include_groups`).
- **Isi:** teks bebas yang diatur admin, dengan placeholder `{nama}` dan `{jam_buka}` (jam buka berikutnya).
- Pesan auto-reply tercatat dengan `source = auto_reply`.
- **Pengaman:** klaim cooldown dilakukan dengan satu `UPDATE` bersyarat, jadi webhook yang datang bersamaan hanya menghasilkan satu balasan. Kalau pengiriman ke OpenWA gagal, klaim dikembalikan. Pesan yang lebih tua dari 10 menit (mis. sinkron riwayat setelah reconnect) tidak dibalas. `{nama}` jatuh ke "Kak" kalau nama tidak diketahui; `{jam_buka}` berbentuk "hari ini/besok/Senin pukul 08:00".

---

## 4. Integrasi OpenWA

Referensi: `OpenWA/docs/06-api-specification.md` §6.3 (media), §6.4.8 (webhooks), §6.6 (events & delivery).

### 4.1 Setup manual (sekali, dilakukan admin di dashboard OpenWA)

SupportChat **tidak pernah** membuat, menghapus, atau logout session.

1. **Buat session**, misalnya bernama `support`, dengan engine **`whatsapp-web.js`** (risiko ban lebih rendah dibanding Baileys).
2. **Scan QR** dari HP nomor support sampai status `ready`. Catat **session ID** (UUID) yang muncul.
3. **Buat API key** dengan role **OPERATOR** dan `allowedSessions` = session tersebut saja.
4. **Daftarkan webhook** pada session tersebut:
   - URL: `https://support.inotive.my.id/webhook/openwa`
   - Secret: string acak minimal 32 karakter, sama dengan `NUXT_OPENWA_WEBHOOK_SECRET`
   - Events: `message.received`, `message.sent`, `message.ack`, `message.failed`, `message.revoked`, `message.edited`, `message.reaction`, `session.status`, `session.disconnected`, `session.qr`
5. *(Disarankan)* set `WEBHOOK_CONTACT_DETAILS=true` di env OpenWA supaya nama kontak lebih lengkap.
6. Isi env SupportChat: `NUXT_OPENWA_BASE_URL`, `NUXT_OPENWA_API_KEY`, `NUXT_OPENWA_SESSION` (session **ID**), `NUXT_OPENWA_WEBHOOK_SECRET`.

Halaman **Admin → WhatsApp** menyediakan tombol **"Tes koneksi"** yang memanggil `GET /api/sessions/:id` untuk memastikan API key dan session ID benar.

### 4.2 Menerima webhook — `POST /webhook/openwa`

Urutan pemrosesan:
1. Baca **raw body**, lalu verifikasi `X-OpenWA-Signature: sha256=<hex>` (HMAC-SHA256 atas raw body dengan secret) memakai `timingSafeEqual`. Kalau tidak cocok, balas `401`.
2. Cek `body.sessionId` sama dengan `NUXT_OPENWA_SESSION`. Kalau berbeda, balas `200` dan abaikan.
3. **Dedup:** `INSERT IGNORE` ke `webhook_events` dengan key `X-OpenWA-Idempotency-Key`. Kalau sudah ada, balas `200` tanpa memproses ulang.
4. Proses event (§4.3) di dalam transaksi DB, lalu balas **`200` secepatnya**. Pekerjaan lambat (download media, ambil nama grup, kirim auto-reply) dijalankan async setelah respons.
5. Kalau pemrosesan gagal, hapus baris dedup dan balas `500` supaya OpenWA mencoba lagi.

Pengiriman dari OpenWA bersifat **at-least-once**, jadi semua operasi harus idempotent (upsert berdasarkan `wa_message_id`).

### 4.3 Pemetaan event

| Event | Aksi |
|---|---|
| `message.received` / `message.sent` | Abaikan kalau `kind` ∈ {`status`, `channel`, `broadcast`} atau `isStatusBroadcast`. Abaikan grup kalau flag `groups` off. Upsert `conversations` berdasarkan `chatId` (tipe `group` jika `isGroup`). Upsert `contacts` dari pengirim (`author` untuk grup, `from` untuk chat pribadi; pakai `senderPhone` jika ID-nya `@lid`; nama dari `contact.name`/`pushName`). Upsert `messages` berdasarkan `id`: `direction = fromMe ? out : in`. Pesan keluar tanpa staff tercatat diberi `source = phone`. Jika `hasMedia`, buat `attachments` dengan `status = pending` (§4.5). Untuk pesan masuk: update `last_message_*`, naikkan `unread_count`, buka ulang jika resolved, picu auto-reply (§3.3). Broadcast SSE. |
| `message.ack` | Update `ack_status = data.status` berdasarkan `messageId`. Status tidak boleh mundur (read tidak kembali ke delivered). |
| `message.failed` | `ack_status = failed` |
| `message.revoked` | Cari pesan dengan `revokedId ?? id`, lalu set `is_revoked = true` (body asli tetap disimpan untuk audit, tapi UI menampilkan "pesan dihapus"). |
| `message.edited` | Cari pesan dengan `messageId`, lalu update `body` dan `edited_at`. |
| `message.reaction` | Update `reactions`: pakai snapshot `reactions` kalau ada. Kalau tidak ada, terapkan `senderId → reaction` (string kosong berarti hapus). |
| `session.status` / `session.disconnected` / `session.qr` | Simpan ke `settings.wa_status` `{ status, reason?, updatedAt }` (QR tidak disimpan), lalu broadcast SSE `wa.status`. |

**Nama grup:** saat percakapan grup baru dibuat, ambil secara async `GET /api/sessions/:id/groups/:groupId` lalu simpan `name` sebagai `title`. Sebelum berhasil, judul sementara adalah `chatId`.

### 4.4 Mengirim pesan

| Jenis | Endpoint OpenWA |
|---|---|
| Teks | `POST /api/sessions/:id/messages/send-text` `{ chatId, text, quotedMessageId? }` |
| Gambar (`image/*`, kecuali svg) | `send-image` |
| Video (`video/*`) | `send-video` |
| Audio (`audio/*`) | `send-audio` |
| Lainnya | `send-document` |

Media dikirim dengan body `{ chatId, base64, mimetype, filename, caption?, quotedMessageId? }`.

**Mencegah pesan dobel (race respons vs echo):**
1. Respons OpenWA `201 { messageId, timestamp }` → `INSERT … ON DUPLICATE KEY UPDATE` berdasarkan `wa_message_id`, set `user_id`, `source = staff`.
2. Echo `message.sent` dari webhook juga melakukan upsert berdasarkan `wa_message_id`, tapi **tidak pernah menimpa** `user_id` atau `source` yang sudah berisi `staff`/`auto_reply`.
3. Urutan mana pun yang datang duluan, hasilnya satu baris dengan pengirim yang benar.

Kalau pengiriman gagal (4xx/5xx/timeout), API SupportChat membalas error dan UI menampilkan pesan gagal dengan tombol "kirim ulang". Pesan gagal tidak disimpan sebagai terkirim.

`201` dari OpenWA berarti *diterima*, belum *terkirim*. Status sebenarnya datang lewat `message.ack`.

### 4.5 Media

**Masuk:**
1. Saat webhook diterima, buat `attachments` dengan `status = pending`, isi `mimetype`, `filename`, `size_bytes` dari `data.media` jika ada.
2. Secara async:
   - Jika ada base64 inline di `data.media.data`, langsung decode dan simpan.
   - Jika `omitted: true` atau tidak ada inline, ambil dari `GET /api/sessions/:id/messages/:chatId/:messageId/media`.
3. Simpan ke `NUXT_STORAGE_DIR/YYYY/MM/<uuid>.<ext>`, lalu set `status = stored`. Broadcast `message.updated`.
4. Kalau gagal, set `status = failed` dan isi `error`. UI menampilkan tombol **"Coba lagi"** (`POST /api/attachments/:id/retry`). Kalau OpenWA membalas `404` (media melebihi batas dan dibuang), set `status = too_large`.

**Keluar:**
1. Upload multipart ke SupportChat. Server mengecek ukuran ≤ `upload_max_mb` (default **16 MB**) dan menolak kalau lebih.
2. Simpan ke disk, lalu kirim ke OpenWA sebagai base64.
3. Batas 16 MB dipilih karena `BODY_SIZE_LIMIT` OpenWA default 25 MB, dan base64 membengkak ×4/3, jadi praktisnya sekitar 18 MB. Kalau batas ingin dinaikkan, naikkan juga `BODY_SIZE_LIMIT` di OpenWA.

**Tampilan:** gambar dan video tampil sebagai preview (gambar bisa diperbesar), audio dengan player, dokumen sebagai kartu nama file + ukuran + tombol unduh. Voice note `.ogg/opus` diputar dengan `<audio>`; Safari mungkin tidak mendukung, jadi selalu ada tombol unduh.

---

## 5. Model data (MySQL, Drizzle)

Semua tabel memakai `id BIGINT UNSIGNED AUTO_INCREMENT`, kecuali disebut lain. Waktu disimpan sebagai `DATETIME(3)` UTC. Charset `utf8mb4` (untuk emoji).

```
users
  id, name, username UNIQUE, password_hash, role ENUM('admin','staff'),
  is_active BOOL, last_seen_at, created_at, updated_at

contacts
  id, wa_id UNIQUE (mis. 628xx@c.us / xx@lid), phone NULL,
  push_name NULL, display_name NULL (override manual), created_at, updated_at

conversations
  id, chat_id UNIQUE, type ENUM('individual','group'), title NULL,
  contact_id NULL → contacts (untuk individual),
  status ENUM('open','resolved') DEFAULT 'open',
  last_message_at, last_message_preview VARCHAR(200), last_message_direction ENUM('in','out'),
  unread_count INT DEFAULT 0,
  last_replied_by_user_id NULL → users,
  auto_reply_sent_at NULL, created_at, updated_at
  INDEX (status, last_message_at)

messages
  id, conversation_id → conversations, wa_message_id VARCHAR(191) UNIQUE NULL,
  direction ENUM('in','out'), source ENUM('customer','staff','phone','auto_reply'),
  user_id NULL → users,
  sender_wa_id NULL, sender_name NULL,
  type VARCHAR(32), body TEXT, quoted_wa_message_id NULL,
  ack_status ENUM('pending','sent','delivered','read','failed') NULL,
  is_revoked BOOL DEFAULT false, edited_at NULL, reactions JSON NULL,
  wa_timestamp DATETIME(3), created_at
  INDEX (conversation_id, wa_timestamp)
  FULLTEXT (body)

attachments
  id, message_id → messages, mimetype, filename NULL, size_bytes NULL,
  storage_path NULL, status ENUM('pending','stored','failed','too_large'),
  error NULL, created_at, updated_at

notes
  id, conversation_id → conversations, user_id → users, body TEXT, created_at

canned_responses
  id, shortcut VARCHAR(50) UNIQUE, title, body TEXT, created_by → users,
  created_at, updated_at

settings
  key VARCHAR(64) PK, value JSON, updated_at
  -- features, business_hours, auto_reply, upload_max_mb, wa_status

webhook_events
  idempotency_key VARCHAR(191) PK, event VARCHAR(64), received_at
  -- dibersihkan otomatis setelah 7 hari
```

**Catatan:**
- `unread_count` dihitung **global** per percakapan dan direset ke 0 saat ada staff yang membuka chat. Jumlah staff kecil, jadi read state per user tidak dibuat.
- Nama yang tampil untuk kontak: `display_name ?? push_name ?? phone`.

---

## 6. API SupportChat

Semua endpoint di bawah `/api` wajib login (cookie session), kecuali `/api/auth/login`. Body dalam JSON, kecuali upload (multipart). Validasi input memakai zod. Format error: `{ statusCode, message, data?: { code } }`.

### Auth
| Method | Path | Keterangan |
|---|---|---|
| POST | `/api/auth/login` | `{ username, password }`. Rate limit 5 kali gagal per 15 menit per IP+username. |
| POST | `/api/auth/logout` | |
| GET | `/api/auth/me` | User aktif + feature flags + upload limit |

### Percakapan & pesan
| Method | Path | Keterangan |
|---|---|---|
| GET | `/api/conversations` | `?filter=all\|waiting\|open\|resolved\|group&q=&cursor=` (paging dengan cursor, 30 item per halaman) |
| GET | `/api/conversations/:id` | Detail + info kontak/grup |
| PATCH | `/api/conversations/:id` | `{ status?, title? }` |
| POST | `/api/conversations/:id/read` | Reset `unread_count` |
| GET | `/api/conversations/:id/messages` | `?before=<messageId>`, 50 per halaman, sudah termasuk data attachment |
| POST | `/api/conversations/:id/messages` | `{ text, quotedMessageId? }` |
| POST | `/api/conversations/:id/attachments` | multipart `file`, `caption?`, `quotedMessageId?` |
| POST | `/api/conversations/:id/presence` | `{ state: 'viewing'\|'typing' }` |
| PATCH | `/api/contacts/:id` | `{ displayName }` |

### Attachment
| Method | Path | Keterangan |
|---|---|---|
| GET | `/api/attachments/:id` | Stream file. Dikirim `inline` hanya untuk image/video/audio yang aman, selain itu `attachment`. Header `nosniff`. |
| POST | `/api/attachments/:id/retry` | Ulangi download media yang gagal |

### Fitur opsional
| Method | Path | Flag | Keterangan |
|---|---|---|---|
| GET/POST | `/api/conversations/:id/notes` | `notes` | |
| DELETE | `/api/notes/:id` | `notes` | Penulis catatan atau admin |
| GET | `/api/canned-responses` | `canned_responses` | Semua user. Admin tetap bisa membaca walau flag mati (untuk menyiapkan template). |
| POST/PATCH/DELETE | `/api/canned-responses[/:id]` | – | Admin. `{ shortcut, title, body }`; placeholder `{nama}` diisi di composer. |
| GET | `/api/conversations/unread` | – | `{ conversations }`: jumlah percakapan belum dibaca, untuk judul tab browser |

### Admin
| Method | Path | Keterangan |
|---|---|---|
| GET/POST | `/api/users` | |
| PATCH | `/api/users/:id` | `{ name?, role?, isActive? }`. Admin tidak bisa menonaktifkan dirinya sendiri atau admin terakhir. |
| POST | `/api/users/:id/reset-password` | `{ password }` |
| GET/PUT | `/api/settings` | features, business_hours, auto_reply, upload_max_mb |
| GET | `/api/wa/status` | Proxy `GET /api/sessions/:id` (status, phone, pushName, lastError) |
| GET | `/api/wa/qr` | Proxy `GET /api/sessions/:id/qr` (untuk scan ulang) |

### Realtime — `GET /api/events` (SSE)
- Wajib login. Header `Content-Type: text/event-stream`, `Cache-Control: no-cache`, `X-Accel-Buffering: no`.
- Komentar ping setiap 25 detik supaya koneksi tidak ditutup proxy.
- Event yang dikirim:

| Event | Payload |
|---|---|
| `message.created` | `{ conversationId, messageId, direction? }`; client mengambil pesannya lewat `?ids=` |
| `message.updated` | `{ conversationId, messageId }` (ack, revoked, edited, reactions, status attachment) |
| `conversation.updated` | ringkasan untuk item inbox |
| `notes.changed` | `{ conversationId }` (catatan ditambah/dihapus) |
| `canned.changed` | template balasan berubah |
| `presence` | `{ conversationId, userId, name, state }` |
| `wa.status` | `{ status, reason? }` |
| `settings.updated` | features & limit terbaru |

- Client reconnect otomatis (bawaan `EventSource`). Setelah reconnect, client memuat ulang daftar inbox dan chat yang sedang terbuka, untuk mengejar event yang terlewat.

### Webhook
| Method | Path | Keterangan |
|---|---|---|
| POST | `/webhook/openwa` | Publik, diverifikasi dengan HMAC (§4.2) |

---

## 7. UI

Vue 3 + Nuxt (`ssr: false`). Library komponen: **Nuxt UI** (Tailwind), supaya cepat dan konsisten.

| Halaman | Isi |
|---|---|
| `/login` | Form username + password |
| `/` | **Kiri:** filter, pencarian, daftar percakapan. **Tengah:** header (nama, nomor/grup, presence, tombol resolve), riwayat chat, composer. **Kanan** (bisa ditutup): info kontak/grup, edit nama tampilan, catatan internal. |
| `/admin/users` | Tabel akun, buat/ubah/nonaktifkan, reset password |
| `/admin/templates` | CRUD template balasan |
| `/admin/settings` | Toggle feature flags, editor jam kerja, teks auto-reply + cooldown, batas upload |
| `/admin/whatsapp` | Status session, nomor, error terakhir, QR kalau tidak `ready`, tombol "Tes koneksi" |

- **Responsif:** di layar < 768px, daftar dan chat tampil bergantian, dan panel kanan menjadi drawer.
- **Notifikasi** (jika flag aktif): `Notification` API untuk pesan masuk saat tab tidak fokus atau chat lain sedang dibuka, suara pendek, dan jumlah belum dibaca di judul tab.
- Bahasa UI: Indonesia.

---

## 8. Keamanan & privasi

- API key OpenWA dan secret webhook hanya ada di env server dan tidak pernah dikirim ke browser.
- Webhook diverifikasi dengan HMAC atas raw body dan dibandingkan dengan `timingSafeEqual`.
- Password di-hash (scrypt, lewat `nuxt-auth-utils`). Session berupa cookie terenkripsi `HttpOnly`, `Secure`, `SameSite=Lax`, berlaku 7 hari.
- Endpoint yang mengubah data hanya menerima `application/json` atau `multipart/form-data`, yang bersama `SameSite=Lax` cukup sebagai mitigasi CSRF.
- User yang dinonaktifkan langsung tertolak di request berikutnya (status dicek ulang di DB, di-cache 30 detik).
- File disimpan di luar web root dan hanya bisa diakses lewat `/api/attachments/:id` setelah login. Nama file di disk berupa UUID, nama asli hanya ada di DB. SVG/HTML/JS selalu dikirim sebagai `attachment`.
- Isi pesan dan nomor pelanggan tidak ditulis ke log aplikasi. Log hanya berisi ID.
- Jejak audit: `messages.user_id` mencatat siapa mengirim apa, dan `notes.user_id` mencatat siapa menulis catatan.

---

## 9. Deploy (CloudPanel)

1. **Database:** buat database + user MySQL lewat CloudPanel.
2. **Site:** tambah site **Node.js** dengan domain `support.inotive.my.id`, port aplikasi `3000`, lalu aktifkan SSL Let's Encrypt.
3. **Kode:** clone repo ke direktori site, lalu `npm ci && npm run build`.
4. **Env** (`.env` di direktori site):
   ```env
   NUXT_APP_SECRET=<acak ≥32 karakter>
   NUXT_DATABASE_URL=mysql://user:pass@127.0.0.1:3306/supportchat
   NUXT_OPENWA_BASE_URL=https://wa.inotive.my.id/api
   NUXT_OPENWA_API_KEY=<API key OPERATOR>
   NUXT_OPENWA_SESSION=<session ID / UUID>
   NUXT_OPENWA_WEBHOOK_SECRET=<sama dengan secret webhook di OpenWA>
   NUXT_STORAGE_DIR=/home/<site-user>/supportchat-storage
   ```
5. **Migrasi:** `npm run db:migrate` (`drizzle-kit migrate`).
6. **Admin pertama:** `npm run seed:admin -- --username admin --name "Admin"` (password diminta secara interaktif).
7. **Jalankan:** PM2 `pm2 start .output/server/index.mjs --name supportchat`, lalu `pm2 save`.
8. **OpenWA:** jalankan checklist §4.1.
9. **Backup:** ikutkan database MySQL dan folder `NUXT_STORAGE_DIR` ke backup CloudPanel.

**Update versi:** `git pull && npm ci && npm run build && npm run db:migrate && pm2 restart supportchat`

**Batasan:** hanya **satu instance**, karena event bus SSE ada di memori proses. Ini cukup untuk skala puluhan staff.

---

## 10. Struktur proyek

```
SupportChat/
├─ docs/SPEC.md
├─ nuxt.config.ts            # ssr:false, runtimeConfig, modules (nuxt-auth-utils, @nuxt/ui)
├─ drizzle.config.ts
├─ package.json
├─ server/
│  ├─ api/                   # endpoint §6 (file-based routing)
│  ├─ routes/webhook/openwa.post.ts
│  ├─ db/
│  │  ├─ schema.ts
│  │  ├─ client.ts
│  │  └─ migrations/
│  ├─ services/
│  │  ├─ openwa.ts           # client REST OpenWA (send, media, session, group)
│  │  ├─ ingest.ts           # pemetaan event webhook → DB
│  │  ├─ media.ts            # download/simpan/stream file
│  │  ├─ autoreply.ts        # jam kerja + cooldown
│  │  ├─ bus.ts              # event bus SSE di memori
│  │  ├─ presence.ts
│  │  └─ settings.ts         # baca/tulis settings + cache + cek flag
│  └─ utils/
│     ├─ auth.ts             # requireUser, requireAdmin, requireFeature
│     └─ hmac.ts
├─ app/
│  ├─ pages/                 # login, index, admin/*
│  ├─ components/            # ConversationList, ChatView, Composer, MessageBubble, ...
│  └─ composables/           # useEvents (SSE), useFeatures, usePresence
├─ scripts/seed-admin.ts
└─ tests/                    # vitest
```

---

## 11. Milestone

| # | Isi | Hasil yang bisa dicek |
|---|---|---|
| 1 | Scaffold Nuxt + Drizzle + MySQL, auth, seed admin | Login dan logout berjalan |
| 2 | Webhook ingest (HMAC, dedup, upsert, grup) + inbox baca-saja | Pesan dari HP muncul di inbox setelah refresh |
| 3 | Balas teks, SSE realtime, ack, presence, status open/resolved | Chat dua arah realtime di dua browser |
| 4 | Attachment masuk & keluar | Kirim dan terima foto, PDF, voice note |
| 5 | Admin: users, settings & feature flags, panel WhatsApp | Admin mengelola staff dan mematikan/menyalakan fitur |
| 6 | Fitur opsional: catatan, template, notifikasi, auto-reply | Semua flag berfungsi on dan off |
| 7 | Deploy CloudPanel + setup manual OpenWA (§4.1) | Berjalan di `support.inotive.my.id` dengan nomor asli |

---

## 12. Kriteria terima

- [ ] Pesan pelanggan muncul di semua browser staff yang terbuka dalam waktu < 2 detik tanpa refresh.
- [ ] Balasan staff sampai di WhatsApp pelanggan, ack berubah sampai *read*, dan nama staff tercatat.
- [ ] Balasan langsung dari HP pemilik nomor ikut tampil dengan label "dari HP".
- [ ] Webhook yang dikirim ulang dengan idempotency key sama tidak menghasilkan pesan dobel. Respons send dan echo `message.sent` menghasilkan satu baris.
- [ ] Pesan dari grup tampil sebagai satu percakapan grup dengan nama pengirim per pesan.
- [ ] Gambar dari pelanggan berukuran > 1 MB tetap tersimpan (lewat endpoint media OpenWA).
- [ ] Upload di atas batas ditolak dengan pesan yang jelas.
- [ ] Mematikan flag langsung menyembunyikan fitur di UI semua user, dan endpoint-nya membalas `403`.
- [ ] Auto-reply hanya terkirim sekali per percakapan di luar jam kerja (selama cooldown), dan tidak terkirim ke grup kecuali diaktifkan.
- [ ] Kalau session WA di-logout dari HP, banner muncul di semua user dan admin bisa melihat QR untuk scan ulang.
- [ ] Staff tidak bisa membuka halaman atau endpoint admin (`403`).

**Unit test (vitest):** verifikasi HMAC, pemetaan setiap event ke DB, race upsert (respons send vs echo), ack tidak mundur, kalkulasi jam kerja + cooldown auto-reply, pemilihan endpoint `send-*` berdasarkan mimetype.

---

## 13. Pertanyaan terbuka

1. Perlukah retensi data, misalnya attachment dihapus otomatis setelah X bulan? Default MVP: disimpan selamanya.
2. Perlukah ekspor percakapan (PDF/CSV)? Default MVP: tidak.
3. Apakah staff boleh menghapus pesan yang sudah terkirim (revoke)? Default MVP: tidak.
