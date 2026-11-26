import { eq } from 'drizzle-orm'
import { cannedResponses } from '../../db/schema'
import { bus } from '../../services/bus'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const [res] = await useDb().delete(cannedResponses).where(eq(cannedResponses.id, getIdParam(event)))
  if (!res.affectedRows) throw createError({ statusCode: 404, message: 'Template tidak ditemukan' })
  bus.publish({ type: 'canned.changed' })
  return { ok: true }
})
