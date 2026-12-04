/**
 * Pengingat "belum dibalas" ke grup internal (SPEC-UPDATE-04).
 *
 * Episode: `conversations.unread_since` diisi pesan masuk pertama sejak percakapan terakhir dibuka /
 * dibalas (ingest), dan dikosongkan saat dibuka (`markConversationRead`) atau dibalas staff/HP.
 * Worker (`server/plugins/forward.ts`) tiap menit mengambil episode yang lebih tua dari jeda, mengklaimnya
 * dengan UPDATE bersyarat (`forwarded_at`), lalu mengirim SATU pesan digest ke grup tujuan.
 *
 * - Sekali per episode; kalau kirim gagal, dicoba sekali lagi di putaran berikutnya lalu berhenti.
 * - Episode > 24 jam diabaikan; `unread_since` tidak pernah di-backfill dari data lama.
 * - Percakapan asal bisa dibatasi admin (`sourceChatIds`); kosong = semua percakapan.
 * - Grup tujuan ditandai `is_internal`: tidak memicu pengingat / auto-reply, disembunyikan dari inbox.
 */
import { and, asc, eq, gte, inArray, isNull, lte, ne, sql } from 'drizzle-orm'
import type { ForwardSettings } from '../../shared/types/api'
import type { Db } from '../db/client'
import { contacts, conversations, messages, notificationForwards, settings } from '../db/schema'
import { notDeleted } from '../db/soft-delete'
import { isWithinBusinessHours } from './autoreply'
import { bus } from './bus'
import { previewFor, recordOutgoingMessage } from './ingest'
import type { OpenwaClient } from './openwa'
import { getAdminSettings } from './settings'

export const DEFAULT_FORWARD: ForwardSettings = {
  enabled: false,
  delayMinutes: 5,
  targetChatId: null,
  businessHoursOnly: false,
  maxPerRun: 5,
  sourceChatIds: [],
}
/** Batas jumlah percakapan asal yang bisa dipilih. */
export const MAX_SOURCES = 200
/** Episode lebih tua dari ini tidak dikirimi pengingat (mis. data sebelum fitur aktif). */
export const FORWARD_MAX_EPISODE_MS = 24 * 60 * 60 * 1000
export const SNIPPETS_PER_CONVERSATION = 3
export const SNIPPET_MAX_CHARS = 100
export const MAX_REMINDER_CHARS = 3000
/** Batas percakapan yang diklaim per putaran (sisanya putaran berikutnya). */
const CLAIM_LIMIT = 50
/** Kirim gagal: 1 percobaan awal + 1 retry per episode. */
const MAX_ATTEMPTS = 2

export class ForwardError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message)
  }
}

// --- settings --------------------------------------------------------------------------------------

export async function getForwardSettings(db: Db): Promise<ForwardSettings> {
  const [row] = await db.select().from(settings).where(eq(settings.key, 'forward')).limit(1)
  return { ...DEFAULT_FORWARD, ...((row?.value ?? {}) as Partial<ForwardSettings>) }
}

/**
 * Simpan pengaturan. Grup tujuan harus percakapan grup yang ada (bukan di Sampah); grup itu ditandai
 * internal, dan tujuan lama dikembalikan jadi percakapan biasa.
 */
export async function saveForwardSettings(db: Db, input: ForwardSettings): Promise<ForwardSettings> {
  const prev = await getForwardSettings(db)
  // Grup tujuan tidak pernah jadi asal (pengingat tidak boleh memicu pengingat).
  const sourceChatIds = [...new Set(input.sourceChatIds ?? [])].filter((id) => id !== input.targetChatId)
  if (sourceChatIds.length > MAX_SOURCES) throw new ForwardError(400, `Maksimal ${MAX_SOURCES} percakapan asal`)
  const value: ForwardSettings = { ...input, sourceChatIds }
  return db.transaction(async (tx) => {
    if (value.targetChatId) {
      const [target] = await tx
        .select({ id: conversations.id, type: conversations.type })
        .from(conversations)
        .where(and(eq(conversations.chatId, value.targetChatId), notDeleted(conversations)))
        .limit(1)
      if (!target) throw new ForwardError(400, 'Grup tujuan tidak ditemukan')
      if (target.type !== 'group') throw new ForwardError(400, 'Tujuan pengingat harus grup WhatsApp')
      await tx.update(conversations).set({ isInternal: true, unreadSince: null, forwardedAt: null }).where(eq(conversations.id, target.id))
    } else if (value.enabled) {
      throw new ForwardError(400, 'Pilih grup tujuan sebelum mengaktifkan pengingat')
    }
    if (prev.targetChatId && prev.targetChatId !== value.targetChatId) {
      await tx.update(conversations).set({ isInternal: false }).where(eq(conversations.chatId, prev.targetChatId))
    }
    await tx.insert(settings).values({ key: 'forward', value }).onDuplicateKeyUpdate({ set: { value } })
    return value
  })
}

