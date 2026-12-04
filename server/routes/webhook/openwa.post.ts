import { eq } from 'drizzle-orm'
import { webhookEvents } from '../../db/schema'
import { describeDbError, retryDeadlock } from '../../lib/db-errors'
import { hashIdempotencyKey, verifyOpenwaSignature } from '../../lib/hmac'
import { bus } from '../../services/bus'
import { ingestEvent, type WebhookEnvelope } from '../../services/ingest'
import { getPublicSettings } from '../../services/settings'
import { runIngestTasks } from '../../services/tasks'

const isDupError = (err: unknown) =>
  (err as { code?: string })?.code === 'ER_DUP_ENTRY' ||
  (err as { cause?: { code?: string } })?.cause?.code === 'ER_DUP_ENTRY'

export default defineEventHandler(async (event) => {
  const { webhookSecret, session } = useRuntimeConfig().openwa
  if (!webhookSecret || !session) {
    throw createError({ statusCode: 503, message: 'Webhook OpenWA belum dikonfigurasi' })
  }

  const raw = await readRawBody(event, false)
  if (!raw || !verifyOpenwaSignature(raw, getHeader(event, 'x-openwa-signature'), webhookSecret)) {
    throw createError({ statusCode: 401, message: 'Signature tidak valid' })
  }

  let envelope: WebhookEnvelope
  try {
    envelope = JSON.parse(raw.toString('utf8'))
  } catch {
    throw createError({ statusCode: 400, message: 'Body bukan JSON' })
  }
  if (!envelope?.event || envelope.sessionId !== session) {
    return { ok: true, ignored: 'session' }
  }

  const db = useDb()
  const rawKey =
    getHeader(event, 'x-openwa-idempotency-key') ?? (envelope as { idempotencyKey?: string }).idempotencyKey
  const key = rawKey ? hashIdempotencyKey(rawKey) : undefined

  if (key) {
    try {
      await db.insert(webhookEvents).values({ idempotencyKey: key, event: envelope.event.slice(0, 64) })
    } catch (err) {
      if (isDupError(err)) return { ok: true, duplicate: true }
      throw err
    }
  }

  let result
  try {
    const { features } = await getPublicSettings(db)
    // Webhook untuk percakapan yang sama bisa datang bersamaan dan saling deadlock: ulangi.
    result = await retryDeadlock(() => ingestEvent(db, envelope, { features }))
  } catch (err) {
    // Lepas klaim supaya retry dari OpenWA diproses ulang.
    if (key) await db.delete(webhookEvents).where(eq(webhookEvents.idempotencyKey, key)).catch(() => {})
    // Jangan log pesan error Drizzle mentah: memuat SQL + params berisi isi pesan pelanggan.
    console.error('[webhook] gagal memproses', envelope.event, describeDbError(err))
    throw createError({ statusCode: 500, message: 'Gagal memproses event' })
  }

  for (const e of result.events) bus.publish(e)
  if (result.tasks.length) event.waitUntil(runIngestTasks(db, useOpenwa(), useRuntimeConfig().storageDir, result.tasks))

  return { ok: true, handled: result.handled }
})
