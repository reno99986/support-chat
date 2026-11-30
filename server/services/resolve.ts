/**
 * Resolve per pesan (SPEC-UPDATE-01 §B) + hitungan berbasis tiket (milestone 12 §B).
 *
 * Pesan masuk "belum selesai" = `direction = 'in' AND is_revoked = false AND resolved_at IS NULL
 * AND deleted_at IS NULL`. Pesan di tiket aktif tidak dihitung sendiri: satu tiket aktif = satu
 * "belum selesai", dan status pesannya dikunci mengikuti tiket. Hitungan percakapan selalu dihitung
 * ulang dari sumbernya di transaksi yang sama (`recomputeConversationCounts`), bukan di-increment.
 */
import { and, asc, eq, inArray, isNull, lt, notExists, or, sql, type SQL } from 'drizzle-orm'
import type { Db } from '../db/client'
import { ACTIVE_TICKET_STATUSES, conversations, messages, ticketEvents, ticketMessages, tickets } from '../db/schema'
import { notDeleted } from '../db/soft-delete'
import type { DbOrTx } from './ingest'
import { ticketNumber } from './ticket-number'

export type ResolveScope = 'single' | 'until_here'

export class ResolveError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message)
  }
}

const isOpen = and(eq(messages.direction, 'in'), eq(messages.isRevoked, false), isNull(messages.resolvedAt))!

const ACTIVE = [...ACTIVE_TICKET_STATUSES]
const activeTicketSql = sql`${tickets.status} IN (${sql.join(ACTIVE.map((s) => sql`${s}`), sql`, `)})`

/** Pesan tidak ada di tiket aktif ("pesan lepas"). */
export const notInActiveTicket = notExists(
  sql`(SELECT 1 FROM ${ticketMessages} INNER JOIN ${tickets} ON ${tickets.id} = ${ticketMessages.ticketId}
      WHERE ${ticketMessages.messageId} = ${messages.id} AND ${activeTicketSql})`,
)

/**
 * Hitung ulang semua angka percakapan dari sumbernya:
 * belum_selesai = pesan lepas belum selesai + tiket aktif; progress/testing sama, per status.
 */
export async function recomputeConversationCounts(tx: DbOrTx, conversationId: number): Promise<number> {
  const [loose] = await tx
    .select({
      n: sql<number>`COUNT(*)`,
      p: sql<number>`COALESCE(SUM(${messages.workStatus} = 'in_progress'), 0)`,
      t: sql<number>`COALESCE(SUM(${messages.workStatus} = 'testing'), 0)`,
    })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), isOpen, notDeleted(messages), notInActiveTicket))
  const [tk] = await tx
    .select({
      n: sql<number>`COUNT(*)`,
      p: sql<number>`COALESCE(SUM(${tickets.status} = 'in_progress'), 0)`,
      t: sql<number>`COALESCE(SUM(${tickets.status} = 'testing'), 0)`,
    })
    .from(tickets)
    .where(and(eq(tickets.conversationId, conversationId), activeTicketSql))
  const n = Number(loose?.n ?? 0) + Number(tk?.n ?? 0)
  await tx
    .update(conversations)
    .set({
      openCount: n,
      progressCount: Number(loose?.p ?? 0) + Number(tk?.p ?? 0),
      testingCount: Number(loose?.t ?? 0) + Number(tk?.t ?? 0),
      status: n > 0 ? 'open' : 'resolved',
    })
    .where(eq(conversations.id, conversationId))
  return n
}

/** Nama lama, dipakai ingest. */
export const recountOpen = recomputeConversationCounts

/** Tiket aktif yang memuat pesan-pesan ini: messageId → nomor tiket. */
async function lockedBy(tx: DbOrTx, messageIds: number[]): Promise<Map<number, number>> {
  if (!messageIds.length) return new Map()
  const rows = await tx
    .select({ messageId: ticketMessages.messageId, ticketId: ticketMessages.ticketId })
    .from(ticketMessages)
    .innerJoin(tickets, eq(tickets.id, ticketMessages.ticketId))
    .where(and(inArray(ticketMessages.messageId, messageIds), activeTicketSql))
  return new Map(rows.map((r) => [r.messageId, r.ticketId]))
}

const lockedError = (ticketId: number) => new ResolveError(409, `Ubah status lewat tiket #${ticketNumber(ticketId)}`)

export interface ResolveResult {
  conversationId: number
  messageIds: number[]
  /** Tiket yang ikut berubah (Selesaikan semua). */
  ticketIds?: number[]
}

async function markResolved(
  tx: DbOrTx,
  conversationId: number,
  where: SQL,
  userId: number,
  now: Date,
  resolution: 'staff' | 'ticket' = 'staff',
): Promise<number[]> {
  const rows = await tx
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), isOpen, where))
    .orderBy(asc(messages.waTimestamp), asc(messages.id))
    .for('update')
  const ids = rows.map((r) => r.id)
  if (!ids.length) return ids
  await tx
    .update(messages)
    .set({ resolvedAt: now, resolvedByUserId: userId, resolution, workStatus: null, workStatusAt: null, workStatusByUserId: null })
    .where(and(inArray(messages.id, ids), isNull(messages.resolvedAt)))
  await tx
    .update(conversations)
    .set({ lastResolvedAt: now, lastResolvedByUserId: userId })
    .where(eq(conversations.id, conversationId))
  return ids
}

