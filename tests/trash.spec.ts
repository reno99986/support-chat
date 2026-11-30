import { eq } from 'drizzle-orm'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../server/db/client'
import { attachments, conversations, messages, ticketMessages, users } from '../server/db/schema'
import { getConversation, listConversations, listMessages } from '../server/services/conversations'
import { ingestEvent, type WebhookEnvelope } from '../server/services/ingest'
import { createTicket, getTicket, listTickets } from '../server/services/tickets'
import {
  emptyTrash,
  listTrash,
  purgeConversation,
  purgeMessages,
  restoreConversation,
  restoreMessages,
  trashConversation,
  trashMessages,
} from '../server/services/trash'
import { hasTestDb, setupTestDb, truncateAll } from './helpers/db'

const CUSTOMER = '6281777@c.us'
const opts = { features: { groups: true } }
let t = 1_798_000_000
const incoming = (id: string, body = `laporan ${id}`, chatId = CUSTOMER): WebhookEnvelope => ({
  event: 'message.received',
  sessionId: 's',
  data: { id, chatId, from: chatId, body, type: 'text', timestamp: t++, fromMe: false, contact: { pushName: 'Pak Joko' } },
})
const echo = (id: string, chatId = CUSTOMER): WebhookEnvelope => ({
  event: 'message.sent',
  sessionId: 's',
  data: { id, chatId, to: chatId, body: `balasan ${id}`, type: 'text', timestamp: t++, fromMe: true },
})

