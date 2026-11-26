import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { conversations } from '../../../db/schema'
import { bus } from '../../../services/bus'
import { getConversation } from '../../../services/conversations'

const bodySchema = z
  .object({
    status: z.enum(['open', 'resolved']).optional(),
    title: z.string().trim().max(191).nullable().optional(),
  })
  .refine((b) => b.status !== undefined || b.title !== undefined, 'Tidak ada perubahan')

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const id = getIdParam(event)
  const body = await readValidatedBody(event, bodySchema.parse)
  const db = useDb()

  const patch: Partial<typeof conversations.$inferInsert> = {}
  if (body.status) patch.status = body.status
  if (body.title !== undefined) patch.title = body.title || null

  const [res] = await db.update(conversations).set(patch).where(eq(conversations.id, id))
  if (!res.affectedRows) throw createError({ statusCode: 404, message: 'Percakapan tidak ditemukan' })

  bus.publish({ type: 'conversation.updated', conversationId: id })
  return getConversation(db, id)
})
