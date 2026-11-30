/**
 * Tiket (SPEC-UPDATE-02 §E, milestone 12 §B): beberapa pesan masuk dari satu percakapan jadi satu masalah.
 * Tiket aktif dihitung sebagai satu "belum selesai" dan mengunci status pesannya; status tiket diteruskan
 * ke pesan lewat `setMessagesStatusTx({ viaTicket })`. Tiket dibatalkan / dihapus → pesannya kembali
 * jadi pesan lepas dengan status terakhirnya.
 */
import { and, desc, eq, inArray, isNull, like, lt, or, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/mysql-core'
import type { Db } from '../db/client'
import {
  contacts,
  conversations,
  messages,
  ticketEvents,
  ticketMessages,
  tickets,
  ACTIVE_TICKET_STATUSES,
  TICKET_PRIORITIES,
  users,
} from '../db/schema'
import { notDeleted } from '../db/soft-delete'
import type { DbOrTx } from './ingest'
import { recomputeConversationCounts, ResolveError, setMessagesStatusTx, type MessageStatus } from './resolve'
import { parseTicketNumber, ticketNumber } from './ticket-number'
import type {
  TicketDetail,
  TicketEvent,
  TicketListResponse,
  TicketPriority,
  TicketSummary,
} from '../../shared/types/api'

export { ResolveError as TicketError }

type Actor = { id: number; role: 'admin' | 'staff' }
export type TicketStatus = MessageStatus | 'cancelled'
const ACTIVE_SQL = sql`${tickets.status} IN (${sql.join(ACTIVE_TICKET_STATUSES.map((s) => sql`${s}`), sql`, `)})`

export { ticketNumber, parseTicketNumber }

const PAGE_SIZE = 30
const assignee = alias(users, 'assignee')
const creator = alias(users, 'creator')
const resolver = alias(users, 'ticket_resolver')

// --- validasi pesan --------------------------------------------------------------------------------

/**
 * Pastikan pesan-pesan masuk, tidak ditarik / di Sampah, ada di percakapan ini, dan belum ada di tiket lain.
 * Pesan dari tiket yang dibatalkan boleh dipindah: link lamanya dilepas (tercatat di tiket lama).
 */
async function checkMessages(tx: DbOrTx, conversationId: number, messageIds: number[], user: Actor, ownTicketId?: number) {
  const ids = [...new Set(messageIds)]
  if (!ids.length) throw new ResolveError(400, 'Pilih minimal satu pesan')
  const rows = await tx
    .select({ id: messages.id, ticketId: ticketMessages.ticketId, ticketStatus: tickets.status })
    .from(messages)
    .leftJoin(ticketMessages, eq(ticketMessages.messageId, messages.id))
    .leftJoin(tickets, eq(tickets.id, ticketMessages.ticketId))
    .where(
      and(
        inArray(messages.id, ids),
        eq(messages.conversationId, conversationId),
        eq(messages.direction, 'in'),
        eq(messages.isRevoked, false),
        notDeleted(messages),
      ),
    )
    .for('update')
  if (rows.length !== ids.length) {
    throw new ResolveError(400, 'Hanya pesan masuk (yang tidak dihapus) dari percakapan ini yang bisa masuk tiket')
  }
  const other = rows.filter((r) => r.ticketId && r.ticketId !== ownTicketId)
  const taken = [...new Set(other.filter((r) => r.ticketStatus !== 'cancelled').map((r) => r.ticketId!))]
  if (taken.length) {
    throw new ResolveError(409, `Sebagian pesan sudah ada di tiket ${taken.map((id) => `#${ticketNumber(id)}`).join(', ')}`)
  }
  const moved = new Map<number, number[]>()
  for (const r of other) moved.set(r.ticketId!, [...(moved.get(r.ticketId!) ?? []), r.id])
  for (const [ticketId, mids] of moved) {
    await tx.delete(ticketMessages).where(inArray(ticketMessages.messageId, mids))
    await tx.insert(ticketEvents).values({ ticketId, userId: user.id, type: 'messages_removed', data: { messageIds: mids, moved: true } })
  }
  return rows.filter((r) => r.ticketId !== ownTicketId).map((r) => r.id)
}

async function lockTicket(tx: DbOrTx, ticketId: number) {
  const [t] = await tx
    .select({ t: tickets })
    .from(tickets)
    .innerJoin(conversations, eq(conversations.id, tickets.conversationId))
    .where(and(eq(tickets.id, ticketId), notDeleted(conversations)))
    .for('update')
    .limit(1)
  if (!t) throw new ResolveError(404, 'Tiket tidak ditemukan')
  return t.t
}

async function ticketMessageIds(tx: DbOrTx, ticketId: number) {
  const rows = await tx.select({ id: ticketMessages.messageId }).from(ticketMessages).where(eq(ticketMessages.ticketId, ticketId))
  return rows.map((r) => r.id)
}

/** Status tiket diterapkan ke pesan-pesannya. Tiket dibatalkan: pesan tetap dengan status terakhirnya. */
async function applyStatusToMessages(tx: DbOrTx, conversationId: number, ids: number[], status: TicketStatus, user: Actor) {
  if (!ids.length || status === 'cancelled') return { messageIds: [] as number[], skipped: 0 }
  const res = await setMessagesStatusTx(tx, { conversationId, messageIds: ids, status, user, viaTicket: true })
  return { messageIds: res.messageIds, skipped: res.skipped }
}

async function assertAssignee(tx: DbOrTx, userId: number | null | undefined) {
  if (userId == null) return
  const [u] = await tx.select({ id: users.id, active: users.isActive }).from(users).where(eq(users.id, userId)).limit(1)
  if (!u?.active) throw new ResolveError(400, 'Penanggung jawab tidak ditemukan atau nonaktif')
}

export interface TicketMutation {
  ticketId: number
  conversationId: number
  /** Pesan yang status/tiketnya berubah — ChatView memuat ulang pesan ini. */
  messageIds: number[]
  skipped: number
}

// --- buat ------------------------------------------------------------------------------------------

export async function createTicket(
  db: Db,
  input: {
    conversationId: number
    messageIds: number[]
    title: string
    description?: string | null
    priority?: TicketPriority
    assigneeUserId?: number | null
    status?: MessageStatus
    user: Actor
  },
): Promise<TicketMutation> {
  return db.transaction(async (tx) => {
    const [c] = await tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.id, input.conversationId), notDeleted(conversations)))
      .for('update')
      .limit(1)
    if (!c) throw new ResolveError(404, 'Percakapan tidak ditemukan')
    const ids = await checkMessages(tx, c.id, input.messageIds, input.user)
    const assigneeUserId = input.assigneeUserId === undefined ? input.user.id : input.assigneeUserId
    await assertAssignee(tx, assigneeUserId)
    const status = input.status ?? 'in_progress'
    const now = new Date()

    const [{ id }] = (await tx
      .insert(tickets)
      .values({
        conversationId: c.id,
        title: input.title.trim().slice(0, 191),
        description: input.description?.trim() || null,
        status,
        priority: input.priority ?? 'normal',
        assigneeUserId,
        createdByUserId: input.user.id,
        resolvedAt: status === 'resolved' ? now : null,
        resolvedByUserId: status === 'resolved' ? input.user.id : null,
      })
      .$returningId()) as [{ id: number }]
    await tx.insert(ticketMessages).values(ids.map((messageId) => ({ ticketId: id, messageId })))
    await tx.insert(ticketEvents).values({
      ticketId: id,
      userId: input.user.id,
      type: 'created',
      data: { messageIds: ids, status, priority: input.priority ?? 'normal', assigneeUserId },
    })
    const applied = await applyStatusToMessages(tx, c.id, ids, status, input.user)
    await recomputeConversationCounts(tx, c.id)
    return { ticketId: id, conversationId: c.id, messageIds: ids, skipped: applied.skipped }
  })
}

