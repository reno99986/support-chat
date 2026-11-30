/**
 * Sekali jalan setelah deploy milestone 12: hitung ulang angka semua percakapan
 * (belum selesai = pesan lepas + tiket aktif) dari sumbernya.
 *
 *   npm run db:recompute
 */
import { asc } from 'drizzle-orm'
import { createDb } from '../server/db/client'
import { conversations } from '../server/db/schema'
import { recomputeConversationCounts } from '../server/services/resolve'

const url = process.env.NUXT_DATABASE_URL ?? process.env.DATABASE_URL
if (!url) {
  console.error('NUXT_DATABASE_URL belum diset')
  process.exit(1)
}
const { db, pool } = createDb(url)
try {
  const rows = await db.select({ id: conversations.id, open: conversations.openCount }).from(conversations).orderBy(asc(conversations.id))
  let changed = 0
  for (const r of rows) {
    const n = await db.transaction((tx) => recomputeConversationCounts(tx, r.id))
    if (n !== r.open) changed++
  }
  console.log(`Selesai: ${rows.length} percakapan dihitung ulang, ${changed} angka belum-selesai berubah.`)
} finally {
  await pool.end()
}
