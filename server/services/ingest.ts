/**
 * Pemetaan event webhook OpenWA → database (SPEC §4.3).
 *
 * Semua operasi idempotent: OpenWA mengirim at-least-once, dan respons `send-*` bisa berpacu dengan
 * echo `message.sent`. Fungsi di sini tidak memakai auto-import Nuxt supaya bisa diuji langsung.
 */
import { and, eq, sql } from 'drizzle-orm'
import type { Db } from '../db/client'
import { ACK_STATUSES, attachments, contacts, conversations, messages, settings } from '../db/schema'
import type { BusEvent } from './bus'
import { recountOpen } from './resolve'
import type { Features } from './settings'

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
export type DbOrTx = Db | Tx
type AckStatus = (typeof ACK_STATUSES)[number]

export interface WebhookEnvelope {
  event: string
  sessionId: string
  timestamp?: string
  data: Record<string, unknown>
}

/** Pekerjaan lambat yang dijalankan setelah webhook dibalas. */
export type IngestTask =
  | { type: 'fetchGroupTitle'; conversationId: number; chatId: string }
  | { type: 'downloadMedia'; attachmentId: number; inlineBase64?: string }
  | { type: 'autoReply'; conversationId: number; messageAt: Date; senderName?: string | null }

export interface IngestResult {
  handled: boolean
  events: BusEvent[]
  tasks: IngestTask[]
}

export interface IngestOptions {
  features: Pick<Features, 'groups'> & Partial<Pick<Features, 'auto_reply'>>
}

// --- payload OpenWA (subset IncomingMessage yang dipakai) -----------------------------------------

interface WaMessage {
  id: string
  from?: string
  to?: string
  chatId?: string
  body?: string
  type?: string
  timestamp?: number
  fromMe?: boolean
  isGroup?: boolean
  kind?: string
  isStatusBroadcast?: boolean
  hasMedia?: boolean
  author?: string
  senderPhone?: string | null
  contact?: { name?: string; pushName?: string; number?: string; verifiedName?: string }
  media?: { mimetype?: string; filename?: string; sizeBytes?: number; omitted?: boolean; data?: string }
  quotedMessage?: { id?: string }
}

const IGNORED_KINDS = new Set(['status', 'channel', 'broadcast'])
const ACK_RANK: Record<AckStatus, number> = { pending: 0, sent: 1, delivered: 2, read: 3, failed: -1 }

/**
 * Setelah ER_DUP_ENTRY, baris pemenang balapan dibaca ulang dengan locking read (`FOR UPDATE`).
 * Consistent read biasa memakai snapshot REPEATABLE READ dari awal transaksi, sehingga baris yang
 * baru di-commit transaksi lain tidak terlihat (penyebab `TypeError reading 'id'` saat respons
 * send-text berpacu dengan echo `message.sent`).
 */
const isDupError = (err: unknown) =>
  (err as { code?: string; cause?: { code?: string } })?.code === 'ER_DUP_ENTRY' ||
  (err as { cause?: { code?: string } })?.cause?.code === 'ER_DUP_ENTRY'

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined)
const truncate = (v: string | undefined | null, max: number) => (v == null ? v : v.slice(0, max))

/** `628123@c.us` → `628123`. ID privasi (`@lid`) bukan nomor telepon, jadi dikembalikan undefined. */
export function phoneFromWaId(waId: string | undefined): string | undefined {
  if (!waId) return undefined
  const [user, server] = waId.split('@')
  if (server !== 'c.us' && server !== 's.whatsapp.net') return undefined
  return user?.split(':')[0]
}

const MEDIA_LABELS: Record<string, string> = {
  image: '📷 Foto',
  video: '🎬 Video',
  audio: '🎵 Audio',
  voice: '🎤 Pesan suara',
  ptt: '🎤 Pesan suara',
  document: '📄 Dokumen',
  sticker: '🏷️ Stiker',
  location: '📍 Lokasi',
  contact: '👤 Kontak',
  vcard: '👤 Kontak',
  poll: '📊 Polling',
  call: '📞 Panggilan',
}