// --- ubah ------------------------------------------------------------------------------------------

export async function updateTicket(
  db: Db,
  input: {
    ticketId: number
    user: Actor
    patch: {
      title?: string
      description?: string | null
      priority?: TicketPriority
      assigneeUserId?: number | null
      status?: TicketStatus
    }
  },
): Promise<TicketMutation> {
  return db.transaction(async (tx) => {
    const t = await lockTicket(tx, input.ticketId)
    const { patch, user } = input
    const set: Partial<typeof tickets.$inferInsert> = {}
    const events: (typeof ticketEvents.$inferInsert)[] = []
    const ev = (type: (typeof ticketEvents.$inferInsert)['type'], from: unknown, to: unknown) =>
      events.push({ ticketId: t.id, userId: user.id, type, data: { from, to } })

    if (patch.title !== undefined && patch.title.trim() !== t.title) {
      set.title = patch.title.trim().slice(0, 191)
      ev('title', t.title, set.title)
    }
    if (patch.description !== undefined && (patch.description?.trim() || null) !== t.description) {
      set.description = patch.description?.trim() || null
      ev('description', null, null)
    }
    if (patch.priority && patch.priority !== t.priority) {
      set.priority = patch.priority
      ev('priority', t.priority, patch.priority)
    }
    if (patch.assigneeUserId !== undefined && patch.assigneeUserId !== t.assigneeUserId) {
      await assertAssignee(tx, patch.assigneeUserId)
      set.assigneeUserId = patch.assigneeUserId
      ev('assignee', t.assigneeUserId, patch.assigneeUserId)
    }

    let messageIds: number[] = []
    let skipped = 0
    if (patch.status && patch.status !== t.status) {
      // Membuka lagi tiket selesai: aturan sama dengan membuka lagi pesan (penyelesai atau admin).
      if (t.status === 'resolved' && t.resolvedByUserId && t.resolvedByUserId !== user.id && user.role !== 'admin') {
        throw new ResolveError(403, 'Hanya yang menyelesaikan tiket atau admin yang bisa membukanya lagi')
      }
      set.status = patch.status
      set.resolvedAt = patch.status === 'resolved' ? new Date() : null
      set.resolvedByUserId = patch.status === 'resolved' ? user.id : null
      ev('status', t.status, patch.status)
    }

    if (Object.keys(set).length) await tx.update(tickets).set(set).where(eq(tickets.id, t.id))
    if (events.length) await tx.insert(ticketEvents).values(events)
    // Status pesan diubah SETELAH baris tiket, supaya auto-resolve tiket tidak mencatat event ganda.
    if (set.status) {
      const ids = await ticketMessageIds(tx, t.id)
      ;({ messageIds, skipped } = await applyStatusToMessages(tx, t.conversationId, ids, set.status, user))
      // Dibatalkan / dibuka dari batal: pesan berpindah antara "lepas" dan "terkunci" — ChatView perlu memuat ulang.
      if (set.status === 'cancelled' || t.status === 'cancelled') messageIds = [...new Set([...messageIds, ...ids])]
      await recomputeConversationCounts(tx, t.conversationId)
    }
    return { ticketId: t.id, conversationId: t.conversationId, messageIds, skipped }
  })
}

