import { eq } from 'drizzle-orm'
import { attachments } from '../../../db/schema'
import { processInboundAttachment } from '../../../services/media'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const id = getIdParam(event)
  const db = useDb()
  const [att] = await db.select({ status: attachments.status }).from(attachments).where(eq(attachments.id, id)).limit(1)
  if (!att) throw createError({ statusCode: 404, message: 'Lampiran tidak ditemukan' })
  if (att.status === 'stored') return { status: 'stored' }
  await db.update(attachments).set({ status: 'pending', error: null }).where(eq(attachments.id, id))
  const status = await processInboundAttachment({ db, openwa: useOpenwa(), storageDir: useRuntimeConfig().storageDir }, id)
  return { status }
})
