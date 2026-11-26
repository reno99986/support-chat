import { migrate } from 'drizzle-orm/mysql2/migrator'
import { createDb } from '../server/db/client'

const { db, pool } = createDb(process.env.NUXT_DATABASE_URL ?? '')
try {
  await migrate(db, { migrationsFolder: './server/db/migrations' })
  console.log('Migrasi selesai')
} finally {
  await pool.end()
}