/** Ambil pesan masuk target lalu bangun kondisi `single` / `until_here` (grup: pengirim yang sama). */
async function scopedTarget(tx: DbOrTx, messageId: number, scope: ResolveScope) {
    const [m] = await tx
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        direction: messages.direction,
        isRevoked: messages.isRevoked,
        senderWaId: messages.senderWaId,
        at: messages.waTimestamp,
        type: conversations.type,
      })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(and(eq(messages.id, messageId), notDeleted(messages)))
      .limit(1)
    if (!m) throw new ResolveError(404, 'Pesan tidak ditemukan')
    if (m.direction !== 'in') throw new ResolveError(400, 'Hanya pesan masuk yang bisa diselesaikan')
    if (m.isRevoked) throw new ResolveError(400, 'Pesan sudah dihapus pelanggan')

    let where: SQL
    if (scope === 'single') {
      where = eq(messages.id, m.id)
    } else {
      where = or(lt(messages.waTimestamp, m.at), and(eq(messages.waTimestamp, m.at), sql`${messages.id} <= ${m.id}`))!
      if (m.type === 'group') where = and(where, sql`${messages.senderWaId} <=> ${m.senderWaId}`)!
    }
    return { conversationId: m.conversationId, where }
}

/**
 * Selesaikan satu pesan masuk. `until_here` ikut menyelesaikan pesan belum selesai sebelumnya:
 * di chat pribadi semuanya, di grup hanya dari pengirim yang sama.
 */
export async function resolveMessage(
  db: Db,
  input: { messageId: number; userId: number; scope: ResolveScope; now?: Date },
): Promise<ResolveResult> {
  const now = input.now ?? new Date()
  return db.transaction(async (tx) => {
    const m = await scopedTarget(tx, input.messageId, input.scope)
    const locked = (await lockedBy(tx, [input.messageId])).get(input.messageId)
    if (locked) throw lockedError(locked)
    const where = and(m.where, notDeleted(messages), notInActiveTicket)!
    const messageIds = await markResolved(tx, m.conversationId, where, input.userId, now)
    await recountOpen(tx, m.conversationId)
    return { conversationId: m.conversationId, messageIds }
  })
}

/** "Selesaikan semua": semua pesan lepas diselesaikan dan semua tiket aktif ditandai Selesai. */
export async function resolveAll(
  db: Db,
  input: { conversationId: number; userId: number; now?: Date },
): Promise<ResolveResult> {
  const now = input.now ?? new Date()
  return db.transaction(async (tx) => {
    const [c] = await tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.id, input.conversationId), notDeleted(conversations)))
      .for('update')
      .limit(1)
    if (!c) throw new ResolveError(404, 'Percakapan tidak ditemukan')
    const messageIds = await markResolved(tx, c.id, and(notDeleted(messages), notInActiveTicket)!, input.userId, now)
    const active = await tx
      .select({ id: tickets.id, status: tickets.status })
      .from(tickets)
      .where(and(eq(tickets.conversationId, c.id), activeTicketSql))
      .for('update')
    for (const t of active) {
      await tx.update(tickets).set({ status: 'resolved', resolvedAt: now, resolvedByUserId: input.userId }).where(eq(tickets.id, t.id))
      await tx.insert(ticketEvents).values({ ticketId: t.id, userId: input.userId, type: 'status', data: { from: t.status, to: 'resolved', bulk: true } })
      const ids = (await tx.select({ id: ticketMessages.messageId }).from(ticketMessages).where(eq(ticketMessages.ticketId, t.id))).map((r) => r.id)
      if (ids.length) messageIds.push(...(await markResolved(tx, c.id, inArray(messages.id, ids), input.userId, now, 'ticket')))
    }
    await recountOpen(tx, c.id)
    return { conversationId: c.id, messageIds, ticketIds: active.map((t) => t.id) }
  })
}

/** Batalkan resolve. Hanya penyelesainya atau admin; pesan tanpa penyelesai (riwayat/legacy) boleh siapa saja. */
export async function unresolveMessage(
  db: Db,
  input: { messageId: number; user: { id: number; role: 'admin' | 'staff' } },
): Promise<ResolveResult> {
  return db.transaction(async (tx) => {
    const [m] = await tx
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        resolvedAt: messages.resolvedAt,
        resolvedBy: messages.resolvedByUserId,
        isRevoked: messages.isRevoked,
      })
      .from(messages)
      .where(and(eq(messages.id, input.messageId), notDeleted(messages)))
      .for('update')
      .limit(1)
    if (!m) throw new ResolveError(404, 'Pesan tidak ditemukan')
    const locked = (await lockedBy(tx, [m.id])).get(m.id)
    if (locked) throw lockedError(locked)
    if (!m.resolvedAt || m.isRevoked) return { conversationId: m.conversationId, messageIds: [] }
    if (m.resolvedBy && m.resolvedBy !== input.user.id && input.user.role !== 'admin') {
      throw new ResolveError(403, 'Hanya yang menyelesaikan atau admin yang bisa membatalkan')
    }
    await tx
      .update(messages)
      .set({ resolvedAt: null, resolvedByUserId: null, resolution: null })
      .where(eq(messages.id, m.id))
    await recountOpen(tx, m.conversationId)
    return { conversationId: m.conversationId, messageIds: [m.id] }
  })
}

