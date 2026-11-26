import { eq } from 'drizzle-orm'
import type { H3Event } from 'h3'
import type { User } from '#auth-utils'
import { users } from '../db/schema'
import { getPublicSettings, type FeatureName } from '../services/settings'

// Status aktif & role dicek ulang ke DB (di-cache 30 detik) supaya user yang dinonaktifkan
// atau diubah role-nya langsung terdampak, tanpa menunggu cookie kedaluwarsa.
const CACHE_MS = 30_000
const cache = new Map<number, { user: User | null; at: number }>()

export function invalidateUserCache(userId: number) {
  cache.delete(userId)
}

async function loadActiveUser(id: number): Promise<User | null> {
  const hit = cache.get(id)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.user
  const [row] = await useDb()
    .select({ id: users.id, name: users.name, username: users.username, role: users.role, isActive: users.isActive })
    .from(users)
    .where(eq(users.id, id))
    .limit(1)
  const user = row?.isActive ? { id: row.id, name: row.name, username: row.username, role: row.role } : null
  cache.set(id, { user, at: Date.now() })
  return user
}

export async function requireUser(event: H3Event): Promise<User> {
  const session = await getUserSession(event)
  const sessionUser = session.user
  if (!sessionUser) throw createError({ statusCode: 401, message: 'Silakan login terlebih dahulu' })

  const user = await loadActiveUser(sessionUser.id)
  if (!user) {
    await clearUserSession(event)
    throw createError({ statusCode: 401, message: 'Akun tidak aktif' })
  }
  // Sinkronkan cookie kalau nama/role berubah di DB.
  if (user.role !== sessionUser.role || user.name !== sessionUser.name) {
    await replaceUserSession(event, { user, loggedInAt: session.loggedInAt ?? Date.now() })
  }
  return user
}

export async function requireAdmin(event: H3Event): Promise<User> {
  const user = await requireUser(event)
  if (user.role !== 'admin') throw createError({ statusCode: 403, message: 'Khusus admin' })
  return user
}

/** Tolak request kalau fitur dimatikan admin (SPEC §3.2). */
export async function requireFeature(event: H3Event, name: FeatureName): Promise<void> {
  const { features } = await getPublicSettings(useDb())
  if (!features[name]) {
    throw createError({ statusCode: 403, message: 'Fitur ini sedang dinonaktifkan admin', data: { code: 'feature_disabled' } })
  }
}