// --- format pesan ----------------------------------------------------------------------------------

export interface ReminderSnippet {
  /** Nama pengirim (grup); null untuk chat pribadi. */
  sender: string | null
  type: string
  body: string | null
}

export interface ReminderItem {
  conversationId: number
  title: string
  isGroup: boolean
  since: Date
  /** Jumlah pesan masuk sejak `since`. */
  total: number
  /** Pesan masuk paling awal di episode (urut waktu). */
  snippets: ReminderSnippet[]
}

export interface ReminderOptions {
  appUrl: string
  timezone: string
  /** Percakapan yang tidak dirinci ("…dan N percakapan lain"). */
  extraCount?: number
  maxChars?: number
  snippetsPerConversation?: number
}

/** Karakter format WhatsApp di teks pelanggan diganti karakter mirip supaya tidak merusak format. */
export function escapeWa(text: string): string {
  return text.replace(/[*_~`]/g, (c) => ({ '*': '∗', _: 'ˍ', '~': '∼', '`': 'ˋ' })[c]!)
}

export function snippetText(type: string, body: string | null, max = SNIPPET_MAX_CHARS): string {
  const text = previewFor(type, body).replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

function age(since: Date, now: Date): string {
  const min = Math.max(0, Math.floor((now.getTime() - since.getTime()) / 60_000))
  if (min < 60) return `${min} mnt`
  const h = Math.floor(min / 60)
  return min % 60 ? `${h} jam ${min % 60} mnt` : `${h} jam`
}

function clock(at: Date, timezone: string): string {
  return new Intl.DateTimeFormat('id-ID', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at)
}

function build(items: ReminderItem[], now: Date, opts: ReminderOptions, perConv: number): string {
  const extra = opts.extraCount ?? 0
  const base = opts.appUrl.replace(/\/+$/, '')
  const blocks: string[] = [`⏰ *Pengingat: ${items.length + extra} percakapan belum dibalas*`]
  items.forEach((it, i) => {
    const lines = [
      `*${i + 1}. ${escapeWa(it.title)}*${it.isGroup ? ' (grup)' : ''} · ${it.total} pesan · sejak ${clock(it.since, opts.timezone)} (${age(it.since, now)})`,
    ]
    const shown = it.snippets.slice(0, perConv)
    for (const s of shown) {
      const who = it.isGroup && s.sender ? `${escapeWa(s.sender)}: ` : ''
      lines.push(`• ${who}${escapeWa(snippetText(s.type, s.body))}`)
    }
    if (it.total > shown.length) lines.push(`_+${it.total - shown.length} pesan lainnya_`)
    if (base) lines.push(`👉 ${base}/?c=${it.conversationId}`)
    blocks.push(lines.join('\n'))
  })
  if (extra > 0) blocks.push(`_…dan ${extra} percakapan lain belum dibalas_${base ? `\n👉 ${base}/` : ''}`)
  blocks.push('_Dibuka atau dibalas di SupportChat akan menghentikan pengingat ini._')
  return blocks.join('\n\n')
}

/** Susun satu pesan digest. Kalau terlalu panjang, cuplikan per percakapan dikurangi. */
export function renderReminder(items: ReminderItem[], now: Date, opts: ReminderOptions): string {
  const max = opts.maxChars ?? MAX_REMINDER_CHARS
  for (let n = opts.snippetsPerConversation ?? SNIPPETS_PER_CONVERSATION; n >= 0; n--) {
    const text = build(items, now, opts, n)
    if (text.length <= max) return text
  }
  return `${build(items, now, opts, 0).slice(0, max - 1)}…`
}

// --- worker ----------------------------------------------------------------------------------------

export interface ForwardDeps {
  db: Db
  openwa: Pick<OpenwaClient, 'sendText'>
  /** Session WhatsApp siap kirim? */
  waReady: () => Promise<boolean>
  appUrl: string
  now?: () => Date
}

export type ForwardOutcome =
  | { outcome: 'disabled' | 'outside_hours' | 'idle' | 'wa_not_ready' }
  | { outcome: 'sent'; conversationIds: number[]; waMessageId: string }
  | { outcome: 'failed'; conversationIds: number[]; error: string }

const titleOf = (r: { type: 'individual' | 'group'; title: string | null; chatId: string; displayName: string | null; pushName: string | null; phone: string | null }) =>
  r.type === 'group' ? (r.title ?? r.chatId) : (r.displayName ?? r.pushName ?? (r.phone ? `+${r.phone}` : null) ?? r.title ?? r.chatId)

/** Satu putaran worker. Tidak melempar error untuk kegagalan kirim. */
export async function runForward(deps: ForwardDeps): Promise<ForwardOutcome> {
  const { db } = deps
  const now = deps.now?.() ?? new Date()
  const s = await getForwardSettings(db)
  if (!s.enabled || !s.targetChatId) return { outcome: 'disabled' }
  const admin = await getAdminSettings(db)
  if (s.businessHoursOnly && !isWithinBusinessHours(admin.businessHours, now)) return { outcome: 'outside_hours' }

  const due = new Date(now.getTime() - s.delayMinutes * 60_000)
  const oldest = new Date(now.getTime() - FORWARD_MAX_EPISODE_MS)
  const candidates = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(
      and(
        lte(conversations.unreadSince, due),
        gte(conversations.unreadSince, oldest),
        isNull(conversations.forwardedAt),
        notDeleted(conversations),
        eq(conversations.forwardMode, 'default'),
        eq(conversations.isInternal, false),
        eq(conversations.status, 'open'),
        sql`${conversations.unreadCount} > 0`,
        ne(conversations.chatId, s.targetChatId),
        // Percakapan asal dipilih admin: hanya itu yang memicu pengingat (kosong = semua).
        s.sourceChatIds.length ? inArray(conversations.chatId, s.sourceChatIds) : undefined,
      ),
    )
    .orderBy(asc(conversations.unreadSince))
    .limit(CLAIM_LIMIT)
  if (!candidates.length) return { outcome: 'idle' }
  // OpenWA belum siap: jangan tandai apa pun, coba lagi putaran berikutnya.
  if (!(await deps.waReady())) return { outcome: 'wa_not_ready' }

  // Klaim atomik: hanya proses yang berhasil mengisi forwarded_at yang mengirim.
  const claimed: number[] = []
  for (const c of candidates) {
    const [res] = await db
      .update(conversations)
      .set({ forwardedAt: now })
      .where(and(eq(conversations.id, c.id), isNull(conversations.forwardedAt)))
    if (res.affectedRows === 1) claimed.push(c.id)
  }
  if (!claimed.length) return { outcome: 'idle' }

  const rows = await db
    .select({
      id: conversations.id,
      type: conversations.type,
      title: conversations.title,
      chatId: conversations.chatId,
      since: conversations.unreadSince,
      displayName: contacts.displayName,
      pushName: contacts.pushName,
      phone: contacts.phone,
    })
    .from(conversations)
    .leftJoin(contacts, eq(contacts.id, conversations.contactId))
    .where(inArray(conversations.id, claimed))
    .orderBy(asc(conversations.unreadSince))
  const items: ReminderItem[] = []
  const skipped: number[] = []
  for (const r of rows) {
    const msgs = await db
      .select({ type: messages.type, body: messages.body, senderName: messages.senderName, senderWaId: messages.senderWaId })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, r.id),
          eq(messages.direction, 'in'),
          eq(messages.isRevoked, false),
          eq(messages.imported, false),
          notDeleted(messages),
          gte(messages.waTimestamp, r.since!),
        ),
      )
      .orderBy(asc(messages.waTimestamp), asc(messages.id))
    if (!msgs.length) {
      skipped.push(r.id)
      continue
    }
    items.push({
      conversationId: r.id,
      title: titleOf(r),
      isGroup: r.type === 'group',
      since: r.since!,
      total: msgs.length,
      snippets: msgs.slice(0, SNIPPETS_PER_CONVERSATION).map((m) => ({
        sender: r.type === 'group' ? (m.senderName ?? m.senderWaId?.split('@')[0] ?? null) : null,
        type: m.type,
        body: m.body,
      })),
    })
  }
  if (skipped.length) {
    await db.insert(notificationForwards).values(
      skipped.map((conversationId) => ({ conversationId, targetChatId: s.targetChatId!, status: 'skipped' as const, error: 'tidak ada pesan untuk diringkas' })),
    )
  }
  if (!items.length) return { outcome: 'idle' }

  const detail = items.slice(0, s.maxPerRun)
  const text = renderReminder(detail, now, {
    appUrl: deps.appUrl,
    timezone: admin.businessHours.timezone,
    extraCount: items.length - detail.length,
  })
  const ids = items.map((i) => i.conversationId)

  let sent
  try {
    sent = await deps.openwa.sendText({ chatId: s.targetChatId, text })
    if (!sent?.messageId) throw new Error('OpenWA tidak mengembalikan ID pesan')
  } catch (err) {
    // Jangan menulis isi pesan pelanggan ke log/DB: cukup pesan error OpenWA.
    const error = ((err as Error).message ?? 'gagal kirim').slice(0, 255)
    await db.insert(notificationForwards).values(ids.map((conversationId) => ({ conversationId, targetChatId: s.targetChatId!, status: 'failed' as const, error })))
    await releaseForRetry(db, ids, now)
    console.warn(`[forward] gagal kirim pengingat (${ids.length} percakapan):`, error)
    return { outcome: 'failed', conversationIds: ids, error }
  }

  await db.insert(notificationForwards).values(
    ids.map((conversationId) => ({ conversationId, targetChatId: s.targetChatId!, status: 'sent' as const, waMessageId: sent.messageId })),
  )
  await recordReminderMessage(db, s.targetChatId, sent, text, now)
  return { outcome: 'sent', conversationIds: ids, waMessageId: sent.messageId }
}

