import { isNull, type SQL } from 'drizzle-orm'
import type { MySqlColumn } from 'drizzle-orm/mysql-core'

/** Baris yang tidak ada di Sampah. Pakai di setiap query yang tampil ke user atau masuk hitungan. */
export function notDeleted(table: { deletedAt: MySqlColumn }): SQL {
  return isNull(table.deletedAt)
}
