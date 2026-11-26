import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { users } from '../../db/schema'
import { hashPassword, PASSWORD_MIN_LENGTH } from '../../lib/password'
import { toUserRow, USERNAME_RE } from '../../services/users'

const bodySchema = z.object({
  name: z.string().trim().min(1, 'Nama wajib diisi').max(100),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(USERNAME_RE, 'Username 3–32 karakter: huruf kecil, angka, titik, garis bawah, atau strip'),
  password: z.string().min(PASSWORD_MIN_LENGTH, `Password minimal ${PASSWORD_MIN_LENGTH} karakter`).max(200),
  role: z.enum(['admin', 'staff']).default('staff'),
})

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const body = await readBodyAs(event, bodySchema)
  const db = useDb()

  const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.username, body.username)).limit(1)
  if (taken) throw createError({ statusCode: 409, message: 'Username sudah dipakai' })

  const [res] = await db
    .insert(users)
    .values({ name: body.name, username: body.username, role: body.role, passwordHash: await hashPassword(body.password) })
    .$returningId()
  const [row] = await db.select().from(users).where(eq(users.id, res!.id)).limit(1)
  setResponseStatus(event, 201)
  return toUserRow(row!)
})
