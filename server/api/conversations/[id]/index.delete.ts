import { deleteConversation } from '../../../services/delete-conversation'
import { bus } from '../../../services/bus'

/** Hapus percakapan beserta pesan, lampiran, dan catatannya. Hanya admin. Chat di WhatsApp tidak ikut terhapus. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const conversationId = getIdParam(event)
  const res = await deleteConversation(useDb(), { conversationId, storageDir: useRuntimeConfig().storageDir })
  if (!res.deleted) throw createError({ statusCode: 404, message: 'Percakapan tidak ditemukan' })
  bus.publish({ type: 'conversation.deleted', conversationId })
  return { ok: true }
})
