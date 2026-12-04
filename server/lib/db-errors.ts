/**
 * Error database tanpa membocorkan isi pesan pelanggan: pesan error Drizzle memuat SQL lengkap
 * beserta params (preview pesan, nama, nomor), jadi yang dicatat hanya kode & pesan driver MySQL.
 */
type DbErr = { code?: string; errno?: number; sqlMessage?: string; message?: string; cause?: DbErr }

export function dbErrorCode(err: unknown): string | undefined {
  const e = err as DbErr
  return e?.code ?? e?.cause?.code
}

/** Ringkasan aman untuk log: kode + pesan driver (tanpa SQL/params), atau nama error JS. */
export function describeDbError(err: unknown): string {
  const e = err as DbErr
  const driver = e?.cause?.code ? e.cause : e?.code ? e : null
  if (driver) return `${driver.code}${driver.errno ? ` (${driver.errno})` : ''}: ${(driver.sqlMessage ?? '').slice(0, 200)}`
  const msg = e?.message ?? String(err)
  // Error non-driver (mis. TypeError): pesan JS tidak memuat data, tapi potong untuk jaga-jaga.
  return msg.startsWith('Failed query') ? 'Failed query (detail disembunyikan)' : msg.slice(0, 200)
}

const RETRYABLE = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'])

/** Ulangi operasi yang kalah deadlock / lock wait (InnoDB membatalkan salah satu transaksi). */
export async function retryDeadlock<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn()
    } catch (err) {
      if (!RETRYABLE.has(dbErrorCode(err) ?? '') || i >= attempts) throw err
      await new Promise((r) => setTimeout(r, 25 * i))
    }
  }
}
