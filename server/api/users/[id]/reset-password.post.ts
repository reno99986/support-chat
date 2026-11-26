import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { users } from '../../../db/schema'
import { hashPassword, PASSWORD_MIN_LENGTH } from '../../../lib/password'

const bodySchema = z.object({
  password: z.string().min(PASSWORD_MIN_LENGTH, `Password minimal ${PASSWORD_MIN_LENGTH} karakter`).max(200),
})

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const id = getIdParam(event)
  const { password } = await readBodyAs(event, bodySchema)
  const [res] = await useDb()
    .update(users)
    .set({ passwordHash: await hashPassword(password) })
    .where(eq(users.id, id))
  if (!res.affectedRows) throw createError({ statusCode: 404, message: 'User tidak ditemukan' })
  return { ok: true }
})