export async function addTicketMessages(
  db: Db,
  input: { ticketId: number; messageIds: number[]; user: Actor },
): Promise<TicketMutation> {
  return db.transaction(async (tx) => {
    const t = await lockTicket(tx, input.ticketId)
    const ids = await checkMessages(tx, t.conversationId, input.messageIds, input.user, t.id)
    if (!ids.length) return { ticketId: t.id, conversationId: t.conversationId, messageIds: [], skipped: 0 }
    await tx.insert(ticketMessages).values(ids.map((messageId) => ({ ticketId: t.id, messageId })))
    await tx.insert(ticketEvents).values({ ticketId: t.id, userId: input.user.id, type: 'messages_added', data: { messageIds: ids } })
    const applied = await applyStatusToMessages(tx, t.conversationId, ids, t.status, input.user)
    await recomputeConversationCounts(tx, t.conversationId)
    return { ticketId: t.id, conversationId: t.conversationId, messageIds: ids, skipped: applied.skipped }
  })
}

/** Keluarkan pesan dari tiket. Status pesannya tidak diubah. */
export async function removeTicketMessages(
  db: Db,
  input: { ticketId: number; messageIds: number[]; user: Actor },
): Promise<TicketMutation> {
  return db.transaction(async (tx) => {
    const t = await lockTicket(tx, input.ticketId)
    const current = await ticketMessageIds(tx, t.id)
    const ids = [...new Set(input.messageIds)].filter((id) => current.includes(id))
    if (ids.length && ids.length === current.length) {
      throw new ResolveError(400, 'Tiket harus punya minimal satu pesan. Hapus tiketnya kalau tidak dipakai lagi.')
    }
    if (ids.length) {
      await tx.delete(ticketMessages).where(and(eq(ticketMessages.ticketId, t.id), inArray(ticketMessages.messageId, ids)))
      await tx.insert(ticketEvents).values({ ticketId: t.id, userId: input.user.id, type: 'messages_removed', data: { messageIds: ids } })
      await recomputeConversationCounts(tx, t.conversationId)
    }
    return { ticketId: t.id, conversationId: t.conversationId, messageIds: ids, skipped: 0 }
  })
}

