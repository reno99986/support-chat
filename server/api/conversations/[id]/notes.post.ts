import { and, eq } from 'drizzle-orm'
import { notDeleted } from '../../../db/soft-delete'
import { z } from 'zod'
import { conversations, notes } from '../../../db/schema'
import { bus } from '../../../services/bus'
import { listNotes } from '../../../services/notes'

const bodySchema = z.object({ body: z.string().trim().min(1, 'Catatan kosong').max(2000) })

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  await requireFeature(event, 'notes')
  const id = getIdParam(event)
  const { body } = await readBodyAs(event, bodySchema)
  const db = useDb()

  const [conv] = await db.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.id, id), notDeleted(conversations))).limit(1)
  if (!conv) throw createError({ statusCode: 404, message: 'Percakapan tidak ditemukan' })

  const [res] = await db.insert(notes).values({ conversationId: id, userId: user.id, body }).$returningId()
  bus.publish({ type: 'notes.changed', conversationId: id })
  const [note] = await listNotes(db, id, res!.id)
  return note
})
