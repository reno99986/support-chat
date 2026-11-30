/**
 * Sampah (milestone 12 §A): soft delete percakapan & pesan.
 *
 * - Staff boleh membuang pesan; admin boleh membuang percakapan.
 * - Memulihkan: orang yang menghapus atau admin.
 * - Hapus permanen & kosongkan Sampah: admin (dicek di route).
 * - Tidak ada hapus otomatis. Percakapan di Sampah dipulihkan otomatis oleh ingest saat ada pesan baru.
 *
 * Setiap perubahan pesan menghitung ulang angka, unread, dan ringkasan pesan terakhir percakapan
 * di transaksi yang sama.
 */
import { unlink } from 'node:fs/promises'
import { and, desc, eq, gt, inArray, isNotNull, isNull, lt, or, sql, type SQL } from 'drizzle-orm'
import type { MySqlColumn } from 'drizzle-orm/mysql-core'
import type { Db } from '../db/client'
import { attachments, contacts, conversations, messages, ticketMessages, users } from '../db/schema'
import { notDeleted } from '../db/soft-delete'
import { resolveStoredPath } from '../lib/storage'
import type {
  TrashConversationItem,
  TrashCounts,
  TrashListResponse,
  TrashMessageItem,
} from '../../shared/types/api'
import { decodeCursor, encodeCursor } from './conversations'
import { deleteConversation } from './delete-conversation'
import { previewFor, type DbOrTx } from './ingest'
import { recomputeConversationCounts, ResolveError } from './resolve'
import { ticketNumber } from './ticket-number'

export { ResolveError as TrashError }

type Actor = { id: number; role: 'admin' | 'staff' }

const canRestore = (deletedBy: number | null, user: Actor) => user.role === 'admin' || (deletedBy != null && deletedBy === user.id)

/** Ringkasan pesan terakhir + unread + hitungan, dari pesan yang tidak di Sampah. */
export async function refreshConversation(tx: DbOrTx, conversationId: number) {
  const [last] = await tx
    .select({ type: messages.type, body: messages.body, direction: messages.direction, at: messages.waTimestamp, isRevoked: messages.isRevoked })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), notDeleted(messages)))
    .orderBy(desc(messages.waTimestamp), desc(messages.id))
    .limit(1)
  const [lastOut] = await tx
    .select({ at: messages.waTimestamp })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), notDeleted(messages), eq(messages.direction, 'out')))
    .orderBy(desc(messages.waTimestamp))
    .limit(1)
  const [unread] = await tx
    .select({ n: sql<number>`COUNT(*)` })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        notDeleted(messages),
        eq(messages.direction, 'in'),
        lastOut ? gt(messages.waTimestamp, lastOut.at) : undefined,
      ),
    )
  await tx
    .update(conversations)
    .set({
      // Tanpa pesan tersisa, last_message_at dibiarkan supaya urutan & cursor daftar tetap stabil.
      ...(last
        ? {
            lastMessageAt: last.at,
            lastMessagePreview: last.isRevoked ? '(pesan dihapus)' : previewFor(last.type, last.body),
            lastMessageDirection: last.direction,
          }
        : { lastMessagePreview: null, lastMessageDirection: null }),
      unreadCount: sql`LEAST(${conversations.unreadCount}, ${Number(unread?.n ?? 0)})`,
    })
    .where(eq(conversations.id, conversationId))
  await recomputeConversationCounts(tx, conversationId)
}

async function unlinkAll(storageDir: string, paths: string[]) {
  let files = 0
  for (const p of paths) {
    try {
      await unlink(resolveStoredPath(storageDir, p))
      files++
    } catch {
      // Sudah tidak ada / di luar storage: abaikan.
    }
  }
  return files
}

// --- percakapan ------------------------------------------------------------------------------------

