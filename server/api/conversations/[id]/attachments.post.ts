import { unlink } from 'node:fs/promises'
import { basename } from 'node:path'
import { and, eq } from 'drizzle-orm'
import { notDeleted } from '../../../db/soft-delete'
import { attachments, conversations } from '../../../db/schema'
import { mediaKindFor, resolveStoredPath, saveFile } from '../../../lib/storage'
import { bus } from '../../../services/bus'
import { listMessages } from '../../../services/conversations'
import { recordOutgoingMessage } from '../../../services/ingest'
import { describeOpenwaError } from '../../../services/openwa'
import { getPublicSettings } from '../../../services/settings'

const MB = 1024 * 1024

function cleanFilename(name: string | undefined): string {
  const base = basename(name ?? '').replace(/[\u0000-\u001f\u007f"\\/]/g, '').trim()
  return (base || 'file').slice(0, 200)
}

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const id = getIdParam(event)
  const db = useDb()
  const { uploadMaxMb } = await getPublicSettings(db)
  const maxBytes = uploadMaxMb * MB

  // Tolak sebelum membaca body, supaya file raksasa tidak masuk memori.
  const contentLength = Number(getHeader(event, 'content-length'))
  if (!contentLength) throw createError({ statusCode: 411, message: 'Ukuran upload tidak diketahui' })
  if (contentLength > maxBytes + 64 * 1024) {
    throw createError({ statusCode: 413, message: `Ukuran file maksimal ${uploadMaxMb} MB` })
  }

  const [conv] = await db
    .select({ id: conversations.id, chatId: conversations.chatId })
    .from(conversations)
    .where(and(eq(conversations.id, id), notDeleted(conversations)))
    .limit(1)
  if (!conv) throw createError({ statusCode: 404, message: 'Percakapan tidak ditemukan' })

  const parts = (await readMultipartFormData(event)) ?? []
  const file = parts.find((p) => p.name === 'file' && p.filename !== undefined)
  const field = (name: string) => parts.find((p) => p.name === name && p.filename === undefined)?.data.toString('utf8')
  if (!file?.data.length) throw createError({ statusCode: 400, message: 'File wajib dipilih' })
  if (file.data.length > maxBytes) throw createError({ statusCode: 413, message: `Ukuran file maksimal ${uploadMaxMb} MB` })

  const caption = field('caption')?.trim().slice(0, 1024) || undefined
  const quotedMessageId = field('quotedMessageId')?.trim().slice(0, 191) || undefined
  const mimetype = (file.type || 'application/octet-stream').split(';')[0]!.trim().toLowerCase().slice(0, 127)
  const filename = cleanFilename(file.filename)
  const kind = mediaKindFor(mimetype)

  const storageDir = useRuntimeConfig().storageDir
  const storagePath = await saveFile(storageDir, file.data, mimetype, filename)

  let sent
  try {
    sent = await useOpenwa().sendMedia(kind, {
      chatId: conv.chatId,
      base64: file.data.toString('base64'),
      mimetype,
      filename,
      // OpenWA tidak menyimpan caption audio, jadi tidak dikirim.
      caption: kind === 'audio' ? undefined : caption,
      quotedMessageId,
    })
  } catch (err) {
    await unlink(resolveStoredPath(storageDir, storagePath)).catch(() => {})
    const { statusCode, message } = describeOpenwaError(err)
    console.warn('[send] gagal kirim lampiran:', (err as Error).message)
    throw createError({ statusCode, message })
  }
  if (!sent?.messageId) throw createError({ statusCode: 502, message: 'OpenWA tidak mengembalikan ID pesan' })

  const msg = await recordOutgoingMessage(db, {
    conversationId: conv.id,
    waMessageId: sent.messageId,
    source: 'staff',
    userId: user.id,
    type: kind,
    body: kind === 'audio' ? null : (caption ?? null),
    quotedWaMessageId: quotedMessageId,
    at: sent.timestamp ? new Date(sent.timestamp * 1000) : new Date(),
  })

  // Kalau echo `message.sent` datang duluan, baris lampirannya sudah ada (pending): pakai file kita.
  const stored = { mimetype, filename, sizeBytes: file.data.length, storagePath, status: 'stored' as const, error: null }
  const [existing] = await db.select({ id: attachments.id }).from(attachments).where(eq(attachments.messageId, msg.id)).limit(1)
  if (existing) await db.update(attachments).set(stored).where(eq(attachments.id, existing.id))
  else await db.insert(attachments).values({ messageId: msg.id, ...stored })

  bus.publish({ type: msg.created ? 'message.created' : 'message.updated', conversationId: conv.id, messageId: msg.id, direction: 'out' })
  bus.publish({ type: 'conversation.updated', conversationId: conv.id })

  const { items } = await listMessages(db, conv.id, { ids: [msg.id] })
  return items[0]
})
