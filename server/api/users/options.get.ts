import { asc, eq } from 'drizzle-orm'
import { users } from '../../db/schema'

/** Daftar staff aktif (id + nama) untuk pilihan penanggung jawab tiket. Semua user login boleh. */
export default defineEventHandler(async (event) => {
  await requireUser(event)
  return useDb()
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.isActive, true))
    .orderBy(asc(users.name))
})
