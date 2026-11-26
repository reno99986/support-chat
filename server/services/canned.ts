import { asc } from 'drizzle-orm'
import { z } from 'zod'
import type { CannedResponse } from '../../shared/types/api'
import type { Db } from '../db/client'
import { cannedResponses } from '../db/schema'

export const SHORTCUT_RE = /^[a-z0-9][a-z0-9_-]{0,49}$/

export const cannedSchema = z.object({
  shortcut: z
    .string()
    .trim()
    .toLowerCase()
    .transform((s) => s.replace(/^\//, ''))
    .pipe(z.string().regex(SHORTCUT_RE, 'Shortcut: huruf kecil, angka, _ atau -, maksimal 50 karakter')),
  title: z.string().trim().min(1, 'Judul wajib diisi').max(100),
  body: z.string().trim().min(1, 'Isi template wajib diisi').max(4096),
})

export async function listCanned(db: Db): Promise<CannedResponse[]> {
  const rows = await db.select().from(cannedResponses).orderBy(asc(cannedResponses.shortcut))
  return rows.map((r) => ({
    id: r.id,
    shortcut: r.shortcut,
    title: r.title,
    body: r.body,
    updatedAt: r.updatedAt.toISOString(),
  }))
}
