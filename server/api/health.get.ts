import { sql } from 'drizzle-orm'

/** Cek sederhana untuk monitoring/deploy: proses hidup dan database bisa dihubungi. Tanpa detail. */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  try {
    await useDb().execute(sql`SELECT 1`)
    return { ok: true }
  } catch {
    setResponseStatus(event, 503)
    return { ok: false }
  }
})
