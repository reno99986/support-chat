import { gt, sql } from 'drizzle-orm'
import { conversations } from '../../db/schema'

/** Jumlah percakapan yang punya pesan belum dibaca (dipakai judul tab browser). */
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const [row] = await useDb()
    .select({ n: sql<number>`COUNT(*)` })
    .from(conversations)
    .where(gt(conversations.unreadCount, 0))
  return { conversations: Number(row?.n ?? 0) }
})