/** Hapus tiket (admin). Pesan-pesannya tetap ada dengan status terakhirnya. */
export async function deleteTicket(db: Db, ticketId: number): Promise<TicketMutation | null> {
  return db.transaction(async (tx) => {
    const [t] = await tx.select().from(tickets).where(eq(tickets.id, ticketId)).for('update').limit(1)
    if (!t) return null
    const ids = await ticketMessageIds(tx, t.id)
    await tx.delete(tickets).where(eq(tickets.id, t.id))
    await recomputeConversationCounts(tx, t.conversationId)
    return { ticketId: t.id, conversationId: t.conversationId, messageIds: ids, skipped: 0 }
  })
}

// --- baca ------------------------------------------------------------------------------------------

const summaryColumns = {
  id: tickets.id,
  conversationId: tickets.conversationId,
  title: tickets.title,
  status: tickets.status,
  priority: tickets.priority,
  createdAt: tickets.createdAt,
  updatedAt: tickets.updatedAt,
  resolvedAt: tickets.resolvedAt,
  assigneeId: assignee.id,
  assigneeName: assignee.name,
  creatorId: creator.id,
  creatorName: creator.name,
  resolverId: resolver.id,
  resolverName: resolver.name,
  convType: conversations.type,
  convTitle: conversations.title,
  convChatId: conversations.chatId,
  contactDisplayName: contacts.displayName,
  contactPushName: contacts.pushName,
  contactPhone: contacts.phone,
  messageCount: sql<number>`(SELECT COUNT(*) FROM ${ticketMessages} INNER JOIN ${messages} ON ${messages.id} = ${ticketMessages.messageId}
    WHERE ${ticketMessages.ticketId} = ${tickets.id} AND ${messages.deletedAt} IS NULL)`,
}

type Row = { [K in keyof typeof summaryColumns]: unknown }
const person = (id: unknown, name: unknown) => (id && name ? { id: id as number, name: name as string } : null)

function toSummary(r: Row): TicketSummary {
  const isGroup = r.convType === 'group'
  const conversationTitle = isGroup
    ? ((r.convTitle as string | null) ?? (r.convChatId as string))
    : ((r.contactDisplayName ?? r.contactPushName ?? r.contactPhone ?? r.convTitle ?? r.convChatId) as string)
  return {
    id: r.id as number,
    number: ticketNumber(r.id as number),
    conversationId: r.conversationId as number,
    conversationTitle,
    conversationType: isGroup ? 'group' : 'individual',
    title: r.title as string,
    status: r.status as TicketStatus,
    priority: r.priority as TicketPriority,
    assignee: person(r.assigneeId, r.assigneeName),
    createdBy: person(r.creatorId, r.creatorName),
    resolvedBy: person(r.resolverId, r.resolverName),
    messageCount: Number(r.messageCount ?? 0),
    createdAt: (r.createdAt as Date).toISOString(),
    updatedAt: (r.updatedAt as Date).toISOString(),
    resolvedAt: (r.resolvedAt as Date | null)?.toISOString() ?? null,
  }
}

/** Tiket dari percakapan di Sampah ikut tersembunyi. */
function baseQuery(db: Db) {
  return db
    .select(summaryColumns)
    .from(tickets)
    .innerJoin(conversations, and(eq(conversations.id, tickets.conversationId), isNull(conversations.deletedAt)))
    .leftJoin(contacts, eq(contacts.id, conversations.contactId))
    .leftJoin(assignee, eq(assignee.id, tickets.assigneeUserId))
    .leftJoin(creator, eq(creator.id, tickets.createdByUserId))
    .leftJoin(resolver, eq(resolver.id, tickets.resolvedByUserId))
}

const PRIORITY_RANK = sql`FIELD(${tickets.priority}, ${sql.join(
  [...TICKET_PRIORITIES].reverse().map((p) => sql`${p}`),
  sql`, `,
)})`

