import { getConversation } from '../../../services/conversations'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const conversation = await getConversation(useDb(), getIdParam(event))
  if (!conversation) throw createError({ statusCode: 404, message: 'Percakapan tidak ditemukan' })
  return conversation
})
