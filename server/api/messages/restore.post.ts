import { z } from 'zod'
import { getConversation } from '../../services/conversations'
import { restoreMessages } from '../../services/trash'

const bodySchema = z.object({ ids: z.array(z.number().int().positive()).min(1).max(500) })

/** Pulihkan pesan dari Sampah (yang menghapus atau admin). */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const { ids } = await readBodyAs(event, bodySchema)
  const db = useDb()
  const res = await restoreMessages(db, { ids, user }).catch(toResolveHttpError)
  publishTrash('message.restored', res)
  return { ...res, conversation: await getConversation(db, res.conversationId) }
})