export function previewFor(type: string | undefined, body: string | undefined | null): string {
  const text = (body ?? '').replace(/\s+/g, ' ').trim()
  const label = type ? MEDIA_LABELS[type] : undefined
  if (label) return truncate(text ? `${label} · ${text}` : label, 200)!
  return truncate(text, 200) || '(pesan)'
}

// --- upsert helpers --------------------------------------------------------------------------------

export async function upsertContact(
  tx: DbOrTx,
  waId: string,
  info: { pushName?: string; phone?: string },
): Promise<number> {
  const [existing] = await tx.select().from(contacts).where(eq(contacts.waId, waId)).limit(1)
  if (existing) {
    const patch: Partial<typeof contacts.$inferInsert> = {}
    if (info.pushName && info.pushName !== existing.pushName) patch.pushName = truncate(info.pushName, 191)
    if (info.phone && !existing.phone) patch.phone = info.phone
    if (Object.keys(patch).length) await tx.update(contacts).set(patch).where(eq(contacts.id, existing.id))
    return existing.id
  }
  try {
    const [res] = await tx
      .insert(contacts)
      .values({ waId, pushName: truncate(info.pushName, 191), phone: info.phone })
      .$returningId()
    return res!.id
  } catch (err) {
    if (!isDupError(err)) throw err
    const [row] = await tx.select({ id: contacts.id }).from(contacts).where(eq(contacts.waId, waId)).for('update').limit(1)
    return row!.id
  }
}

export async function findOrCreateConversation(
  tx: DbOrTx,
  chatId: string,
  values: Omit<typeof conversations.$inferInsert, 'chatId'>,
): Promise<{ id: number; created: boolean; title: string | null; deletedAt: Date | null; isInternal: boolean }> {
  // Percakapan di Sampah tetap "memegang" chat_id-nya; pemanggil yang memutuskan memulihkan.
  const cols = {
    id: conversations.id,
    title: conversations.title,
    deletedAt: conversations.deletedAt,
    isInternal: conversations.isInternal,
  }
  const [existing] = await tx.select(cols).from(conversations).where(eq(conversations.chatId, chatId)).limit(1)
  if (existing) return { ...existing, created: false }
  try {
    const [res] = await tx
      .insert(conversations)
      .values({ chatId, ...values })
      .$returningId()
    return { id: res!.id, created: true, title: values.title ?? null, deletedAt: null, isInternal: false }
  } catch (err) {
    if (!isDupError(err)) throw err
    const [row] = await tx
      .select(cols)
      .from(conversations)
      .where(eq(conversations.chatId, chatId))
      .for('update')
      .limit(1)
    return { ...row!, created: false }
  }
}

/**
 * Insert pesan berdasarkan `wa_message_id`; kalau sudah ada (termasuk yang di Sampah), kembalikan baris
 * lama apa adanya — pesan di Sampah tidak dipulihkan dan tidak diduplikasi.
 */
async function insertMessageOnce(
  tx: DbOrTx,
  values: typeof messages.$inferInsert & { waMessageId: string },
): Promise<{ id: number; created: boolean }> {
  const [existing] = await tx
    .select({ id: messages.id })
    .from(messages)
    .where(eq(messages.waMessageId, values.waMessageId))
    .limit(1)
  if (existing) return { id: existing.id, created: false }
  try {
    const [res] = await tx.insert(messages).values(values).$returningId()
    return { id: res!.id, created: true }
  } catch (err) {
    if (!isDupError(err)) throw err
    const [row] = await tx
      .select({ id: messages.id })
      .from(messages)
      .where(eq(messages.waMessageId, values.waMessageId))
      .for('update')
      .limit(1)
    return { id: row!.id, created: false }
  }
}

/**
 * Perbarui ringkasan percakapan, hanya kalau pesan ini lebih baru dari yang tercatat.
 *
 * Episode pengingat (SPEC-UPDATE-04 §2): pesan masuk memulai episode (`unread_since`) kalau belum ada;
 * balasan keluar yang lebih baru (staff / dari HP) mengakhirinya. Auto-reply dan pengingat sendiri
 * (`replied: false`) bukan balasan: unread & episode tidak diubah.
 */
