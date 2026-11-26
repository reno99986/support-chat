/**
 * Auto-reply di luar jam kerja (SPEC §3.2 `auto_reply`).
 *
 * Dikirim paling banyak sekali per percakapan per cooldown. Klaim cooldown dilakukan dengan satu
 * UPDATE bersyarat, jadi dua webhook yang datang bersamaan tidak menghasilkan dua auto-reply.
 */
import { and, eq, isNull, lt, or } from 'drizzle-orm'
import type { BusinessHours, Weekday } from '../../shared/types/api'
import type { Db } from '../db/client'
import { contacts, conversations } from '../db/schema'
import { bus } from './bus'
import { recordOutgoingMessage } from './ingest'
import type { OpenwaClient } from './openwa'
import { getAdminSettings } from './settings'

const WEEKDAYS: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const DAY_LABELS: Record<Weekday, string> = {
  mon: 'Senin',
  tue: 'Selasa',
  wed: 'Rabu',
  thu: 'Kamis',
  fri: 'Jumat',
  sat: 'Sabtu',
  sun: 'Minggu',
}

/** Pesan yang lebih tua dari ini (mis. sinkron riwayat setelah reconnect) tidak dibalas otomatis. */
export const AUTO_REPLY_MAX_AGE_MS = 10 * 60 * 1000

/** Hari & menit-sejak-tengah-malam pada zona waktu jam kerja. */
export function localTime(timezone: string, now: Date): { day: Weekday; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  const day = get('weekday').slice(0, 3).toLowerCase() as Weekday
  return { day, minutes: Number(get('hour')) * 60 + Number(get('minute')) }
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h! * 60 + m!
}

export function isWithinBusinessHours(hours: BusinessHours, now: Date): boolean {
  const { day, minutes } = localTime(hours.timezone, now)
  return (hours.days[day] ?? []).some((r) => minutes >= toMinutes(r.start) && minutes < toMinutes(r.end))
}

/** Jam buka berikutnya untuk placeholder `{jam_buka}`, mis. "hari ini pukul 13:00" / "Senin pukul 08:00". */
export function nextOpening(hours: BusinessHours, now: Date): string | null {
  const { day, minutes } = localTime(hours.timezone, now)
  const start = WEEKDAYS.indexOf(day)
  for (let offset = 0; offset < 7; offset++) {
    const d = WEEKDAYS[(start + offset) % 7]!
    const ranges = [...(hours.days[d] ?? [])].sort((a, b) => toMinutes(a.start) - toMinutes(b.start))
    const next = ranges.find((r) => offset > 0 || toMinutes(r.start) > minutes)
    if (!next) continue
    const when = offset === 0 ? 'hari ini' : offset === 1 ? 'besok' : DAY_LABELS[d]
    return `${when} pukul ${next.start}`
  }
  return null
}

export function renderAutoReply(template: string, vars: { nama: string; jam_buka: string }): string {
  return template.replace(/\{(nama|jam_buka)\}/g, (_, k: 'nama' | 'jam_buka') => vars[k])
}

export interface AutoReplyDeps {
  db: Db
  openwa: OpenwaClient
  now?: () => Date
}

export type AutoReplyOutcome =
  | 'sent'
  | 'disabled'
  | 'in_hours'
  | 'group'
  | 'cooldown'
  | 'stale'
  | 'not_found'
  | 'failed'

const isDeadlock = (err: unknown) =>
  (err as { code?: string })?.code === 'ER_LOCK_DEADLOCK' ||
  (err as { cause?: { code?: string } })?.cause?.code === 'ER_LOCK_DEADLOCK'

/** Ulangi query yang kalah deadlock (InnoDB membatalkan salah satu transaksi yang berebut baris). */
async function retryDeadlock<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn()
    } catch (err) {
      if (!isDeadlock(err) || i >= attempts) throw err
      await new Promise((r) => setTimeout(r, 20 * i))
    }
  }
}

/** Dipanggil setelah pesan masuk tercatat. Tidak melempar error. */
export async function maybeSendAutoReply(
  deps: AutoReplyDeps,
  input: { conversationId: number; messageAt: Date; senderName?: string | null },
): Promise<AutoReplyOutcome> {
  const { db, openwa } = deps
  const now = deps.now?.() ?? new Date()
  const s = await getAdminSettings(db)
  if (!s.features.auto_reply) return 'disabled'
  if (now.getTime() - input.messageAt.getTime() > AUTO_REPLY_MAX_AGE_MS) return 'stale'
  if (isWithinBusinessHours(s.businessHours, now)) return 'in_hours'

  const [conv] = await db
    .select({
      id: conversations.id,
      chatId: conversations.chatId,
      type: conversations.type,
      sentAt: conversations.autoReplySentAt,
      displayName: contacts.displayName,
      pushName: contacts.pushName,
    })
    .from(conversations)
    .leftJoin(contacts, eq(contacts.id, conversations.contactId))
    .where(eq(conversations.id, input.conversationId))
    .limit(1)
  if (!conv) return 'not_found'
  if (conv.type === 'group' && !s.autoReply.includeGroups) return 'group'

  // Klaim atomik: hanya satu proses yang berhasil mengisi auto_reply_sent_at dalam satu cooldown.
  const cutoff = new Date(now.getTime() - s.autoReply.cooldownHours * 3600_000)
  const [claim] = await retryDeadlock(() =>
    db
      .update(conversations)
      .set({ autoReplySentAt: now })
      .where(
        and(
          eq(conversations.id, conv.id),
          or(isNull(conversations.autoReplySentAt), lt(conversations.autoReplySentAt, cutoff)),
        ),
      ),
  )
  if (!claim.affectedRows) return 'cooldown'

  const nama = (conv.type === 'group' ? input.senderName : (conv.displayName ?? conv.pushName))?.trim() || 'Kak'
  const text = renderAutoReply(s.autoReply.message, {
    nama,
    jam_buka: nextOpening(s.businessHours, now) ?? 'hari kerja berikutnya',
  })

  let sent
  try {
    sent = await openwa.sendText({ chatId: conv.chatId, text })
    if (!sent?.messageId) throw new Error('OpenWA tidak mengembalikan ID pesan')
  } catch (err) {
    // Belum terkirim: kembalikan klaim supaya pesan berikutnya bisa mencoba lagi.
    await db
      .update(conversations)
      .set({ autoReplySentAt: conv.sentAt })
      .where(eq(conversations.id, conv.id))
      .catch(() => {})
    console.warn('[auto-reply] gagal kirim:', (err as Error).message)
    return 'failed'
  }

  // Sudah terkirim: klaim dipertahankan walau pencatatan gagal (echo message.sent tetap mencatatnya).
  try {
    const msg = await retryDeadlock(() =>
      recordOutgoingMessage(db, {
        conversationId: conv.id,
        waMessageId: sent.messageId,
        source: 'auto_reply',
        userId: null,
        type: 'text',
        body: text,
        at: sent.timestamp ? new Date(sent.timestamp * 1000) : now,
      }),
    )
    bus.publish({ type: msg.created ? 'message.created' : 'message.updated', conversationId: conv.id, messageId: msg.id, direction: 'out' })
    bus.publish({ type: 'conversation.updated', conversationId: conv.id })
  } catch (err) {
    console.warn('[auto-reply] terkirim tapi gagal dicatat:', (err as Error).message)
  }
  return 'sent'
}
