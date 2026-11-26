import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { users } from '../../db/schema'
import { getDummyHash, verifyPassword } from '../../lib/password'

const bodySchema = z.object({
  username: z.string().trim().toLowerCase().min(1).max(32),
  password: z.string().min(1).max(200),
})

export default defineEventHandler(async (event) => {
  const { username, password } = await readValidatedBody(event, bodySchema.parse)
  const ip = getRequestIP(event, { xForwardedFor: true }) ?? 'unknown'
  const key = `${ip}:${username}`

  if (loginLimiter.isBlocked(key)) {
    setResponseHeader(event, 'Retry-After', loginLimiter.retryAfterSeconds(key))
    throw createError({ statusCode: 429, message: 'Terlalu banyak percobaan gagal. Coba lagi beberapa menit lagi.' })
  }

  const db = useDb()
  const [row] = await db.select().from(users).where(eq(users.username, username)).limit(1)
  const passwordOk = await verifyPassword(row?.passwordHash ?? (await getDummyHash()), password)

  if (!row || !passwordOk || !row.isActive) {
    loginLimiter.fail(key)
    throw createError({ statusCode: 401, message: 'Username atau password salah' })
  }

  loginLimiter.reset(key)
  invalidateUserCache(row.id)
  await db.update(users).set({ lastSeenAt: new Date() }).where(eq(users.id, row.id))

  const user = { id: row.id, name: row.name, username: row.username, role: row.role }
  await replaceUserSession(event, { user, loggedInAt: Date.now() })
  return { user }
})