async function bumpConversation(
  tx: DbOrTx,
  conversationId: number,
  msg: { at: Date; direction: 'in' | 'out'; preview: string; replied?: boolean; startEpisode?: boolean },
) {
  const newer = sql`(${conversations.lastMessageAt} IS NULL OR ${conversations.lastMessageAt} <= ${msg.at})`
  const replied = msg.direction === 'out' && msg.replied !== false
  await tx
    .update(conversations)
    .set({
      lastMessageAt: sql`IF(${newer}, ${msg.at}, ${conversations.lastMessageAt})`,
      lastMessagePreview: sql`IF(${newer}, ${msg.preview}, ${conversations.lastMessagePreview})`,
      lastMessageDirection: sql`IF(${newer}, ${msg.direction}, ${conversations.lastMessageDirection})`,
      ...(msg.direction === 'in'
        ? {
            unreadCount: sql`${conversations.unreadCount} + 1`,
            ...(msg.startEpisode ? { unreadSince: sql`COALESCE(${conversations.unreadSince}, ${msg.at})` } : {}),
          }
        : replied
          ? {
              unreadCount: sql`IF(${newer}, 0, ${conversations.unreadCount})`,
              unreadSince: sql`IF(${newer}, NULL, ${conversations.unreadSince})`,
              forwardedAt: sql`IF(${newer}, NULL, ${conversations.forwardedAt})`,
            }
          : {}),
    })
    .where(eq(conversations.id, conversationId))
  if (msg.direction === 'in') await recountOpen(tx, conversationId)
}

// --- event handlers --------------------------------------------------------------------------------

async function handleMessage(db: Db, data: WaMessage, opts: IngestOptions): Promise<IngestResult> {
  const none: IngestResult = { handled: false, events: [], tasks: [] }
  const chatId = str(data.chatId) ?? (data.fromMe ? str(data.to) : str(data.from))
  if (!str(data.id) || !chatId) return none
  if (data.isStatusBroadcast || (data.kind && IGNORED_KINDS.has(data.kind)) || chatId === 'status@broadcast') return none

  const isGroup = data.isGroup === true || chatId.endsWith('@g.us')
  if (isGroup && !opts.features.groups) return none

  const fromMe = data.fromMe === true
  const direction = fromMe ? ('out' as const) : ('in' as const)
  const type = str(data.type) ?? 'text'
  const body = typeof data.body === 'string' ? data.body : null
  const at = new Date((typeof data.timestamp === 'number' ? data.timestamp : Date.now() / 1000) * 1000)
  const senderWaId = fromMe ? undefined : isGroup ? str(data.author) : chatId
  const senderName = fromMe
    ? undefined
    : (str(data.contact?.name) ?? str(data.contact?.pushName) ?? str(data.contact?.verifiedName))
  const hasMedia = data.hasMedia === true || !!data.media

  return db.transaction(async (tx) => {
    // Kontak lawan bicara (chat pribadi) dan pengirim (grup).
    let contactId: number | undefined
    if (!isGroup) {
      contactId = await upsertContact(tx, chatId, {
        pushName: fromMe ? undefined : senderName,
        phone: phoneFromWaId(chatId) ?? str(data.senderPhone) ?? str(data.contact?.number),
      })
    } else if (senderWaId) {
      await upsertContact(tx, senderWaId, {
        pushName: senderName,
        phone: phoneFromWaId(senderWaId) ?? str(data.senderPhone) ?? undefined,
      })
    }

    const events: BusEvent[] = []
    const tasks: IngestTask[] = []
    const conv = await findOrCreateConversation(tx, chatId, {
      type: isGroup ? 'group' : 'individual',
      contactId,
      lastMessageAt: at,
    })

    const msg = await insertMessageOnce(tx, {
      conversationId: conv.id,
      waMessageId: data.id,
      direction,
      source: fromMe ? 'phone' : 'customer',
      senderWaId,
      senderName: truncate(senderName, 191),
      type: truncate(type, 32)!,
      body,
      quotedWaMessageId: str(data.quotedMessage?.id),
      ackStatus: fromMe ? 'sent' : null,
      waTimestamp: at,
    })

    if (msg.created && conv.deletedAt) {
      // Pesan baru (masuk atau dari HP) ke percakapan di Sampah: percakapan dipulihkan otomatis.
      // Pesan yang dibuang per-pesan tetap di Sampah.
      await tx.update(conversations).set({ deletedAt: null, deletedByUserId: null }).where(eq(conversations.id, conv.id))
      events.push({ type: 'conversation.restored', conversationId: conv.id, auto: true })
    }
    if (msg.created) {
      if (hasMedia) {
        const [att] = await tx
          .insert(attachments)
          .values({
            messageId: msg.id,
            mimetype: truncate(str(data.media?.mimetype) ?? 'application/octet-stream', 127)!,
            filename: truncate(str(data.media?.filename), 255),
            sizeBytes: typeof data.media?.sizeBytes === 'number' ? data.media.sizeBytes : null,
            status: 'pending',
          })
          .$returningId()
        tasks.push({
          type: 'downloadMedia',
          attachmentId: att!.id,
          inlineBase64: data.media?.omitted ? undefined : str(data.media?.data),
        })
      }
      // Grup internal (tujuan pengingat) tidak pernah memulai episode pengingat.
      await bumpConversation(tx, conv.id, { at, direction, preview: previewFor(type, body), startEpisode: !conv.isInternal })
      events.push({
        type: 'message.created',
        conversationId: conv.id,
        messageId: msg.id,
        direction,
        ...(conv.isInternal ? { internal: true } : {}),
      })
      events.push({ type: 'conversation.updated', conversationId: conv.id })
      if (direction === 'in' && opts.features.auto_reply && !conv.isInternal) {
        tasks.push({ type: 'autoReply', conversationId: conv.id, messageAt: at, senderName })
      }
    }
    // Dicoba lagi pada pesan grup berikutnya selama judul belum didapat (dibatasi di tasks.ts).
    if (isGroup && !conv.title) {
      tasks.push({ type: 'fetchGroupTitle', conversationId: conv.id, chatId })
    }
    return { handled: true, events, tasks }
  })
}

