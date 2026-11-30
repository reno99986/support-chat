import { bus } from '../../../services/bus'
import { trashConversation } from '../../../services/trash'

/** Pindahkan percakapan ke Sampah (admin). Bisa dipulihkan; pesan baru dari chat ini memulihkannya otomatis. */
export default defineEventHandler(async (event) => {
  const user = await requireAdmin(event)
  const conversationId = getIdParam(event)
  if (!(await trashConversation(useDb(), { conversationId, user }))) {
    throw createError({ statusCode: 404, message: 'Percakapan tidak ditemukan' })
  }
  bus.publish({ type: 'conversation.deleted', conversationId })
  bus.publish({ type: 'tickets.changed', conversationId })
  return { ok: true }
})
