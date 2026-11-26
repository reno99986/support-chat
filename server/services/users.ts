import { and, asc, eq, ne, sql } from 'drizzle-orm'
import type { UserRow } from '../../shared/types/api'
import type { Db } from '../db/client'
import { users } from '../db/schema'

export const USERNAME_RE = /^[a-z0-9._-]{3,32}$/

export function toUserRow(u: typeof users.$inferSelect): UserRow {
  return {
    id: u.id,
    name: u.name,
    username: u.username,
    role: u.role,
    isActive: u.isActive,
    lastSeenAt: u.lastSeenAt?.toISOString() ?? null,
    createdAt: u.createdAt.toISOString(),
  }
}

export async function listUsers(db: Db): Promise<UserRow[]> {
  const rows = await db.select().from(users).orderBy(sql`${users.isActive} DESC`, asc(users.name))
  return rows.map(toUserRow)
}

/** Jumlah admin aktif selain user ini; dipakai supaya admin terakhir tidak bisa dihapus aksesnya. */
export async function countOtherActiveAdmins(db: Db, excludeId: number): Promise<number> {
  return db.$count(users, and(eq(users.role, 'admin'), eq(users.isActive, true), ne(users.id, excludeId)))
}
