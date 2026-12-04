import { and, desc, eq, inArray, lt, or, sql, type SQL } from 'drizzle-orm'
import type {
  ChatMessage,
  ConversationDetail,
  ConversationFilter,
  ConversationListResponse,
  ConversationSummary,
  MessageListResponse,
} from '../../shared/types/api'
import type { Db } from '../db/client'
import { alias } from 'drizzle-orm/mysql-core'
import { ACTIVE_TICKET_STATUSES, attachments, contacts, conversations, messages, ticketMessages, tickets, users } from '../db/schema'
import { notDeleted } from '../db/soft-delete'
import { ticketNumber } from './ticket-number'

const resolver = alias(users, 'resolver')
const worker = alias(users, 'worker')

const PAGE_SIZE = 30
const MESSAGE_PAGE_SIZE = 50

const summaryColumns = {
  id: conversations.id,
  chatId: conversations.chatId,
  type: conversations.type,
  title: conversations.title,
  status: conversations.status,
  unreadCount: conversations.unreadCount,
  lastMessageAt: conversations.lastMessageAt,
  lastMessagePreview: conversations.lastMessagePreview,
  lastMessageDirection: conversations.lastMessageDirection,
  openCount: conversations.openCount,
  progressCount: conversations.progressCount,
  testingCount: conversations.testingCount,
  ticketCount: sql<number>`(SELECT COUNT(*) FROM ${tickets} WHERE ${tickets.conversationId} = ${conversations.id} AND ${tickets.status} IN (${sql.join(
    ACTIVE_TICKET_STATUSES.map((s) => sql`${s}`),
    sql`, `,
  )}))`,
  lastResolvedAt: conversations.lastResolvedAt,
  forwardMode: conversations.forwardMode,
  isInternal: conversations.isInternal,
  lastResolvedById: resolver.id,
  lastResolvedByName: resolver.name,
  contactId: contacts.id,
  contactWaId: contacts.waId,
  contactPhone: contacts.phone,
  contactPushName: contacts.pushName,
  contactDisplayName: contacts.displayName,
}

type SummaryRow = {
  [K in keyof typeof summaryColumns]: (typeof summaryColumns)[K] extends { _: { data: infer D } }
    ? D | null
    : (typeof summaryColumns)[K] extends { _: { type: infer T } }
      ? T | null
      : unknown
}

