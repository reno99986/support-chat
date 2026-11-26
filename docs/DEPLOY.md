# Deploy SupportChat ke CloudPanel

Panduan langkah demi langkah untuk memasang SupportChat di `https://support.inotive.my.id`, lalu
menyambungkannya ke OpenWA di `https://wa.inotive.my.id`. Perkiraan waktu: 30–45 menit.

> Ringkasan: buat **database** dan **site Node.js** di CloudPanel → taruh kode → isi `.env` →
> `bash scripts/deploy.sh` → buat admin → atur **OpenWA** (session, API key, webhook) → tes.

---

## 0. Yang perlu disiapkan

- Akses admin CloudPanel dan SSH ke server.
- DNS `support.inotive.my.id` (record A/AAAA) sudah mengarah ke IP server. Ini perlu supaya sertifikat Let's Encrypt bisa diterbitkan.
- Akses dashboard OpenWA (`wa.inotive.my.id`) dan HP nomor WhatsApp support.
- Tempat menyimpan kode, pilih salah satu:
  - **(disarankan)** repo Git privat (GitHub/GitLab) yang bisa di-clone dari server, misalnya dengan *deploy key* read-only;
  - atau salin langsung dari laptop dengan `rsync` (lihat langkah 3B).

---

## 1. Database

CloudPanel → **Databases** (atau menu site → *Databases*) → **Add Database**:

| Isian | Contoh |
|---|---|
| Database name | `supportchat` |
| User name | `supportchat` |
| Password | buat yang acak dan kuat |

Catat ketiganya. Connection string-nya nanti:
`mysql://supportchat:<password>@127.0.0.1:3306/supportchat`

> Kalau password mengandung karakter seperti `@ : / ? #`, encode dulu (mis. `@` → `%40`) atau pakai password alfanumerik panjang.

---

## 2. Site Node.js

CloudPanel → **Sites** → **Add Site** → **Create a Node.js Site**:

| Isian | Nilai |
|---|---|
| Domain Name | `support.inotive.my.id` |
| Node.js Version | **22 LTS** atau **24 LTS** |
| App Port | `3000` (kalau sudah dipakai site lain, pilih port lain lalu samakan `PORT` di `.env`) |
| Site User / Password | mis. `supportchat` |

Setelah site jadi:

1. **SSL/TLS** → *Actions* → **New Let's Encrypt Certificate** → Create.
2. **Vhost** → tambahkan dua hal berikut di blok `server { … }` yang memakai `listen 443`, lalu **Save**:

   ```nginx
   # Upload attachment (batas aplikasi default 16 MB, maksimal 64 MB)
   client_max_body_size 70M;

   # Realtime (Server-Sent Events): jangan di-buffer, biarkan koneksi terbuka lama
   location /api/events {
     proxy_pass http://127.0.0.1:3000;   # samakan dengan App Port
     proxy_http_version 1.1;
     proxy_set_header Host $host;
     proxy_set_header X-Real-IP $remote_addr;
     proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
     proxy_set_header X-Forwarded-Proto $scheme;
     proxy_set_header Connection '';
     proxy_buffering off;
     proxy_cache off;
     proxy_read_timeout 1h;
   }
   ```

   Blok `location /` bawaan template CloudPanel (yang memakai `proxy_pass` ke App Port) **jangan diubah**.
   Pastikan blok itu meneruskan `X-Forwarded-For $proxy_add_x_forwarded_for`. Pembatas login memakai
   alamat IP paling kanan dari header itu.

---

## 3. Kode

SSH sebagai **site user** (bukan root):

```bash
ssh supportchat@<ip-server>
cd ~/htdocs/support.inotive.my.id
```

> CloudPanel biasanya sudah membuat folder ini (kadang berisi file contoh). Pastikan folder kosong sebelum clone.

### 3A. Lewat Git (disarankan)

```bash
git clone <url-repo-privat> .
```

### 3B. Lewat rsync dari laptop

Jalankan di laptop, dari folder `SupportChat`:

