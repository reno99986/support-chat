import { and, eq } from 'drizzle-orm'
import { notDeleted } from '../../../db/soft-delete'
import { z } from 'zod'
import { conversations } from '../../../db/schema'
import { bus } from '../../../services/bus'
import { getConversation } from '../../../services/conversations'

// Status tidak lagi diubah manual: dihitung dari pesan (SPEC-UPDATE-01 §B). Pakai resolve per pesan.
const bodySchema = z
  .object({
    title: z.string().trim().max(191).nullable().optional(),
    /** 'off' = percakapan ini tidak dikirimi pengingat ke grup (SPEC-UPDATE-04). */
    forwardMode: z.enum(['default', 'off']).optional(),
  })
  .refine((b) => b.title !== undefined || b.forwardMode !== undefined, 'Tidak ada perubahan')

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const id = getIdParam(event)
  const body = await readBodyAs(event, bodySchema)
  const db = useDb()

  const patch: Partial<typeof conversations.$inferInsert> = {}
  if (body.title !== undefined) patch.title = body.title || null
  if (body.forwardMode !== undefined) patch.forwardMode = body.forwardMode

  const [res] = await db.update(conversations).set(patch).where(and(eq(conversations.id, id), notDeleted(conversations)))
  if (!res.affectedRows) throw createError({ statusCode: 404, message: 'Percakapan tidak ditemukan' })

  bus.publish({ type: 'conversation.updated', conversationId: id })
  return getConversation(db, id)
})
