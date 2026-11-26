import { drizzle } from 'drizzle-orm/mysql2'
import mysql from 'mysql2/promise'
import * as schema from './schema'

export function createDb(url: string) {
  if (!url) throw new Error('NUXT_DATABASE_URL belum diisi')
  const pool = mysql.createPool({
    uri: url,
    timezone: 'Z',
    charset: 'utf8mb4',
    connectionLimit: 10,
  })
  return { db: drizzle(pool, { schema, mode: 'default' }), pool }
}

export type Db = ReturnType<typeof createDb>['db']
export { schema }
