import { bus } from '../../../services/bus'
import { markConversationRead } from '../../../services/conversations'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const id = getIdParam(event)
  if (!(await markConversationRead(useDb(), id))) {
    throw createError({ statusCode: 404, message: 'Percakapan tidak ditemukan' })
  }
  bus.publish({ type: 'conversation.updated', conversationId: id })
  return { ok: true }
})
