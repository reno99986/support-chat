import { unlink } from 'node:fs/promises'
import { and, eq, inArray, ne } from 'drizzle-orm'
import type { Db } from '../db/client'
import { attachments, conversations, messages } from '../db/schema'
import { resolveStoredPath, saveFile } from '../lib/storage'
import { bus } from './bus'
import type { OpenwaClient } from './openwa'

export interface MediaDeps {
  db: Db
  openwa: OpenwaClient
  storageDir: string
}

/**
 * Ambil file media pesan masuk lalu simpan ke disk (SPEC §4.5).
 * Pakai base64 inline dari webhook kalau ada; kalau tidak, unduh dari OpenWA.
 */
export async function processInboundAttachment(
  deps: MediaDeps,
  attachmentId: number,
  inlineBase64?: string,
): Promise<'stored' | 'failed' | 'too_large' | 'skipped'> {
  const { db, openwa, storageDir } = deps
  const [row] = await db
    .select({ a: attachments, waMessageId: messages.waMessageId, conversationId: messages.conversationId, chatId: conversations.chatId })
    .from(attachments)
    .innerJoin(messages, eq(messages.id, attachments.messageId))
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(eq(attachments.id, attachmentId))
    .limit(1)
  if (!row || row.a.status === 'stored' || !row.waMessageId) return 'skipped'

  // Semua update bersyarat "belum stored": file yang dikirim staff bisa sudah tercatat lebih dulu
  // (echo message.sent datang sebelum respons send), dan download ini tidak boleh menimpanya.
  const notStored = and(eq(attachments.id, attachmentId), ne(attachments.status, 'stored'))
  const publish = () => bus.publish({ type: 'message.updated', conversationId: row.conversationId, messageId: row.a.messageId })

  let data: Buffer
  try {
    data = inlineBase64 ? Buffer.from(inlineBase64, 'base64') : await openwa.downloadMedia(row.chatId, row.waMessageId)
  } catch (err) {
    const status = (err as { status?: number; statusCode?: number }).status ?? (err as { statusCode?: number }).statusCode
    // 404: OpenWA tidak menyimpan file ini (melebihi batas atau download gagal di engine).
    const result = status === 404 ? 'too_large' : 'failed'
    await db
      .update(attachments)
      .set({ status: result, error: (status ? `OpenWA ${status}` : (err as Error).message).slice(0, 255) })
      .where(notStored)
    publish()
    return result
  }

  if (!data.length) {
    await db.update(attachments).set({ status: 'failed', error: 'File kosong' }).where(notStored)
    publish()
    return 'failed'
  }

  const storagePath = await saveFile(storageDir, data, row.a.mimetype, row.a.filename)
  const [res] = await db
    .update(attachments)
    .set({ status: 'stored', storagePath, sizeBytes: data.length, error: null })
    .where(notStored)
  if (!res.affectedRows) {
    await unlink(resolveStoredPath(storageDir, storagePath)).catch(() => {})
    return 'skipped'
  }
  publish()
  return 'stored'
}

// Antrian sederhana: maksimal 2 download berjalan bersamaan, supaya memori dan OpenWA tidak terbebani.
const MAX_CONCURRENT = 2
let running = 0
const queue: (() => Promise<void>)[] = []
const queued = new Set<number>()

function pump() {
  while (running < MAX_CONCURRENT && queue.length) {
    const job = queue.shift()!
    running++
    job().finally(() => {
      running--
      pump()
    })
  }
}

export function enqueueInboundAttachment(deps: MediaDeps, attachmentId: number, inlineBase64?: string): Promise<void> {
  if (queued.has(attachmentId)) return Promise.resolve()
  queued.add(attachmentId)
  return new Promise((resolveJob) => {
    queue.push(async () => {
      try {
        await processInboundAttachment(deps, attachmentId, inlineBase64)
      } catch (err) {
        console.warn(`[media] attachment ${attachmentId} gagal:`, (err as Error).message)
      } finally {
        queued.delete(attachmentId)
        resolveJob()
      }
    })
    pump()
  })
}

/** Proses ulang attachment yang masih `pending` (mis. server restart di tengah download). */
export async function resumePendingAttachments(deps: MediaDeps, limit = 100): Promise<number> {
  const rows = await deps.db
    .select({ id: attachments.id })
    .from(attachments)
    .innerJoin(messages, eq(messages.id, attachments.messageId))
    .where(inArray(attachments.status, ['pending']))
    .limit(limit)
  for (const r of rows) void enqueueInboundAttachment(deps, r.id)
  return rows.length
}