/** Update pesan by wa_message_id, termasuk yang di Sampah (tanpa memulihkan). */
async function updateByWaId(
  db: Db,
  waMessageId: string | undefined,
  patch: (row: typeof messages.$inferSelect) => Partial<typeof messages.$inferInsert> | null,
  after?: (tx: Tx, row: typeof messages.$inferSelect) => Promise<BusEvent[]>,
): Promise<IngestResult> {
  if (!waMessageId) return { handled: false, events: [], tasks: [] }
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(messages)
      .where(eq(messages.waMessageId, waMessageId))
      .for('update')
      .limit(1)
    if (!row) return { handled: false, events: [], tasks: [] }
    const values = patch(row)
    if (!values) return { handled: true, events: [], tasks: [] }
    await tx.update(messages).set(values).where(eq(messages.id, row.id))
    const extra = after ? await after(tx, row) : []
    return {
      handled: true,
      events: [{ type: 'message.updated', conversationId: row.conversationId, messageId: row.id }, ...extra],
      tasks: [],
    }
  })
}

/** Status ack tidak boleh mundur (read tidak kembali ke delivered); failed tidak menimpa read. */
export function nextAckStatus(current: AckStatus | null, incoming: AckStatus): AckStatus | null {
  if (current === incoming) return null
  if (incoming === 'failed') return current === 'read' ? null : 'failed'
  if (current === 'failed') return incoming
  if (current && ACK_RANK[incoming] <= ACK_RANK[current]) return null
  return incoming
}

const toAck = (v: unknown): AckStatus | undefined =>
  typeof v === 'string' && (ACK_STATUSES as readonly string[]).includes(v) ? (v as AckStatus) : undefined

async function setWaStatus(db: Db, status: string, reason?: string): Promise<IngestResult> {
  const value = { status, reason: reason ?? null, updatedAt: new Date().toISOString() }
  await db
    .insert(settings)
    .values({ key: 'wa_status', value })
    .onDuplicateKeyUpdate({ set: { value } })
  return { handled: true, events: [{ type: 'wa.status', status, reason }], tasks: [] }
}

