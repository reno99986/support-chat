import { bus } from '../../../services/bus'
import { purgeConversation } from '../../../services/trash'

/** Hapus permanen percakapan yang sudah di Sampah, beserta pesan, lampiran (file di disk), catatan, tiket. Admin. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const conversationId = getIdParam(event)
  const res = await purgeConversation(useDb(), { conversationId, storageDir: useRuntimeConfig().storageDir }).catch(toResolveHttpError)
  bus.publish({ type: 'conversation.deleted', conversationId, permanent: true })
  return { ok: true, files: res.files }
})
