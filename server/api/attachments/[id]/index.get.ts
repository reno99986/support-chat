import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { eq } from 'drizzle-orm'
import { attachments } from '../../../db/schema'
import { isInlineSafe, resolveStoredPath } from '../../../lib/storage'

function contentDisposition(type: 'inline' | 'attachment', filename: string) {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`
}

/** Stream file lampiran ke user yang login (SPEC §8). Mendukung Range untuk audio/video. */
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const id = getIdParam(event)
  const [att] = await useDb().select().from(attachments).where(eq(attachments.id, id)).limit(1)
  if (!att) throw createError({ statusCode: 404, message: 'Lampiran tidak ditemukan' })
  if (att.status !== 'stored' || !att.storagePath) {
    throw createError({ statusCode: 409, message: 'Lampiran belum tersedia' })
  }

  const path = resolveStoredPath(useRuntimeConfig().storageDir, att.storagePath)
  const info = await stat(path).catch(() => null)
  if (!info) throw createError({ statusCode: 410, message: 'File lampiran tidak ada di server' })

  const inline = isInlineSafe(att.mimetype) && getQuery(event).download === undefined
  const ext = att.storagePath.slice(att.storagePath.lastIndexOf('.'))
  setResponseHeaders(event, {
    'Content-Type': inline ? att.mimetype : 'application/octet-stream',
    'Content-Disposition': contentDisposition(inline ? 'inline' : 'attachment', att.filename ?? `lampiran-${att.id}${ext}`),
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cache-Control': 'private, max-age=86400',
    'Accept-Ranges': 'bytes',
  })

  const range = getHeader(event, 'range')?.match(/^bytes=(\d*)-(\d*)$/)
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : info.size - Number(range[2])
    let end = range[1] && range[2] ? Number(range[2]) : info.size - 1
    start = Math.max(0, start)
    end = Math.min(end, info.size - 1)
    if (start > end) {
      setResponseHeader(event, 'Content-Range', `bytes */${info.size}`)
      throw createError({ statusCode: 416, message: 'Range tidak valid' })
    }
    setResponseStatus(event, 206)
    setResponseHeaders(event, { 'Content-Range': `bytes ${start}-${end}/${info.size}`, 'Content-Length': end - start + 1 })
    return sendStream(event, createReadStream(path, { start, end }))
  }

  setResponseHeader(event, 'Content-Length', info.size)
  return sendStream(event, createReadStream(path))
})
