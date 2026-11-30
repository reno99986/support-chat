import { z } from 'zod'
import { bus } from '../../services/bus'
import { emptyTrash } from '../../services/trash'

const bodySchema = z.object({ confirm: z.literal('KOSONGKAN', { message: 'Ketik KOSONGKAN untuk konfirmasi' }) })

/** Kosongkan Sampah: semua percakapan & pesan di Sampah dihapus permanen (admin). */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  await readBodyAs(event, bodySchema)
  const res = await emptyTrash(useDb(), { storageDir: useRuntimeConfig().storageDir })
  for (const conversationId of res.conversationIds) bus.publish({ type: 'conversation.deleted', conversationId, permanent: true })
  for (const conversationId of res.touchedConversationIds) {
    bus.publish({ type: 'conversation.updated', conversationId })
    bus.publish({ type: 'tickets.changed', conversationId })
  }
  return { conversations: res.conversationIds.length, messages: res.messages, files: res.files }
})
