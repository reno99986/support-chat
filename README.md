# SupportChat

Inbox WhatsApp bersama untuk tim support, di atas OpenWA. Spesifikasi lengkap: [docs/SPEC.md](docs/SPEC.md).

## Development

Butuh Node 22 atau 24 LTS dan MySQL/MariaDB.

```bash
cp .env.example .env        # isi NUXT_APP_SECRET dan NUXT_DATABASE_URL
npm install
npm run db:migrate          # buat tabel
npm run seed:admin -- --username admin --name "Admin"
npm run dev                 # http://localhost:3000
```

| Perintah | Fungsi |
|---|---|
| `npm run dev` | Dev server dengan hot reload |
| `npm run build` / `npm start` | Build production / jalankan hasil build |
| `npm test` | Unit test (vitest) |
| `npm run typecheck` | Cek tipe TypeScript |
| `npm run db:generate` | Buat file migrasi baru setelah mengubah `server/db/schema.ts` |
| `npm run db:migrate` | Jalankan migrasi |
| `npm run seed:admin` | Buat admin atau reset password admin |
| `npm run simulate:webhook` | Kirim contoh event OpenWA (bertanda tangan) ke server lokal. Butuh `NUXT_OPENWA_SESSION` dan `NUXT_OPENWA_WEBHOOK_SECRET` di `.env`. Tambahkan `-- --url http://localhost:3999` untuk port lain. |

`npm test` menjalankan test database di `TEST_DATABASE_URL` (harus database `*_test`, isinya dikosongkan setiap test).

## Production

Panduan deploy ke CloudPanel, setup OpenWA, dan tes pasca-deploy: **[docs/DEPLOY.md](docs/DEPLOY.md)**.
Update versi di server cukup `bash scripts/deploy.sh`. Status proses: `GET /api/health`.
