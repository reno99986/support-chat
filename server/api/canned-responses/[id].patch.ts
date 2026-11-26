import { eq } from 'drizzle-orm'
import { cannedResponses } from '../../db/schema'
import { bus } from '../../services/bus'
import { cannedSchema } from '../../services/canned'

const isDup = (err: unknown) =>
  (err as { code?: string })?.code === 'ER_DUP_ENTRY' || (err as { cause?: { code?: string } })?.cause?.code === 'ER_DUP_ENTRY'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const id = getIdParam(event)
  const body = await readBodyAs(event, cannedSchema)
  const db = useDb()
  const [existing] = await db.select({ id: cannedResponses.id }).from(cannedResponses).where(eq(cannedResponses.id, id)).limit(1)
  if (!existing) throw createError({ statusCode: 404, message: 'Template tidak ditemukan' })
  try {
    await db.update(cannedResponses).set(body).where(eq(cannedResponses.id, id))
  } catch (err) {
    if (isDup(err)) throw createError({ statusCode: 409, message: `Shortcut /${body.shortcut} sudah dipakai` })
    throw err
  }
  bus.publish({ type: 'canned.changed' })
  return { ok: true }
})
