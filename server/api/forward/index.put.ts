import { z } from 'zod'
import { bus } from '../../services/bus'
import { ForwardError, MAX_SOURCES, getForwardSettings, saveForwardSettings } from '../../services/forward'

const bodySchema = z.object({
  enabled: z.boolean(),
  delayMinutes: z.number().int().min(1).max(240),
  targetChatId: z.string().regex(/@g\.us$/, 'Tujuan harus grup WhatsApp').max(191).nullable(),
  businessHoursOnly: z.boolean(),
  maxPerRun: z.number().int().min(1).max(20),
  sourceChatIds: z.array(z.string().min(1).max(191)).max(MAX_SOURCES).default([]),
})

/** Simpan pengaturan pengingat (admin). Grup tujuan otomatis ditandai internal. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const body = await readBodyAs(event, bodySchema)
  const db = useDb()
  const prev = await getForwardSettings(db)
  try {
    await saveForwardSettings(db, body)
  } catch (err) {
    if (err instanceof ForwardError) throw createError({ statusCode: err.statusCode, message: err.message })
    throw err
  }
  // Grup tujuan lama/baru berubah status internal: segarkan inbox.
  for (const chatId of new Set([prev.targetChatId, body.targetChatId])) {
    if (!chatId) continue
    const id = await conversationIdByChat(db, chatId)
    if (id) bus.publish({ type: 'conversation.updated', conversationId: id })
  }
  return getForwardSettings(db)
})
