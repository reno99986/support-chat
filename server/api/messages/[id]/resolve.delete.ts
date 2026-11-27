import { getConversation } from '../../../services/conversations'
import { unresolveMessage } from '../../../services/resolve'

/** Batalkan resolve: hanya penyelesai atau admin. */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const messageId = getIdParam(event)
  const db = useDb()
  const res = await unresolveMessage(db, { messageId, user }).catch(toResolveHttpError)
  publishResolve(res, null)
  return { messageIds: res.messageIds, conversation: await getConversation(db, res.conversationId) }
})
