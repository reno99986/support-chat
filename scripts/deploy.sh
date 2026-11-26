#!/usr/bin/env bash
# Deploy / update SupportChat di server (CloudPanel). Jalankan dari folder repo sebagai site user:
#   bash scripts/deploy.sh
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f .env ] || { echo "File .env belum ada. Salin dari .env.example lalu isi dulu."; exit 1; }
grep -q '^NUXT_APP_SECRET=.\{32,\}' .env || { echo "NUXT_APP_SECRET di .env kosong atau < 32 karakter."; exit 1; }

if [ -d .git ]; then
  echo "→ git pull"
  git pull --ff-only
fi

echo "→ npm ci"
npm ci --no-audit --no-fund

echo "→ build"
npm run build

echo "→ migrasi database"
npm run db:migrate

echo "→ (re)start PM2"
pm2 startOrReload ecosystem.config.cjs --update-env
pm2 save

PORT=$(grep -E '^PORT=' .env | cut -d= -f2 || true)
PORT=${PORT:-3000}
echo "→ cek kesehatan"
for i in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
    echo "✓ SupportChat berjalan di port ${PORT}"
    exit 0
  fi
  sleep 1
done
echo "✗ /api/health tidak merespons. Cek: pm2 logs supportchat --lines 50"
exit 1
