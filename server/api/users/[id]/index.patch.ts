import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { users } from '../../../db/schema'
import { countOtherActiveAdmins, toUserRow } from '../../../services/users'

const bodySchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    role: z.enum(['admin', 'staff']).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Tidak ada perubahan')

export default defineEventHandler(async (event) => {
  const me = await requireAdmin(event)
  const id = getIdParam(event)
  const body = await readBodyAs(event, bodySchema)
  const db = useDb()

  const [target] = await db.select().from(users).where(eq(users.id, id)).limit(1)
  if (!target) throw createError({ statusCode: 404, message: 'User tidak ditemukan' })

  const losesAdmin = (body.role === 'staff' || body.isActive === false) && target.role === 'admin' && target.isActive
  if (losesAdmin) {
    if (id === me.id) throw createError({ statusCode: 400, message: 'Tidak bisa menurunkan atau menonaktifkan akun sendiri' })
    if ((await countOtherActiveAdmins(db, id)) === 0) {
      throw createError({ statusCode: 400, message: 'Harus ada minimal satu admin aktif' })
    }
  }
  if (body.isActive === false && id === me.id) {
    throw createError({ statusCode: 400, message: 'Tidak bisa menonaktifkan akun sendiri' })
  }

  await db.update(users).set(body).where(eq(users.id, id))
  invalidateUserCache(id)
  const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1)
  return toUserRow(row!)
})
