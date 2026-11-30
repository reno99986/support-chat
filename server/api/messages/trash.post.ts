import { z } from 'zod'
import { bus } from '../../services/bus'
import { getConversation } from '../../services/conversations'
import { trashMessages } from '../../services/trash'

const bodySchema = z.object({ ids: z.array(z.number().int().positive()).min(1).max(500) })

/** Buang pesan ke Sampah (staff/admin). Semua pesan harus dari satu percakapan. Tidak menghapus di WhatsApp. */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const { ids } = await readBodyAs(event, bodySchema)
  const db = useDb()
  const res = await trashMessages(db, { ids, user }).catch(toResolveHttpError)
  publishTrash('message.trashed', res)
  return { ...res, conversation: await getConversation(db, res.conversationId) }
})