export async function trashConversation(db: Db, input: { conversationId: number; user: Actor; now?: Date }): Promise<boolean> {
  const [res] = await db
    .update(conversations)
    .set({ deletedAt: input.now ?? new Date(), deletedByUserId: input.user.id })
    .where(and(eq(conversations.id, input.conversationId), notDeleted(conversations)))
  return res.affectedRows > 0
}

export async function restoreConversation(db: Db, input: { conversationId: number; user: Actor }): Promise<void> {
  await db.transaction(async (tx) => {
    const [c] = await tx
      .select({ id: conversations.id, deletedAt: conversations.deletedAt, deletedBy: conversations.deletedByUserId })
      .from(conversations)
      .where(eq(conversations.id, input.conversationId))
      .for('update')
      .limit(1)
    if (!c) throw new ResolveError(404, 'Percakapan tidak ditemukan')
    if (!c.deletedAt) throw new ResolveError(409, 'Percakapan tidak ada di Sampah')
    if (!canRestore(c.deletedBy, input.user)) throw new ResolveError(403, 'Hanya yang menghapus atau admin yang bisa memulihkan')
    await tx.update(conversations).set({ deletedAt: null, deletedByUserId: null }).where(eq(conversations.id, c.id))
    await refreshConversation(tx, c.id)
  })
}

/** Hapus permanen percakapan yang sudah di Sampah (admin). */
export async function purgeConversation(db: Db, input: { conversationId: number; storageDir: string }) {
  const [c] = await db
    .select({ deletedAt: conversations.deletedAt })
    .from(conversations)
    .where(eq(conversations.id, input.conversationId))
    .limit(1)
  if (!c) throw new ResolveError(404, 'Percakapan tidak ditemukan')
  if (!c.deletedAt) throw new ResolveError(409, 'Pindahkan ke Sampah dulu sebelum menghapus permanen')
  return deleteConversation(db, input)
}

// --- pesan -----------------------------------------------------------------------------------------

export interface TrashMessagesResult {
  conversationId: number
  messageIds: number[]
}

async function singleConversation(rows: { conversationId: number }[]) {
  const convIds = [...new Set(rows.map((r) => r.conversationId))]
  if (convIds.length > 1) throw new ResolveError(400, 'Semua pesan harus dari satu percakapan')
  return convIds[0]
}

export async function trashMessages(db: Db, input: { ids: number[]; user: Actor; now?: Date }): Promise<TrashMessagesResult> {
  const ids = [...new Set(input.ids)]
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: messages.id, conversationId: messages.conversationId })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(and(inArray(messages.id, ids), notDeleted(messages), notDeleted(conversations)))
      .for('update')
    const conversationId = await singleConversation(rows)
    if (!conversationId) throw new ResolveError(404, 'Pesan tidak ditemukan')
    const messageIds = rows.map((r) => r.id)
    await tx
      .update(messages)
      .set({ deletedAt: input.now ?? new Date(), deletedByUserId: input.user.id })
      .where(inArray(messages.id, messageIds))
    await refreshConversation(tx, conversationId)
    return { conversationId, messageIds }
  })
}

export async function restoreMessages(db: Db, input: { ids: number[]; user: Actor }): Promise<TrashMessagesResult> {
  const ids = [...new Set(input.ids)]
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        deletedBy: messages.deletedByUserId,
        convDeletedAt: conversations.deletedAt,
      })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(and(inArray(messages.id, ids), isNotNull(messages.deletedAt)))
      .for('update')
    const conversationId = await singleConversation(rows)
    if (!conversationId) throw new ResolveError(404, 'Pesan tidak ada di Sampah')
    if (rows[0]!.convDeletedAt) throw new ResolveError(409, 'Percakapannya ada di Sampah. Pulihkan percakapannya dulu.')
    if (rows.some((r) => !canRestore(r.deletedBy, input.user))) {
      throw new ResolveError(403, 'Hanya yang menghapus atau admin yang bisa memulihkan pesan ini')
    }
    const messageIds = rows.map((r) => r.id)
    await tx.update(messages).set({ deletedAt: null, deletedByUserId: null }).where(inArray(messages.id, messageIds))
    await refreshConversation(tx, conversationId)
    return { conversationId, messageIds }
  })
}

