import { eq } from 'drizzle-orm'
import { notes } from '../../db/schema'
import { bus } from '../../services/bus'

/** Hapus catatan: hanya penulisnya atau admin. */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  await requireFeature(event, 'notes')
  const id = getIdParam(event)
  const db = useDb()

  const [note] = await db.select().from(notes).where(eq(notes.id, id)).limit(1)
  if (!note) throw createError({ statusCode: 404, message: 'Catatan tidak ditemukan' })
  if (note.userId !== user.id && user.role !== 'admin') {
    throw createError({ statusCode: 403, message: 'Hanya penulis atau admin yang bisa menghapus catatan' })
  }
  await db.delete(notes).where(eq(notes.id, id))
  bus.publish({ type: 'notes.changed', conversationId: note.conversationId })
  return { ok: true }
})
