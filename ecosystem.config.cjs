// Konfigurasi PM2 untuk production (CloudPanel). Jalankan dari folder repo:
//   pm2 startOrReload ecosystem.config.cjs && pm2 save
module.exports = {
  apps: [
    {
      name: 'supportchat',
      script: '.output/server/index.mjs',
      // .env dibaca oleh Node sendiri (Node >= 22), jadi rahasia tidak perlu ditulis di file ini.
      node_args: '--env-file=.env',
      // Event bus realtime (SSE) dan presence ada di memori: WAJIB satu instance.
      instances: 1,
      exec_mode: 'fork',
      // HOST & PORT diatur di .env (nilai yang sudah ada di environment tidak ditimpa --env-file).
      env: { NODE_ENV: 'production' },
      max_memory_restart: '512M',
      kill_timeout: 5000,
      time: true,
    },
  ],
}