/** Hapus permanen pesan di Sampah + file lampirannya (admin). Link tiketnya ikut hilang (cascade). */
export async function purgeMessages(
  db: Db,
  input: { ids: number[]; storageDir: string },
): Promise<{ conversationIds: number[]; messageIds: number[]; files: number }> {
  const ids = [...new Set(input.ids)]
  const res = await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: messages.id, conversationId: messages.conversationId })
      .from(messages)
      .where(and(inArray(messages.id, ids), isNotNull(messages.deletedAt)))
      .for('update')
    if (!rows.length) return { conversationIds: [], messageIds: [], paths: [] as string[] }
    const messageIds = rows.map((r) => r.id)
    const paths = (
      await tx
        .select({ path: attachments.storagePath })
        .from(attachments)
        .where(and(inArray(attachments.messageId, messageIds), isNotNull(attachments.storagePath)))
    ).map((r) => r.path!)
    await tx.delete(messages).where(inArray(messages.id, messageIds))
    const conversationIds = [...new Set(rows.map((r) => r.conversationId))]
    for (const id of conversationIds) await refreshConversation(tx, id)
    return { conversationIds, messageIds, paths }
  })
  return { conversationIds: res.conversationIds, messageIds: res.messageIds, files: await unlinkAll(input.storageDir, res.paths) }
}

/** Kosongkan Sampah (admin): semua percakapan & pesan di Sampah dihapus permanen. */
export async function emptyTrash(db: Db, input: { storageDir: string }) {
  const convs = await db.select({ id: conversations.id }).from(conversations).where(isNotNull(conversations.deletedAt))
  let files = 0
  for (const c of convs) files += (await deleteConversation(db, { conversationId: c.id, storageDir: input.storageDir })).files
  const msgs = await db.select({ id: messages.id }).from(messages).where(isNotNull(messages.deletedAt))
  const purged = { conversationIds: [] as number[], messageIds: [] as number[] }
  for (let i = 0; i < msgs.length; i += 500) {
    const r = await purgeMessages(db, { ids: msgs.slice(i, i + 500).map((m) => m.id), storageDir: input.storageDir })
    files += r.files
    purged.conversationIds.push(...r.conversationIds)
    purged.messageIds.push(...r.messageIds)
  }
  return {
    conversationIds: convs.map((c) => c.id),
    touchedConversationIds: [...new Set(purged.conversationIds)],
    messages: purged.messageIds.length,
    files,
  }
}

// --- daftar ----------------------------------------------------------------------------------------

const PAGE_SIZE = 30

function convTitle(r: {
  type: 'individual' | 'group'
  title: string | null
  chatId: string
  displayName: string | null
  pushName: string | null
  phone: string | null
}) {
  return r.type === 'group' ? (r.title ?? r.chatId) : (r.displayName ?? r.pushName ?? r.phone ?? r.title ?? r.chatId)
}

const person = (id: number | null, name: string | null) => (id && name ? { id, name } : null)

function cursorWhere(cursor: string | undefined, at: MySqlColumn, id: MySqlColumn): SQL | undefined {
  const c = cursor ? decodeCursor(cursor) : null
  if (!c) return undefined
  return or(lt(at, c.at), and(eq(at, c.at), lt(id, c.id)))
}

export async function trashCounts(db: Db): Promise<TrashCounts> {
  const [c] = await db.select({ n: sql<number>`COUNT(*)` }).from(conversations).where(isNotNull(conversations.deletedAt))
  const [m] = await db
    .select({ n: sql<number>`COUNT(*)` })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(and(isNotNull(messages.deletedAt), isNull(conversations.deletedAt)))
  return { conversations: Number(c?.n ?? 0), messages: Number(m?.n ?? 0) }
}