// --- status per pesan (dropdown: belum selesai / sedang dikerjakan / sedang dites / selesai) -------

export type MessageStatus = 'open' | 'in_progress' | 'testing' | 'resolved'

export interface StatusResult extends ResolveResult {
  /** Pesan yang dilewati karena diselesaikan staff lain (hanya penyelesai atau admin yang boleh mengubah). */
  skipped: number
}

/**
 * Ubah status pesan-pesan masuk di satu percakapan. Pesan keluar, revoked, atau dari percakapan lain diabaikan.
 * Mengubah pesan yang sudah selesai kembali ke belum selesai / sedang dikerjakan mengikuti aturan "batalkan":
 * hanya penyelesainya atau admin; pesan tanpa penyelesai (riwayat/legacy) boleh siapa saja.
 */
export async function setMessagesStatus(
  db: Db,
  input: {
    conversationId: number
    messageIds: number[]
    status: MessageStatus
    user: { id: number; role: 'admin' | 'staff' }
    now?: Date
  },
): Promise<StatusResult> {
  return db.transaction((tx) => setMessagesStatusTx(tx, input))
}

/** Sama dengan `setMessagesStatus`, di dalam transaksi yang sudah ada (dipakai tiket). */
export async function setMessagesStatusTx(
  tx: DbOrTx,
  input: {
    conversationId: number
    messageIds: number[]
    status: MessageStatus
    user: { id: number; role: 'admin' | 'staff' }
    now?: Date
    /** Dipanggil dari tiket: abaikan kunci tiket & izin per pesan (izin sudah dicek di tiket). */
    viaTicket?: boolean
  },
): Promise<StatusResult> {
  const now = input.now ?? new Date()
  {
    const [c] = await tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.id, input.conversationId))
      .for('update')
      .limit(1)
    if (!c) throw new ResolveError(404, 'Percakapan tidak ditemukan')
    let ids = [...new Set(input.messageIds)]
    if (!ids.length) return { conversationId: c.id, messageIds: [], skipped: 0 }
    let skipped = 0
    if (!input.viaTicket) {
      // Pesan di tiket aktif: statusnya mengikuti tiket. Satu pesan → 409, banyak → dilewati.
      const locked = await lockedBy(tx, ids)
      if (locked.size && ids.length === 1) throw lockedError(locked.get(ids[0]!)!)
      skipped += ids.filter((id) => locked.has(id)).length
      ids = ids.filter((id) => !locked.has(id))
      if (!ids.length) return { conversationId: c.id, messageIds: [], skipped }
    }

    if (input.status === 'resolved') {
      const where = input.viaTicket ? inArray(messages.id, ids) : and(inArray(messages.id, ids), notDeleted(messages))!
      const messageIds = await markResolved(tx, c.id, where, input.user.id, now, input.viaTicket ? 'ticket' : 'staff')
      await recountOpen(tx, c.id)
      return { conversationId: c.id, messageIds, skipped }
    }

    const rows = await tx
      .select({
        id: messages.id,
        resolvedAt: messages.resolvedAt,
        resolvedBy: messages.resolvedByUserId,
        workStatus: messages.workStatus,
        workBy: messages.workStatusByUserId,
      })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, c.id),
          inArray(messages.id, ids),
          eq(messages.direction, 'in'),
          eq(messages.isRevoked, false),
          input.viaTicket ? undefined : notDeleted(messages),
        ),
      )
      .for('update')
    const change: number[] = []
    for (const r of rows) {
      if (!input.viaTicket && r.resolvedAt && r.resolvedBy && r.resolvedBy !== input.user.id && input.user.role !== 'admin') {
        skipped++
        continue
      }
      const current: MessageStatus = r.resolvedAt ? 'resolved' : (r.workStatus ?? 'open')
      const sameOwner = r.workBy === input.user.id
      if (current === input.status && (input.status === 'open' || sameOwner)) continue
      change.push(r.id)
    }
    if (change.length) {
      await tx
        .update(messages)
        .set({
          resolvedAt: null,
          resolvedByUserId: null,
          resolution: null,
          workStatus: input.status === 'open' ? null : input.status,
          workStatusAt: input.status === 'open' ? null : now,
          workStatusByUserId: input.status === 'open' ? null : input.user.id,
        })
        .where(inArray(messages.id, change))
    }
    await recountOpen(tx, c.id)
    return { conversationId: c.id, messageIds: change, skipped }
  }
}
