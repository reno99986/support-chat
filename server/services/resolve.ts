/**
 * Resolve per pesan (SPEC-UPDATE-01 §B).
 *
 * Pesan masuk "belum selesai" = `direction = 'in' AND is_revoked = false AND resolved_at IS NULL`.
 * `conversations.open_count` dan `status` selalu dihitung ulang dari tabel `messages` di transaksi
 * yang sama, jadi dua staff yang menyelesaikan bersamaan tidak membuat hitungannya meleset.
 */
import { and, asc, eq, inArray, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm'
import type { Db } from '../db/client'
import { conversations, messages, ticketEvents, ticketMessages, tickets } from '../db/schema'
import type { DbOrTx } from './ingest'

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

/** Hitung ulang `open_count` + `status` percakapan dari pesannya. */
export async function recountOpen(tx: DbOrTx, conversationId: number): Promise<number> {
  const [row] = await tx
    .select({
      n: sql<number>`COUNT(*)`,
      p: sql<number>`COALESCE(SUM(${messages.workStatus} = 'in_progress'), 0)`,
      t: sql<number>`COALESCE(SUM(${messages.workStatus} = 'testing'), 0)`,
    })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), isOpen))
  const n = Number(row?.n ?? 0)
  await tx
    .update(conversations)
    .set({
      openCount: n,
      progressCount: Number(row?.p ?? 0),
      testingCount: Number(row?.t ?? 0),
      status: n > 0 ? 'open' : 'resolved',
    })
    .where(eq(conversations.id, conversationId))
  return n
}

export interface ResolveResult {
  conversationId: number
  messageIds: number[]
}

async function markResolved(
  tx: DbOrTx,
  conversationId: number,
  where: SQL,
  userId: number,
  now: Date,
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
    .set({ resolvedAt: now, resolvedByUserId: userId, resolution: 'staff', workStatus: null, workStatusAt: null, workStatusByUserId: null })
    .where(and(inArray(messages.id, ids), isNull(messages.resolvedAt)))
  await tx
    .update(conversations)
    .set({ lastResolvedAt: now, lastResolvedByUserId: userId })
    .where(eq(conversations.id, conversationId))
  await autoResolveTickets(tx, ids, userId, now)
  return ids
}

/**
 * Tiket yang semua pesannya sudah selesai ikut ditandai Selesai (SPEC-UPDATE-02 §E.4).
 * Dipanggil setiap ada pesan yang diselesaikan, lewat jalur mana pun.
 */
async function autoResolveTickets(tx: DbOrTx, messageIds: number[], userId: number, now: Date) {
  if (!messageIds.length) return
  const touched = await tx
    .selectDistinct({ id: ticketMessages.ticketId })
    .from(ticketMessages)
    .innerJoin(tickets, eq(tickets.id, ticketMessages.ticketId))
    .where(and(inArray(ticketMessages.messageId, messageIds), ne(tickets.status, 'resolved')))
  for (const { id } of touched) {
    const [left] = await tx
      .select({ n: sql<number>`COUNT(*)` })
      .from(ticketMessages)
      .innerJoin(messages, eq(messages.id, ticketMessages.messageId))
      .where(and(eq(ticketMessages.ticketId, id), isNull(messages.resolvedAt), eq(messages.isRevoked, false)))
    if (Number(left?.n ?? 0) > 0) continue
    const [t] = await tx.select({ status: tickets.status }).from(tickets).where(eq(tickets.id, id)).for('update')
    if (!t || t.status === 'resolved') continue
    await tx.update(tickets).set({ status: 'resolved', resolvedAt: now, resolvedByUserId: userId }).where(eq(tickets.id, id))
    await tx.insert(ticketEvents).values({ ticketId: id, userId, type: 'status', data: { from: t.status, to: 'resolved', auto: true } })
  }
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
      .where(eq(messages.id, messageId))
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
    const messageIds = await markResolved(tx, m.conversationId, m.where, input.userId, now)
    await recountOpen(tx, m.conversationId)
    return { conversationId: m.conversationId, messageIds }
  })
}

export async function resolveAll(
  db: Db,
  input: { conversationId: number; userId: number; now?: Date },
): Promise<ResolveResult> {
  return db.transaction(async (tx) => {
    const [c] = await tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.id, input.conversationId))
      .for('update')
      .limit(1)
    if (!c) throw new ResolveError(404, 'Percakapan tidak ditemukan')
    const messageIds = await markResolved(tx, c.id, sql`TRUE`, input.userId, input.now ?? new Date())
    await recountOpen(tx, c.id)
    return { conversationId: c.id, messageIds }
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
      .where(eq(messages.id, input.messageId))
      .for('update')
      .limit(1)
    if (!m) throw new ResolveError(404, 'Pesan tidak ditemukan')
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
    const ids = [...new Set(input.messageIds)]
    if (!ids.length) return { conversationId: c.id, messageIds: [], skipped: 0 }

    if (input.status === 'resolved') {
      const messageIds = await markResolved(tx, c.id, inArray(messages.id, ids), input.user.id, now)
      await recountOpen(tx, c.id)
      return { conversationId: c.id, messageIds, skipped: 0 }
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
        ),
      )
      .for('update')
    let skipped = 0
    const change: number[] = []
    for (const r of rows) {
      if (r.resolvedAt && r.resolvedBy && r.resolvedBy !== input.user.id && input.user.role !== 'admin') {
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
