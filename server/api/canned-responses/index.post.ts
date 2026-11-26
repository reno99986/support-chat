import { cannedResponses } from '../../db/schema'
import { bus } from '../../services/bus'
import { cannedSchema } from '../../services/canned'

const isDup = (err: unknown) =>
  (err as { code?: string })?.code === 'ER_DUP_ENTRY' || (err as { cause?: { code?: string } })?.cause?.code === 'ER_DUP_ENTRY'

export default defineEventHandler(async (event) => {
  const user = await requireAdmin(event)
  const body = await readBodyAs(event, cannedSchema)
  try {
    const [res] = await useDb()
      .insert(cannedResponses)
      .values({ ...body, createdBy: user.id })
      .$returningId()
    bus.publish({ type: 'canned.changed' })
    return { id: res!.id }
  } catch (err) {
    if (isDup(err)) throw createError({ statusCode: 409, message: `Shortcut /${body.shortcut} sudah dipakai` })
    throw err
  }
})
