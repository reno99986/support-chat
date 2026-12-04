import { and, eq, gt, sql } from 'drizzle-orm'
import { notDeleted } from '../../db/soft-delete'
import { conversations } from '../../db/schema'

/** Jumlah percakapan yang punya pesan belum dibaca (dipakai judul tab browser). */
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const [row] = await useDb()
    .select({ n: sql<number>`COUNT(*)` })
    .from(conversations)
    .where(and(gt(conversations.unreadCount, 0), notDeleted(conversations), eq(conversations.isInternal, false)))
  return { conversations: Number(row?.n ?? 0) }
})
