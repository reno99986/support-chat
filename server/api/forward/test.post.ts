import { describeOpenwaError } from '../../services/openwa'
import { ForwardError, getForwardSettings, sendTestReminder } from '../../services/forward'

/** Kirim pesan tes ke grup tujuan yang sudah disimpan (admin). */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const db = useDb()
  const s = await getForwardSettings(db)
  if (!s.targetChatId) throw createError({ statusCode: 400, message: 'Simpan grup tujuan dulu' })
  try {
    await sendTestReminder({ db, openwa: useOpenwa() }, s.targetChatId)
  } catch (err) {
    if (err instanceof ForwardError) throw createError({ statusCode: err.statusCode, message: err.message })
    const { statusCode, message } = describeOpenwaError(err)
    throw createError({ statusCode, message: `Gagal kirim ke grup: ${message}` })
  }
  return { ok: true }
})
