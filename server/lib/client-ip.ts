/**
 * IP klien di belakang reverse proxy (nginx CloudPanel).
 *
 * Nginx memakai `$proxy_add_x_forwarded_for`, yang MENAMBAHKAN alamat asli di ujung kanan header.
 * Entri paling kiri dikirim oleh klien sendiri dan bisa dipalsukan, jadi yang dipakai entri terakhir.
 * Aplikasi hanya listen di 127.0.0.1, sehingga header ini selalu datang dari nginx.
 */
export function pickClientIp(xForwardedFor?: string | null, realIp?: string | null, socketIp?: string | null): string {
  const last = xForwardedFor?.split(',').map((s) => s.trim()).filter(Boolean).at(-1)
  return last || realIp || socketIp || 'unknown'
}
