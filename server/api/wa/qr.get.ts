/** QR untuk scan ulang (PNG data URL dari OpenWA). */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  try {
    const { qrCode, status } = await useOpenwa().getQr()
    return { qrCode: qrCode ?? null, status: status ?? null }
  } catch (err) {
    const status = (err as { status?: number }).status
    if (status === 400) return { qrCode: null, status: null, message: 'QR belum tersedia (session belum di-start, atau sudah tersambung)' }
    throw createError({ statusCode: 502, message: 'Gagal mengambil QR dari OpenWA' })
  }
})