```bash
rsync -az --delete --exclude node_modules --exclude .nuxt --exclude .output --exclude storage --exclude .env ./ supportchat@<ip-server>:~/htdocs/support.inotive.my.id/
```

Lalu cek bahwa PM2 tersedia untuk site user. Kalau belum ada, pasang:

```bash
node -v        # harus v22.x atau v24.x
npm install -g pm2
```

---

## 4. File `.env`

```bash
cp .env.example .env
mkdir -p ~/supportchat-storage
openssl rand -base64 48      # pakai untuk NUXT_APP_SECRET
openssl rand -hex 32         # pakai untuk NUXT_OPENWA_WEBHOOK_SECRET
nano .env
```

Isi:

```env
HOST=127.0.0.1
PORT=3000

NUXT_APP_SECRET=<hasil openssl rand -base64 48>
NUXT_DATABASE_URL=mysql://supportchat:<password>@127.0.0.1:3306/supportchat

NUXT_OPENWA_BASE_URL=https://wa.inotive.my.id/api
NUXT_OPENWA_API_KEY=            # diisi di langkah 6
NUXT_OPENWA_SESSION=            # diisi di langkah 6 (session ID / UUID)
NUXT_OPENWA_WEBHOOK_SECRET=<hasil openssl rand -hex 32>

NUXT_STORAGE_DIR=/home/supportchat/supportchat-storage
```

Hapus baris `TEST_DATABASE_URL` di server. Test jangan pernah dijalankan di production.

```bash
chmod 600 .env
```

> `NUXT_APP_SECRET` mengenkripsi cookie login. Kalau diganti, semua user otomatis logout.

---

## 5. Build, migrasi, jalankan

```bash
bash scripts/deploy.sh
```

Script ini menjalankan: `git pull` (kalau repo Git) → `npm ci` → `npm run build` → `npm run db:migrate`
→ `pm2 startOrReload ecosystem.config.cjs` → `pm2 save` → cek `GET /api/health`.
Hasil akhirnya harus `✓ SupportChat berjalan di port 3000`.

**Admin pertama:**

```bash
npm run seed:admin -- --username admin --name "Nama Kamu"
```

Password diminta secara interaktif (minimal 8 karakter).

**Auto-start setelah server reboot.** CloudPanel → site → **Cron Jobs** → tambah:

| Field | Nilai |
|---|---|
| Schedule | `@reboot` |
| Command | `bash -lc "pm2 resurrect"` |

(Kalau punya akses root, `pm2 startup` lalu jalankan perintah yang dicetaknya juga bisa.)

Sekarang buka `https://support.inotive.my.id`, lalu login sebagai admin. Banner WhatsApp masih merah karena OpenWA belum diatur.

---

## 6. OpenWA (manual, sekali saja)

SupportChat **tidak pernah** membuat, menghapus, atau logout session. Semua langkah ini dilakukan di dashboard OpenWA.

1. **Session**: buat session baru, mis. `support`, engine **whatsapp-web.js**. Start, lalu scan QR dari HP nomor support (WhatsApp → *Perangkat tertaut* → *Tautkan perangkat*) sampai status **ready**. Catat **session ID** (UUID).
2. **API key**: buat key dengan role **OPERATOR** dan *allowed sessions* hanya session tadi. Salin key-nya (hanya tampil sekali).
3. **Webhook** pada session tersebut:
   - URL: `https://support.inotive.my.id/webhook/openwa`
   - Secret: **sama persis** dengan `NUXT_OPENWA_WEBHOOK_SECRET`
   - Events: `message.received`, `message.sent`, `message.ack`, `message.failed`, `message.revoked`, `message.edited`, `message.reaction`, `session.status`, `session.disconnected`, `session.qr`
4. *(Disarankan)* di env OpenWA: `WEBHOOK_CONTACT_DETAILS=true` supaya nama kontak lebih lengkap. Kalau nanti batas upload dinaikkan di atas 16 MB, naikkan juga `BODY_SIZE_LIMIT` OpenWA.

