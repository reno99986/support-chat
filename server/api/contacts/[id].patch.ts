import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { contacts, conversations } from '../../db/schema'
import { bus } from '../../services/bus'

const bodySchema = z.object({
  displayName: z.string().trim().max(191).nullable(),
})

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const id = getIdParam(event)
  const { displayName } = await readValidatedBody(event, bodySchema.parse)
  const db = useDb()

  const [res] = await db
    .update(contacts)
    .set({ displayName: displayName || null })
    .where(eq(contacts.id, id))
  if (!res.affectedRows) throw createError({ statusCode: 404, message: 'Kontak tidak ditemukan' })

  const convs = await db.select({ id: conversations.id }).from(conversations).where(eq(conversations.contactId, id))
  for (const c of convs) bus.publish({ type: 'conversation.updated', conversationId: c.id })
  return { ok: true }
})
