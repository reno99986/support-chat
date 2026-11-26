import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { extname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/3gpp': '.3gp',
  'video/quicktime': '.mov',
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/aac': '.aac',
  'audio/amr': '.amr',
  'application/pdf': '.pdf',
  'application/zip': '.zip',
  'text/plain': '.txt',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
}

/** Ekstensi file di disk: dari mimetype, lalu dari nama asli (hanya alfanumerik), atau `.bin`. */
export function extensionFor(mimetype: string, filename?: string | null): string {
  const base = mimetype.split(';')[0]!.trim().toLowerCase()
  if (EXT_BY_MIME[base]) return EXT_BY_MIME[base]
  const fromName = filename ? extname(filename).toLowerCase() : ''
  return /^\.[a-z0-9]{1,8}$/.test(fromName) ? fromName : '.bin'
}

/** Simpan file dengan nama UUID di `<root>/YYYY/MM/`. Mengembalikan path relatif terhadap root. */
export async function saveFile(root: string, data: Buffer, mimetype: string, filename?: string | null): Promise<string> {
  const now = new Date()
  const dir = join(String(now.getUTCFullYear()), String(now.getUTCMonth() + 1).padStart(2, '0'))
  const rel = join(dir, randomUUID() + extensionFor(mimetype, filename))
  await mkdir(join(resolve(root), dir), { recursive: true })
  await writeFile(join(resolve(root), rel), data, { flag: 'wx' })
  return rel.split(sep).join('/')
}

/** Path absolut untuk path relatif yang tersimpan di DB; menolak path yang keluar dari root. */
export function resolveStoredPath(root: string, rel: string): string {
  const base = resolve(root)
  const full = resolve(base, normalize(rel))
  const r = relative(base, full)
  if (!r || r.startsWith('..') || isAbsolute(r)) throw new Error('Path file tidak valid')
  return full
}

/** Endpoint OpenWA yang dipakai untuk mengirim file dengan mimetype ini (SPEC §4.4). */
export type MediaKind = 'image' | 'video' | 'audio' | 'document'
export function mediaKindFor(mimetype: string): MediaKind {
  const m = mimetype.split(';')[0]!.trim().toLowerCase()
  if (m === 'image/jpeg' || m === 'image/png' || m === 'image/webp') return 'image'
  if (m === 'video/mp4' || m === 'video/3gpp') return 'video'
  if (m.startsWith('audio/')) return 'audio'
  return 'document'
}

/** Mimetype yang aman ditampilkan inline di browser (selain ini selalu diunduh). */
const INLINE_SAFE = /^(image\/(jpeg|png|webp|gif)|video\/(mp4|webm|3gpp)|audio\/(ogg|mpeg|mp4|aac|webm|wav|amr))$/
export function isInlineSafe(mimetype: string): boolean {
  return INLINE_SAFE.test(mimetype.split(';')[0]!.trim().toLowerCase())
}