Kembali ke server SupportChat:

```bash
nano .env      # isi NUXT_OPENWA_API_KEY dan NUXT_OPENWA_SESSION
pm2 restart supportchat --update-env
```

---

## 7. Tes setelah deploy

| # | Langkah | Hasil yang diharapkan |
|---|---|---|
| 1 | `curl https://support.inotive.my.id/api/health` | `{"ok":true}` |
| 2 | Admin → **WhatsApp** → *Tes koneksi* | Status **Tersambung**, nomor & nama profil tampil |
| 3 | Dari HP lain, kirim WA ke nomor support | Muncul di inbox < 2 detik tanpa refresh |
| 4 | Balas dari SupportChat | Sampai di HP pengirim, centang berubah sampai biru |
| 5 | Balas langsung dari HP nomor support | Muncul di inbox dengan label "dari HP" |
| 6 | Kirim gambar > 1 MB dari pelanggan | Gambar tampil (diunduh lewat endpoint media OpenWA) |
| 7 | Kirim attachment dari SupportChat | Terkirim dan tampil di HP pelanggan |
| 8 | Buka chat yang sama di dua akun | Tampil "X sedang melihat / mengetik…" |
| 9 | Admin → Akun → buat akun staff, login di browser lain | Staff bisa membaca dan membalas |
| 10 | Pesan di grup yang berisi nomor support | Muncul sebagai percakapan grup dengan nama grup |

Kalau semua lolos, buat akun untuk semua staff, lalu atur **Pengaturan** (fitur, jam kerja, auto-reply) dan **Template**.

---

## 8. Update versi

```bash
cd ~/htdocs/support.inotive.my.id
bash scripts/deploy.sh          # (rsync dulu dari laptop kalau tidak pakai Git)
```

Migrasi database berjalan otomatis. Satu-satunya downtime adalah restart PM2 (beberapa detik). Setelah itu browser staff tersambung ulang sendiri.

---

## 9. Backup

- **Database**: CloudPanel → Databases → *Export*, atau jadwalkan backup database di CloudPanel.
- **File attachment**: folder `NUXT_STORAGE_DIR` (`~/supportchat-storage`). Masukkan ke backup CloudPanel / rsync ke tempat lain.
- **`.env`**: simpan salinannya di password manager. Tanpa `NUXT_APP_SECRET` yang sama, semua user harus login ulang.

---

## 10. Troubleshooting

| Gejala | Cek |
|---|---|
| 502 Bad Gateway | `pm2 status`, `pm2 logs supportchat --lines 100`; App Port di CloudPanel = `PORT` di `.env` |
| Pesan baru tidak muncul otomatis (harus refresh) | Blok `location /api/events` di vhost (langkah 2); DevTools → Network → `events` harus status 200 dan terus terbuka |
| Pesan WA tidak masuk sama sekali | Log webhook di dashboard OpenWA: **401** = secret tidak sama; **503** = env `NUXT_OPENWA_*` kosong; respons `ignored: session` = `NUXT_OPENWA_SESSION` bukan session ID yang benar |
| "API key OpenWA ditolak" saat membalas | Key salah/dicabut, atau `allowedSessions` tidak mencakup session ini |
| "WhatsApp sedang tidak tersambung" | Session OpenWA tidak `ready`. Admin → WhatsApp untuk scan QR ulang |
| Upload gagal "413" | `client_max_body_size` di vhost; batas upload di Pengaturan; `BODY_SIZE_LIMIT` OpenWA |
| Gambar dari pelanggan "gagal diunduh" | OpenWA tidak menyimpan media itu. Klik "coba lagi"; cek pengaturan penyimpanan media di OpenWA |
| Semua user ter-logout setelah update | `NUXT_APP_SECRET` berubah |

**Batasan:** jalankan **satu instance saja** (sudah diatur di `ecosystem.config.cjs`). Event realtime dan presence disimpan di memori proses.