export async function listTickets(
  db: Db,
  opts: {
    status?: 'active' | TicketStatus | 'all'
    priority?: TicketPriority
    assigneeUserId?: number | 'none'
    conversationId?: number
    q?: string
    cursor?: number
    limit?: number
  } = {},
): Promise<TicketListResponse> {
  const where: SQL[] = []
  const status = opts.status ?? 'active'
  if (status === 'active') where.push(ACTIVE_SQL)
  else if (status !== 'all') where.push(eq(tickets.status, status))
  if (opts.priority) where.push(eq(tickets.priority, opts.priority))
  if (opts.assigneeUserId === 'none') where.push(sql`${tickets.assigneeUserId} IS NULL`)
  else if (opts.assigneeUserId) where.push(eq(tickets.assigneeUserId, opts.assigneeUserId))
  if (opts.conversationId) where.push(eq(tickets.conversationId, opts.conversationId))
  if (opts.q?.trim()) {
    const q = opts.q.trim()
    const num = parseTicketNumber(q)
    const pat = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    const conds: SQL[] = [like(tickets.title, pat), like(contacts.displayName, pat), like(contacts.pushName, pat), like(conversations.title, pat)]
    if (num) conds.push(eq(tickets.id, num))
    where.push(or(...conds)!)
  }
  if (opts.cursor) where.push(lt(tickets.id, opts.cursor))
  const limit = opts.limit ?? PAGE_SIZE
  const rows = await baseQuery(db)
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(tickets.id))
    .limit(limit + 1)
  const items = rows.slice(0, limit).map(toSummary)
  return { items, nextCursor: rows.length > limit ? String(items.at(-1)!.id) : null }
}

/** Daftar tiket aktif: urut prioritas lalu umur. Dipakai panel tiket di chat. */
export async function listConversationTickets(db: Db, conversationId: number): Promise<TicketSummary[]> {
  const rows = await baseQuery(db)
    .where(eq(tickets.conversationId, conversationId))
    .orderBy(sql`NOT (${ACTIVE_SQL})`, desc(PRIORITY_RANK), desc(tickets.id))
  return rows.map(toSummary)
}

export async function getTicket(db: Db, ticketId: number): Promise<TicketDetail | null> {
  const [row] = await baseQuery(db).where(eq(tickets.id, ticketId)).limit(1)
  if (!row) return null
  const [t] = await db.select({ description: tickets.description }).from(tickets).where(eq(tickets.id, ticketId))
  const msgRows = await db
    .select({
      id: messages.id,
      body: messages.body,
      type: messages.type,
      senderName: messages.senderName,
      senderWaId: messages.senderWaId,
      at: messages.waTimestamp,
      resolvedAt: messages.resolvedAt,
      workStatus: messages.workStatus,
      isRevoked: messages.isRevoked,
    })
    .from(ticketMessages)
    .innerJoin(messages, eq(messages.id, ticketMessages.messageId))
    .where(and(eq(ticketMessages.ticketId, ticketId), notDeleted(messages)))
    .orderBy(messages.waTimestamp, messages.id)
  const eventRows = await db
    .select({ e: ticketEvents, userName: users.name })
    .from(ticketEvents)
    .leftJoin(users, eq(users.id, ticketEvents.userId))
    .where(eq(ticketEvents.ticketId, ticketId))
    .orderBy(desc(ticketEvents.createdAt), desc(ticketEvents.id))
  // Nama user untuk event penanggung jawab.
  const userIds = new Set<number>()
  for (const { e } of eventRows) {
    if (e.type === 'assignee') {
      const d = e.data as { from?: number | null; to?: number | null }
      if (d.from) userIds.add(d.from)
      if (d.to) userIds.add(d.to)
    }
  }
  const names = new Map<number, string>()
  if (userIds.size) {
    for (const u of await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, [...userIds]))) {
      names.set(u.id, u.name)
    }
  }
  const events: TicketEvent[] = eventRows.map(({ e, userName }) => {
    const data = { ...(e.data ?? {}) } as Record<string, unknown>
    if (e.type === 'assignee') {
      data.fromName = data.from ? (names.get(data.from as number) ?? null) : null
      data.toName = data.to ? (names.get(data.to as number) ?? null) : null
    }
    return {
      id: e.id,
      type: e.type,
      user: person(e.userId, userName),
      data,
      at: e.createdAt.toISOString(),
    }
  })
  return {
    ...toSummary(row),
    description: t?.description ?? null,
    messages: msgRows.map((m) => ({
      id: m.id,
      body: m.body,
      type: m.type,
      senderName: m.senderName ?? m.senderWaId,
      at: m.at.toISOString(),
      status: m.isRevoked ? null : m.resolvedAt ? 'resolved' : (m.workStatus ?? 'open'),
      isRevoked: m.isRevoked,
    })),
    events,
  }
}