/** Kirim gagal: kembalikan klaim kalau episode ini baru gagal sekali (1 retry), selain itu biarkan. */
async function releaseForRetry(db: Db, ids: number[], claimedAt: Date) {
  for (const id of ids) {
    const [c] = await db.select({ since: conversations.unreadSince }).from(conversations).where(eq(conversations.id, id)).limit(1)
    if (!c?.since) continue
    const [f] = await db
      .select({ n: sql<number>`COUNT(*)` })
      .from(notificationForwards)
      .where(and(eq(notificationForwards.conversationId, id), eq(notificationForwards.status, 'failed'), gte(notificationForwards.createdAt, c.since)))
    if (Number(f?.n ?? 0) < MAX_ATTEMPTS) {
      await db.update(conversations).set({ forwardedAt: null }).where(and(eq(conversations.id, id), eq(conversations.forwardedAt, claimedAt)))
    }
  }
}

/** Catat pesan pengingat di percakapan grup tujuan (source 'forward': bukan "dibalas dari HP"). */
async function recordReminderMessage(db: Db, targetChatId: string, sent: { messageId: string; timestamp?: number }, text: string, now: Date) {
  try {
    const [target] = await db.select({ id: conversations.id }).from(conversations).where(eq(conversations.chatId, targetChatId)).limit(1)
    if (!target) return
    const msg = await recordOutgoingMessage(db, {
      conversationId: target.id,
      waMessageId: sent.messageId,
      source: 'forward',
      userId: null,
      type: 'text',
      body: text,
      at: sent.timestamp ? new Date(sent.timestamp * 1000) : now,
    })
    bus.publish({ type: msg.created ? 'message.created' : 'message.updated', conversationId: target.id, messageId: msg.id, direction: 'out' })
    bus.publish({ type: 'conversation.updated', conversationId: target.id })
  } catch (err) {
    console.warn('[forward] terkirim tapi gagal dicatat:', (err as Error).message)
  }
}

/** Tombol "Kirim tes" di admin. */
export async function sendTestReminder(deps: Pick<ForwardDeps, 'db' | 'openwa'>, targetChatId: string, now = new Date()) {
  const text = '✅ *Tes pengingat SupportChat*\nPengingat percakapan yang belum dibalas akan dikirim ke grup ini.'
  const sent = await deps.openwa.sendText({ chatId: targetChatId, text })
  if (!sent?.messageId) throw new ForwardError(502, 'OpenWA tidak mengembalikan ID pesan')
  await recordReminderMessage(deps.db, targetChatId, sent, text, now)
  return sent
}
