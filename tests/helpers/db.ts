import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/mysql2/migrator'
import { createDb, type Db } from '../../server/db/client'

try {
  process.loadEnvFile('.env')
} catch {
  // env bisa datang dari shell / CI
}

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? ''
export const hasTestDb = TEST_DATABASE_URL.length > 0

const TABLES = [
  'notification_forwards',
  'ticket_events',
  'ticket_messages',
  'tickets',
  'attachments',
  'notes',
  'messages',
  'conversations',
  'contacts',
  'canned_responses',
  'settings',
  'webhook_events',
  'users',
]

export async function setupTestDb(): Promise<{ db: Db; close: () => Promise<void> }> {
  if (!/_test\b/.test(TEST_DATABASE_URL)) throw new Error('TEST_DATABASE_URL harus mengarah ke database *_test')
  const { db, pool } = createDb(TEST_DATABASE_URL)
  await migrate(db, { migrationsFolder: './server/db/migrations' })
  return { db, close: () => pool.end() }
}

export async function truncateAll(db: Db) {
  await db.execute(sql`SET FOREIGN_KEY_CHECKS = 0`)
  for (const t of TABLES) await db.execute(sql.raw(`TRUNCATE TABLE \`${t}\``))
  await db.execute(sql`SET FOREIGN_KEY_CHECKS = 1`)
}
