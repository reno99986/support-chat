import { z } from 'zod'
import { getConversation } from '../../../services/conversations'
import { setMessagesStatus } from '../../../services/resolve'

const bodySchema = z.object({
  messageIds: z.array(z.number().int().positive()).min(1).max(500),
  status: z.enum(['open', 'in_progress', 'testing', 'resolved']),
})

/** Ubah status pesan masuk (dropdown per pesan & mode pilih banyak). */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const conversationId = getIdParam(event)
  const { messageIds, status } = await readBodyAs(event, bodySchema)
  const db = useDb()
  const res = await setMessagesStatus(db, { conversationId, messageIds, status, user }).catch(toResolveHttpError)
  publishResolve(res, status === 'resolved' ? { id: user.id, name: user.name } : null)
  return { messageIds: res.messageIds, skipped: res.skipped, conversation: await getConversation(db, res.conversationId) }
})
