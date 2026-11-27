import { getConversation } from '../../../services/conversations'
import { resolveAll } from '../../../services/resolve'

/** Selesaikan semua pesan belum selesai di percakapan. */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const conversationId = getIdParam(event)
  const db = useDb()
  const res = await resolveAll(db, { conversationId, userId: user.id }).catch(toResolveHttpError)
  publishResolve(res, { id: user.id, name: user.name })
  return { messageIds: res.messageIds, conversation: await getConversation(db, res.conversationId) }
})