describe.skipIf(!hasTestDb)('Sampah', () => {
  let db: Db
  let close: () => Promise<void>
  let storageDir: string
  let budi: { id: number; role: 'staff' }
  let sari: { id: number; role: 'staff' }
  let admin: { id: number; role: 'admin' }

  const conv = async () => (await db.select().from(conversations).where(eq(conversations.chatId, CUSTOMER)))[0]!
  const msg = async (waId: string) => (await db.select().from(messages).where(eq(messages.waMessageId, waId)))[0]!
  const ids = async (...waIds: string[]) => Promise.all(waIds.map(async (w) => (await msg(w)).id))
  const visible = async () => (await listMessages(db, (await conv()).id)).items.map((m) => m.waMessageId)

  beforeAll(async () => {
    ;({ db, close } = await setupTestDb())
    storageDir = await mkdtemp(join(tmpdir(), 'sc-trash-'))
  })
  afterAll(async () => {
    await close()
    await rm(storageDir, { recursive: true, force: true })
  })
  beforeEach(async () => {
    await truncateAll(db)
    const ins = async (name: string, role: 'admin' | 'staff') =>
      (await db.insert(users).values({ name, username: name.toLowerCase(), role, passwordHash: 'x' }).$returningId())[0]!.id
    budi = { id: await ins('Budi', 'staff'), role: 'staff' }
    sari = { id: await ins('Sari', 'staff'), role: 'staff' }
    admin = { id: await ins('Admin', 'admin'), role: 'admin' }
    for (const id of ['A1', 'A2', 'A3']) await ingestEvent(db, incoming(id), opts)
  })

  it('buang pesan: tersembunyi, angka + unread + preview dihitung ulang; pulihkan oleh penghapus/admin', async () => {
    expect(await conv()).toMatchObject({ openCount: 3, unreadCount: 3, lastMessagePreview: 'laporan A3' })
    const res = await trashMessages(db, { ids: await ids('A3'), user: budi })
    expect(res.messageIds).toEqual(await ids('A3'))
    expect(await visible()).toEqual(['A1', 'A2'])
    expect(await conv()).toMatchObject({ openCount: 2, unreadCount: 2, lastMessagePreview: 'laporan A2' })
    expect((await getConversation(db, (await conv()).id))!.trashedMessageCount).toBe(1)

    await expect(restoreMessages(db, { ids: await ids('A3'), user: sari })).rejects.toMatchObject({ statusCode: 403 })
    await restoreMessages(db, { ids: await ids('A3'), user: budi })
    expect(await visible()).toEqual(['A1', 'A2', 'A3'])
    expect(await conv()).toMatchObject({ openCount: 3, lastMessagePreview: 'laporan A3' })

    await trashMessages(db, { ids: await ids('A1'), user: budi })
    await restoreMessages(db, { ids: await ids('A1'), user: admin })
    expect(await visible()).toHaveLength(3)
  })

  it('buang pesan harus dari satu percakapan', async () => {
    await ingestEvent(db, incoming('B1', 'x', '6289999@c.us'), opts)
    await expect(trashMessages(db, { ids: await ids('A1', 'B1'), user: budi })).rejects.toMatchObject({ statusCode: 400 })
  })

  it('pesan baru ke percakapan di Sampah → dipulihkan; pesan yang dibuang per-pesan tetap tersembunyi', async () => {
    await trashMessages(db, { ids: await ids('A1'), user: budi })
    const c = await conv()
    await trashConversation(db, { conversationId: c.id, user: admin })
    expect(await getConversation(db, c.id)).toBeNull()
    expect((await listConversations(db, {})).items).toHaveLength(0)
    expect((await listTrash(db, { type: 'conversation' })).items.map((x) => x.id)).toEqual([c.id])
    // Pesan yang dibuang di percakapan yang ada di Sampah ikut entri percakapannya.
    expect((await listTrash(db, { type: 'message' })).items).toHaveLength(0)

    const res = await ingestEvent(db, incoming('A4'), opts)
    expect(res.events).toContainEqual({ type: 'conversation.restored', conversationId: c.id, auto: true })
    expect(await conv()).toMatchObject({ id: c.id, deletedAt: null, deletedByUserId: null })
    expect(await visible()).toEqual(['A2', 'A3', 'A4'])
    expect((await listTrash(db, { type: 'message' })).items.map((x) => x.id)).toEqual(await ids('A1'))
  })

  it('echo pesan dari HP juga memulihkan; ack/edit/reaksi/kiriman ulang untuk pesan di Sampah tidak memulihkan & tidak duplikat', async () => {
    await ingestEvent(db, echo('O1'), opts)
    await trashMessages(db, { ids: await ids('O1', 'A2'), user: budi })
    const c = await conv()
    await trashConversation(db, { conversationId: c.id, user: admin })

    await ingestEvent(db, { event: 'message.ack', sessionId: 's', data: { messageId: 'O1', status: 'read' } }, opts)
    await ingestEvent(db, { event: 'message.edited', sessionId: 's', data: { messageId: 'A2', body: 'diedit' } }, opts)
    await ingestEvent(db, { event: 'message.reaction', sessionId: 's', data: { messageId: 'A2', senderId: 'x', reaction: '👍' } }, opts)
    await ingestEvent(db, incoming('A2'), opts) // kiriman ulang / sinkron riwayat
    await ingestEvent(db, echo('O1'), opts)
    expect(await db.select().from(messages)).toHaveLength(4)
    expect(await msg('O1')).toMatchObject({ ackStatus: 'read' })
    expect((await msg('A2')).body).toBe('diedit')
    expect((await msg('A2')).deletedAt).not.toBeNull()
    expect((await conv()).deletedAt).not.toBeNull()

    await ingestEvent(db, echo('O2'), opts)
    expect((await conv()).deletedAt).toBeNull()
    expect(await visible()).toEqual(['A1', 'A3', 'O2'])
  })

  it('pencarian tidak menemukan pesan/percakapan di Sampah', async () => {
    await ingestEvent(db, incoming('P1', 'printer rusak total'), opts)
    expect((await listConversations(db, { q: 'printer' })).items).toHaveLength(1)
    await trashMessages(db, { ids: await ids('P1'), user: budi })
    expect((await listConversations(db, { q: 'printer' })).items).toHaveLength(0)
    expect((await listConversations(db, { q: 'Joko' })).items).toHaveLength(1)
    await trashConversation(db, { conversationId: (await conv()).id, user: admin })
    expect((await listConversations(db, { q: 'Joko' })).items).toHaveLength(0)
  })

  it('tiket: pesan dibuang tersembunyi dari tiket; percakapan di Sampah menyembunyikan tiketnya; hapus permanen melepas link', async () => {
    const c = await conv()
    const { ticketId } = await createTicket(db, { conversationId: c.id, messageIds: await ids('A1', 'A2'), title: 'X', user: budi })
    await trashMessages(db, { ids: await ids('A1'), user: budi })
    expect((await getTicket(db, ticketId))!.messageCount).toBe(1)
    expect(await conv()).toMatchObject({ openCount: 2 }) // A3 + tiket
    await restoreMessages(db, { ids: await ids('A1'), user: budi })
    expect((await getTicket(db, ticketId))!.messageCount).toBe(2)

    await trashConversation(db, { conversationId: c.id, user: admin })
    expect((await listTickets(db, { status: 'all' })).items).toHaveLength(0)
    await restoreConversation(db, { conversationId: c.id, user: admin })
    expect((await listTickets(db, { status: 'all' })).items).toHaveLength(1)

    await trashMessages(db, { ids: await ids('A1', 'A2'), user: budi })
    await purgeMessages(db, { ids: await ids('A1', 'A2'), storageDir })
    expect(await db.select().from(ticketMessages)).toHaveLength(0)
    expect((await getTicket(db, ticketId))!.messageCount).toBe(0) // tiket kosong tetap ada
  })

  it('pulihkan percakapan: hanya penghapus atau admin; pesan tidak bisa dipulihkan selama percakapannya di Sampah', async () => {
    const c = await conv()
    await trashMessages(db, { ids: await ids('A1'), user: budi })
    // Admin yang menghapus lalu turun jadi staff: tetap pemiliknya.
    await trashConversation(db, { conversationId: c.id, user: { id: sari.id, role: 'admin' } })
    await expect(restoreMessages(db, { ids: await ids('A1'), user: budi })).rejects.toMatchObject({ statusCode: 409 })
    await expect(restoreConversation(db, { conversationId: c.id, user: budi })).rejects.toMatchObject({ statusCode: 403 })
    await restoreConversation(db, { conversationId: c.id, user: sari })
    expect(await getConversation(db, c.id)).not.toBeNull()
    await expect(restoreConversation(db, { conversationId: c.id, user: admin })).rejects.toMatchObject({ statusCode: 409 })
  })

  it('hapus permanen pesan menghapus file lampiran di disk; percakapan wajib di Sampah dulu', async () => {
    const a1 = await msg('A1')
    await mkdir(join(storageDir, 'x'), { recursive: true })
    await writeFile(join(storageDir, 'x', 'a.jpg'), 'x')
    await db.insert(attachments).values({ messageId: a1.id, mimetype: 'image/jpeg', storagePath: 'x/a.jpg', status: 'stored' })
    // Belum di Sampah → tidak tersentuh.
    expect((await purgeMessages(db, { ids: [a1.id], storageDir })).messageIds).toEqual([])
    await trashMessages(db, { ids: [a1.id], user: budi })
    expect(await purgeMessages(db, { ids: [a1.id], storageDir })).toMatchObject({ messageIds: [a1.id], files: 1 })
    expect(existsSync(join(storageDir, 'x', 'a.jpg'))).toBe(false)
    expect(await db.select().from(attachments)).toHaveLength(0)

    const c = await conv()
    await expect(purgeConversation(db, { conversationId: c.id, storageDir })).rejects.toMatchObject({ statusCode: 409 })
    await trashConversation(db, { conversationId: c.id, user: admin })
    await purgeConversation(db, { conversationId: c.id, storageDir })
    expect(await db.select().from(conversations)).toHaveLength(0)
  })

  it('kosongkan Sampah', async () => {
    await ingestEvent(db, incoming('B1', 'x', '6289999@c.us'), opts)
    await ingestEvent(db, incoming('B2', 'y', '6289999@c.us'), opts)
    await trashMessages(db, { ids: await ids('B1'), user: budi })
    await trashConversation(db, { conversationId: (await conv()).id, user: admin })
    const res = await emptyTrash(db, { storageDir })
    expect(res).toMatchObject({ messages: 1 })
    expect(res.conversationIds).toHaveLength(1)
    expect((await db.select().from(messages)).map((m) => m.waMessageId)).toEqual(['B2'])
    expect((await listTrash(db, { type: 'conversation' })).counts).toEqual({ conversations: 0, messages: 0 })
  })
})