function toSummary(row: SummaryRow): ConversationSummary {
  const isGroup = row.type === 'group'
  const title = isGroup
    ? (row.title ?? row.chatId!)
    : (row.contactDisplayName ?? row.contactPushName ?? row.contactPhone ?? row.title ?? row.chatId!)
  return {
    id: row.id!,
    chatId: row.chatId!,
    type: row.type!,
    title,
    phone: isGroup ? null : (row.contactPhone ?? null),
    status: row.status!,
    unreadCount: row.unreadCount ?? 0,
    lastMessageAt: row.lastMessageAt?.toISOString() ?? null,
    lastMessagePreview: row.lastMessagePreview ?? null,
    lastMessageDirection: row.lastMessageDirection ?? null,
    openCount: row.openCount ?? 0,
    progressCount: row.progressCount ?? 0,
    testingCount: row.testingCount ?? 0,
    ticketCount: Number(row.ticketCount ?? 0),
    lastResolvedAt: row.lastResolvedAt?.toISOString() ?? null,
    lastResolvedBy:
      row.lastResolvedById && row.lastResolvedByName ? { id: row.lastResolvedById, name: row.lastResolvedByName } : null,
    forwardMode: row.forwardMode ?? 'default',
    isInternal: !!row.isInternal,
  }
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`)

/** Ubah input bebas menjadi query FULLTEXT boolean yang aman: `+kata*` untuk tiap kata ≥ 3 huruf. */
export function toFulltextQuery(q: string): string | null {
  const terms = q
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}_]/gu, ''))
    .filter((w) => w.length >= 3)
    .slice(0, 8)
  return terms.length ? terms.map((w) => `+${w}*`).join(' ') : null
}

export function encodeCursor(at: Date, id: number): string {
  return Buffer.from(`${at.toISOString()}|${id}`).toString('base64url')
}

export function decodeCursor(cursor: string): { at: Date; id: number } | null {
  const [iso, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|')
  const at = new Date(iso ?? '')
  const n = Number(id)
  return Number.isNaN(at.getTime()) || !Number.isInteger(n) ? null : { at, id: n }
}

export async function listConversations(
  db: Db,
  params: { filter?: ConversationFilter; q?: string; cursor?: string },
): Promise<ConversationListResponse> {
  // Grup internal (tujuan pengingat) hanya tampil di filter Internal.
  const where: SQL[] = [notDeleted(conversations), eq(conversations.isInternal, params.filter === 'internal')]
  switch (params.filter) {
    case 'waiting':
      where.push(eq(conversations.status, 'open'), eq(conversations.lastMessageDirection, 'in'))
      break
    case 'unresolved':
      where.push(eq(conversations.status, 'open'))
      break
    case 'resolved':
      where.push(eq(conversations.status, 'resolved'))
      break
    case 'group':
      where.push(eq(conversations.type, 'group'))
      break
  }

  const q = params.q?.trim()
  if (q) {
    const like = `%${escapeLike(q)}%`
    const ors: SQL[] = [
      sql`${conversations.title} LIKE ${like}`,
      sql`${conversations.chatId} LIKE ${like}`,
      sql`${contacts.displayName} LIKE ${like}`,
      sql`${contacts.pushName} LIKE ${like}`,
      sql`${contacts.phone} LIKE ${like}`,
    ]
    const ft = toFulltextQuery(q)
    if (ft) {
      ors.push(
        sql`EXISTS (SELECT 1 FROM ${messages} WHERE ${messages.conversationId} = ${conversations.id} AND ${messages.deletedAt} IS NULL AND MATCH(${messages.body}) AGAINST (${ft} IN BOOLEAN MODE))`,
      )
    }
    where.push(or(...ors)!)
  }

  const cursor = params.cursor ? decodeCursor(params.cursor) : null
  if (cursor) {
    where.push(
      or(
        lt(conversations.lastMessageAt, cursor.at),
        and(eq(conversations.lastMessageAt, cursor.at), lt(conversations.id, cursor.id)),
      )!,
    )
  }

  const rows = await db
    .select(summaryColumns)
    .from(conversations)
    .leftJoin(contacts, eq(contacts.id, conversations.contactId))
    .leftJoin(resolver, eq(resolver.id, conversations.lastResolvedByUserId))
    .where(and(...where))
    .orderBy(desc(conversations.lastMessageAt), desc(conversations.id))
    .limit(PAGE_SIZE + 1)

  const page = rows.slice(0, PAGE_SIZE)
  const last = page.at(-1)
  return {
    items: page.map(toSummary),
    nextCursor:
      rows.length > PAGE_SIZE && last?.lastMessageAt ? encodeCursor(last.lastMessageAt, last.id) : null,
  }
}

/** Percakapan di Sampah dianggap tidak ada (null). */
export async function getConversation(db: Db, id: number): Promise<ConversationDetail | null> {
  const [row] = await db
    .select({
      ...summaryColumns,
      trashedMessageCount: sql<number>`(SELECT COUNT(*) FROM ${messages} WHERE ${messages.conversationId} = ${conversations.id} AND ${messages.deletedAt} IS NOT NULL)`,
    })
    .from(conversations)
    .leftJoin(contacts, eq(contacts.id, conversations.contactId))
    .leftJoin(resolver, eq(resolver.id, conversations.lastResolvedByUserId))
    .where(and(eq(conversations.id, id), notDeleted(conversations)))
    .limit(1)
  if (!row) return null
  return {
    ...toSummary(row),
    trashedMessageCount: Number(row.trashedMessageCount ?? 0),
    contact: row.contactId
      ? {
          id: row.contactId,
          waId: row.contactWaId!,
          phone: row.contactPhone,
          pushName: row.contactPushName,
          displayName: row.contactDisplayName,
        }
      : null,
  }
}

export async function listMessages(
  db: Db,
  conversationId: number,
  params: { before?: number; ids?: number[] } = {},
): Promise<MessageListResponse> {
  const where: SQL[] = [eq(messages.conversationId, conversationId), notDeleted(messages)]
  if (params.ids) {
    if (!params.ids.length) return { items: [], hasMore: false }
    where.push(inArray(messages.id, params.ids))
  } else if (params.before) {
    const [ref] = await db
      .select({ at: messages.waTimestamp })
      .from(messages)
      .where(and(eq(messages.id, params.before), eq(messages.conversationId, conversationId)))
      .limit(1)
    if (ref) {
      where.push(
        or(
          lt(messages.waTimestamp, ref.at),
          and(eq(messages.waTimestamp, ref.at), lt(messages.id, params.before)),
        )!,
      )
    }
  }

  const rows = await db
    .select({
      m: messages,
      userName: users.name,
      resolverName: resolver.name,
      workerName: worker.name,
      ticketId: tickets.id,
      ticketStatus: tickets.status,
    })
    .from(messages)
    .leftJoin(users, eq(users.id, messages.userId))
    .leftJoin(resolver, eq(resolver.id, messages.resolvedByUserId))
    .leftJoin(worker, eq(worker.id, messages.workStatusByUserId))
    .leftJoin(ticketMessages, eq(ticketMessages.messageId, messages.id))
    .leftJoin(tickets, eq(tickets.id, ticketMessages.ticketId))
    .where(and(...where))
    .orderBy(desc(messages.waTimestamp), desc(messages.id))
    .limit(MESSAGE_PAGE_SIZE + 1)

  const page = rows.slice(0, MESSAGE_PAGE_SIZE).reverse()
  const ids = page.map((r) => r.m.id)
  const quotedIds = [...new Set(page.map((r) => r.m.quotedWaMessageId).filter((v): v is string => !!v))]

  const [atts, quoted] = await Promise.all([
    ids.length ? db.select().from(attachments).where(inArray(attachments.messageId, ids)) : [],
    quotedIds.length
      ? db
          .select({
            waMessageId: messages.waMessageId,
            body: messages.body,
            type: messages.type,
            direction: messages.direction,
            senderName: messages.senderName,
            isRevoked: messages.isRevoked,
          })
          .from(messages)
          .where(and(eq(messages.conversationId, conversationId), inArray(messages.waMessageId, quotedIds)))
      : [],
  ])
  const quotedById = new Map(quoted.map((q) => [q.waMessageId!, q]))

  const items: ChatMessage[] = page.map(({ m, userName, resolverName, workerName, ticketId, ticketStatus }) => {
    const q = m.quotedWaMessageId ? quotedById.get(m.quotedWaMessageId) : undefined
    return {
      id: m.id,
      waMessageId: m.waMessageId,
      direction: m.direction,
      source: m.source,
      user: m.userId && userName ? { id: m.userId, name: userName } : null,
      senderWaId: m.senderWaId,
      senderName: m.senderName,
      type: m.type,
      body: m.isRevoked ? null : m.body,
      quoted: q
        ? {
            waMessageId: q.waMessageId!,
            body: q.isRevoked ? null : q.body,
            type: q.type,
            direction: q.direction,
            senderName: q.senderName,
          }
        : null,
      ackStatus: m.ackStatus,
      isRevoked: m.isRevoked,
      editedAt: m.editedAt?.toISOString() ?? null,
      reactions: m.reactions ?? null,
      at: m.waTimestamp.toISOString(),
      attachments: atts
        .filter((a) => a.messageId === m.id)
        .map((a) => ({
          id: a.id,
          mimetype: a.mimetype,
          filename: a.filename,
          sizeBytes: a.sizeBytes,
          status: a.status,
        })),
      resolvedAt: m.resolvedAt?.toISOString() ?? null,
      resolvedBy: m.resolvedByUserId && resolverName ? { id: m.resolvedByUserId, name: resolverName } : null,
      resolution: m.resolution,
      imported: m.imported,
      workStatus: m.resolvedAt ? null : (m.workStatus ?? null),
      workStatusAt: m.resolvedAt ? null : (m.workStatusAt?.toISOString() ?? null),
      workStatusBy:
        !m.resolvedAt && m.workStatusByUserId && workerName ? { id: m.workStatusByUserId, name: workerName } : null,
      ticket: ticketId && ticketStatus ? { id: ticketId, number: ticketNumber(ticketId), status: ticketStatus } : null,
    }
  })

  return { items, hasMore: params.ids ? false : rows.length > MESSAGE_PAGE_SIZE }
}

export async function markConversationRead(db: Db, id: number): Promise<boolean> {
  const [res] = await db
    .update(conversations)
    // Dibuka staff: episode pengingat berakhir.
    .set({ unreadCount: 0, unreadSince: null, forwardedAt: null })
    .where(and(eq(conversations.id, id), notDeleted(conversations)))
  return res.affectedRows > 0
}