export async function ingestEvent(db: Db, envelope: WebhookEnvelope, opts: IngestOptions): Promise<IngestResult> {
  const data = (envelope.data ?? {}) as Record<string, unknown>
  switch (envelope.event) {
    case 'message.received':
    case 'message.sent':
      return handleMessage(db, data as unknown as WaMessage, opts)

    case 'message.ack':
    case 'message.failed': {
      const status = envelope.event === 'message.failed' ? 'failed' : toAck(data.status)
      if (!status) return { handled: false, events: [], tasks: [] }
      return updateByWaId(db, str(data.messageId) ?? str(data.id), (row) => {
        const next = nextAckStatus(row.ackStatus, status)
        return next ? { ackStatus: next } : null
      })
    }

    case 'message.revoked':
      return updateByWaId(
        db,
        str(data.revokedId) ?? str(data.id),
        (row) => (row.isRevoked ? null : { isRevoked: true }),
        // Pesan masuk yang ditarik pelanggan tidak lagi dihitung "belum selesai".
        async (tx, row) => {
          if (row.direction !== 'in' || row.resolvedAt) return []
          await recountOpen(tx, row.conversationId)
          return [{ type: 'conversation.updated', conversationId: row.conversationId }]
        },
      )

    case 'message.edited':
      return updateByWaId(db, str(data.messageId), () => ({
        body: typeof data.body === 'string' ? data.body : '',
        editedAt: new Date((typeof data.timestamp === 'number' ? data.timestamp : Date.now() / 1000) * 1000),
      }))

    case 'message.reaction':
      return updateByWaId(db, str(data.messageId), (row) => {
        if (data.reactions && typeof data.reactions === 'object') {
          return { reactions: data.reactions as Record<string, string> }
        }
        const senderId = str(data.senderId)
        if (!senderId) return null
        const reactions = { ...(row.reactions ?? {}) }
        const emoji = typeof data.reaction === 'string' ? data.reaction : ''
        if (emoji) reactions[senderId] = emoji
        else delete reactions[senderId]
        return { reactions }
      })

    case 'session.status':
      return setWaStatus(db, str(data.status) ?? 'unknown')
    case 'session.disconnected':
      return setWaStatus(db, 'disconnected', str(data.reason))
    case 'session.qr':
      return setWaStatus(db, 'qr_ready')

    default:
      return { handled: false, events: [], tasks: [] }
  }
}

/**
 * Mencatat pesan yang dikirim staff/auto-reply dari respons `send-*` (SPEC §4.4).
 * Kalau echo `message.sent` datang duluan, baris yang ada diambil alih: user & source diisi.
 */
export async function recordOutgoingMessage(
  db: Db,
  input: {
    conversationId: number
    waMessageId: string
    source: 'staff' | 'auto_reply' | 'forward'
    userId: number | null
    type: string
    body: string | null
    quotedWaMessageId?: string
    at: Date
  },
): Promise<{ id: number; created: boolean }> {
  return db.transaction(async (tx) => {
    const msg = await insertMessageOnce(tx, {
      conversationId: input.conversationId,
      waMessageId: input.waMessageId,
      direction: 'out',
      source: input.source,
      userId: input.userId,
      type: input.type,
      body: input.body,
      quotedWaMessageId: input.quotedWaMessageId,
      ackStatus: 'pending',
      waTimestamp: input.at,
    })
    if (msg.created) {
      await bumpConversation(tx, input.conversationId, {
        at: input.at,
        direction: 'out',
        preview: previewFor(input.type, input.body),
        replied: input.source === 'staff',
      })
    } else {
      // Echo menang balapan: ambil alih kepemilikan, tanpa menimpa source staff/auto_reply lain.
      await tx
        .update(messages)
        .set({ source: input.source, userId: input.userId })
        .where(and(eq(messages.id, msg.id), eq(messages.source, 'phone')))
    }
    if (input.userId) {
      await tx
        .update(conversations)
        .set({ lastRepliedByUserId: input.userId })
        .where(eq(conversations.id, input.conversationId))
    }
    return msg
  })
}