export async function listTrash(
  db: Db,
  opts: { type: 'conversation' | 'message'; cursor?: string; conversationId?: number },
): Promise<TrashListResponse> {
  const counts = await trashCounts(db)
  if (opts.type === 'conversation') {
    const rows = await db
      .select({
        id: conversations.id,
        type: conversations.type,
        title: conversations.title,
        chatId: conversations.chatId,
        displayName: contacts.displayName,
        pushName: contacts.pushName,
        phone: contacts.phone,
        preview: conversations.lastMessagePreview,
        deletedAt: conversations.deletedAt,
        deletedById: users.id,
        deletedByName: users.name,
        messageCount: sql<number>`(SELECT COUNT(*) FROM ${messages} WHERE ${messages.conversationId} = ${conversations.id})`,
      })
      .from(conversations)
      .leftJoin(contacts, eq(contacts.id, conversations.contactId))
      .leftJoin(users, eq(users.id, conversations.deletedByUserId))
      .where(and(isNotNull(conversations.deletedAt), cursorWhere(opts.cursor, conversations.deletedAt, conversations.id)))
      .orderBy(desc(conversations.deletedAt), desc(conversations.id))
      .limit(PAGE_SIZE + 1)
    const page = rows.slice(0, PAGE_SIZE)
    const items: TrashConversationItem[] = page.map((r) => ({
      id: r.id,
      title: convTitle(r),
      type: r.type,
      messageCount: Number(r.messageCount ?? 0),
      lastMessagePreview: r.preview,
      deletedAt: r.deletedAt!.toISOString(),
      deletedBy: person(r.deletedById, r.deletedByName),
    }))
    const last = page.at(-1)
    return { type: 'conversation', items, counts, nextCursor: rows.length > PAGE_SIZE && last ? encodeCursor(last.deletedAt!, last.id) : null }
  }

  const rows = await db
    .select({
      id: messages.id,
      conversationId: messages.conversationId,
      direction: messages.direction,
      senderName: messages.senderName,
      senderWaId: messages.senderWaId,
      type: messages.type,
      body: messages.body,
      at: messages.waTimestamp,
      deletedAt: messages.deletedAt,
      deletedById: users.id,
      deletedByName: users.name,
      ticketId: ticketMessages.ticketId,
      convType: conversations.type,
      title: conversations.title,
      chatId: conversations.chatId,
      displayName: contacts.displayName,
      pushName: contacts.pushName,
      phone: contacts.phone,
    })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .leftJoin(contacts, eq(contacts.id, conversations.contactId))
    .leftJoin(users, eq(users.id, messages.deletedByUserId))
    .leftJoin(ticketMessages, eq(ticketMessages.messageId, messages.id))
    .where(
      and(
        isNotNull(messages.deletedAt),
        // Pesan di percakapan yang ada di Sampah ikut entri percakapannya.
        isNull(conversations.deletedAt),
        opts.conversationId ? eq(messages.conversationId, opts.conversationId) : undefined,
        cursorWhere(opts.cursor, messages.deletedAt, messages.id),
      ),
    )
    .orderBy(desc(messages.deletedAt), desc(messages.id))
    .limit(PAGE_SIZE + 1)
  const page = rows.slice(0, PAGE_SIZE)
  const items: TrashMessageItem[] = page.map((r) => ({
    id: r.id,
    conversationId: r.conversationId,
    conversationTitle: convTitle({ ...r, type: r.convType }),
    direction: r.direction,
    senderName: r.direction === 'out' ? null : (r.senderName ?? r.senderWaId),
    type: r.type,
    body: r.body,
    at: r.at.toISOString(),
    ticket: r.ticketId ? { id: r.ticketId, number: ticketNumber(r.ticketId) } : null,
    deletedAt: r.deletedAt!.toISOString(),
    deletedBy: person(r.deletedById, r.deletedByName),
  }))
  const last = page.at(-1)
  return { type: 'message', items, counts, nextCursor: rows.length > PAGE_SIZE && last ? encodeCursor(last.deletedAt!, last.id) : null }
}
