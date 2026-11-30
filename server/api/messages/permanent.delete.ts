import { z } from 'zod'
import { bus } from '../../services/bus'
import { purgeMessages } from '../../services/trash'

const bodySchema = z.object({ ids: z.array(z.number().int().positive()).min(1).max(500) })

/** Hapus permanen pesan yang ada di Sampah + file lampirannya (admin). */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const { ids } = await readBodyAs(event, bodySchema)
  const res = await purgeMessages(useDb(), { ids, storageDir: useRuntimeConfig().storageDir })
  for (const conversationId of res.conversationIds) {
    bus.publish({ type: 'conversation.updated', conversationId })
    bus.publish({ type: 'tickets.changed', conversationId })
  }
  return { messageIds: res.messageIds, files: res.files }
})
