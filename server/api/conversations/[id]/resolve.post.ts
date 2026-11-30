import { z } from 'zod'
import { getConversation } from '../../../services/conversations'
import { resolveMessages } from '../../../services/resolve'

const bodySchema = z.object({ messageIds: z.array(z.number().int().positive()).min(1).max(500) })

/** Selesaikan pesan-pesan yang dipilih (mode pilih banyak). */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const conversationId = getIdParam(event)
  const { messageIds } = await readBodyAs(event, bodySchema)
  const db = useDb()
  const res = await resolveMessages(db, { conversationId, messageIds, userId: user.id }).catch(toResolveHttpError)
  publishResolve(res, { id: user.id, name: user.name })
  return { messageIds: res.messageIds, conversation: await getConversation(db, res.conversationId) }
})
