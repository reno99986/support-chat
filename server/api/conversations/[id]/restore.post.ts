import { bus } from '../../../services/bus'
import { getConversation } from '../../../services/conversations'
import { restoreConversation } from '../../../services/trash'

/** Pulihkan percakapan dari Sampah (yang menghapus atau admin). */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const conversationId = getIdParam(event)
  const db = useDb()
  await restoreConversation(db, { conversationId, user }).catch(toResolveHttpError)
  bus.publish({ type: 'conversation.restored', conversationId })
  bus.publish({ type: 'tickets.changed', conversationId })
  return { conversation: await getConversation(db, conversationId) }
})
