import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../server/db/client'
import { conversations, messages, tickets, users } from '../server/db/schema'
import { listMessages } from '../server/services/conversations'
import { ingestEvent, type WebhookEnvelope } from '../server/services/ingest'
import { resolveAll, resolveMessage, setMessagesStatus } from '../server/services/resolve'
import { parseTicketNumber, ticketNumber } from '../server/services/ticket-number'
import {
  addTicketMessages,
  createTicket,
  deleteTicket,
  getTicket,
  listConversationTickets,
  listTickets,
  removeTicketMessages,
  updateTicket,
} from '../server/services/tickets'
import { hasTestDb, setupTestDb, truncateAll } from './helpers/db'

const CUSTOMER = '6281555@c.us'
const opts = { features: { groups: true } }
let t = 1_797_000_000
const incoming = (id: string, chatId = CUSTOMER): WebhookEnvelope => ({
  event: 'message.received',
  sessionId: 's',
  data: { id, chatId, from: chatId, body: `laporan ${id}`, type: 'text', timestamp: t++, fromMe: false },
})

describe('nomor tiket', () => {
  it('format & parse', () => {
    expect(ticketNumber(12)).toBe('T-0012')
    expect(ticketNumber(12345)).toBe('T-12345')
    for (const q of ['T-0012', 't12', '#12', '12', '#T-12']) expect(parseTicketNumber(q)).toBe(12)
    expect(parseTicketNumber('printer')).toBeNull()
  })
})

describe.skipIf(!hasTestDb)('tiket', () => {
  let db: Db
  let close: () => Promise<void>
  let budi: { id: number; role: 'staff' }
  let sari: { id: number; role: 'staff' }
  let admin: { id: number; role: 'admin' }

  const conv = async (chatId = CUSTOMER) => (await db.select().from(conversations).where(eq(conversations.chatId, chatId)))[0]!
  const msg = async (waId: string) => (await db.select().from(messages).where(eq(messages.waMessageId, waId)))[0]!
  const ids = async (...waIds: string[]) => Promise.all(waIds.map(async (w) => (await msg(w)).id))

  beforeAll(async () => {
    ;({ db, close } = await setupTestDb())
  })
  afterAll(() => close())
  beforeEach(async () => {
    await truncateAll(db)
    const ins = async (name: string, role: 'admin' | 'staff') =>
      (await db.insert(users).values({ name, username: name.toLowerCase(), role, passwordHash: 'x' }).$returningId())[0]!.id
    budi = { id: await ins('Budi', 'staff'), role: 'staff' }
    sari = { id: await ins('Sari', 'staff'), role: 'staff' }
    admin = { id: await ins('Admin', 'admin'), role: 'admin' }
    for (const id of ['A1', 'A2', 'A3', 'A4']) await ingestEvent(db, incoming(id), opts)
  })

  it('buat tiket: pesan jadi sedang dikerjakan, nomor, chip di pesan, aktivitas', async () => {
    const c = await conv()
    const res = await createTicket(db, {
      conversationId: c.id,
      messageIds: await ids('A1', 'A2', 'A3'),
      title: 'Printer mati',
      user: budi,
    })
    const detail = (await getTicket(db, res.ticketId))!
    expect(detail).toMatchObject({
      number: ticketNumber(res.ticketId),
      status: 'in_progress',
      priority: 'normal',
      assignee: { id: budi.id, name: 'Budi' },
      messageCount: 3,
    })
    expect(detail.messages.map((m) => m.status)).toEqual(['in_progress', 'in_progress', 'in_progress'])
    expect(detail.events.map((e) => e.type)).toEqual(['created'])
    expect(await conv()).toMatchObject({ openCount: 4, progressCount: 3 })

    const page = await listMessages(db, c.id, {})
    const a1 = page.items.find((m) => m.waMessageId === 'A1')!
    expect(a1.ticket).toEqual({ id: res.ticketId, number: ticketNumber(res.ticketId), status: 'in_progress' })
    expect(page.items.find((m) => m.waMessageId === 'A4')!.ticket).toBeNull()
  })

  it('pesan hanya boleh di satu tiket; pesan dari percakapan lain ditolak', async () => {
    const c = await conv()
    const first = await createTicket(db, { conversationId: c.id, messageIds: await ids('A1'), title: 'X', user: budi })
    await expect(
      createTicket(db, { conversationId: c.id, messageIds: await ids('A1', 'A2'), title: 'Y', user: budi }),
    ).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining(ticketNumber(first.ticketId)) })

    await ingestEvent(db, incoming('B1', '6289999@c.us'), opts)
    await expect(
      addTicketMessages(db, { ticketId: first.ticketId, messageIds: await ids('B1'), user: budi }),
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(await db.select().from(tickets)).toHaveLength(1)
  })

  it('status tiket menggerakkan pesan; selesai → open_count turun & label penyelesai', async () => {
    const c = await conv()
    const { ticketId } = await createTicket(db, { conversationId: c.id, messageIds: await ids('A1', 'A2'), title: 'X', user: budi })
    await updateTicket(db, { ticketId, user: sari, patch: { status: 'testing' } })
    expect((await msg('A1')).workStatus).toBe('testing')
    expect(await conv()).toMatchObject({ testingCount: 2, progressCount: 0 })

    await updateTicket(db, { ticketId, user: sari, patch: { status: 'resolved', priority: 'high' } })
    expect(await msg('A2')).toMatchObject({ resolvedByUserId: sari.id, resolution: 'staff', workStatus: null })
    expect(await conv()).toMatchObject({ openCount: 2, testingCount: 0 })
    const d = (await getTicket(db, ticketId))!
    expect(d).toMatchObject({ status: 'resolved', priority: 'high', resolvedBy: { id: sari.id } })
    expect(d.events.map((e) => e.type).sort()).toEqual(['created', 'priority', 'status', 'status'])

    // Membuka lagi: staff lain ditolak, admin boleh; pesan ikut terbuka.
    await expect(updateTicket(db, { ticketId, user: budi, patch: { status: 'open' } })).rejects.toMatchObject({ statusCode: 403 })
    await updateTicket(db, { ticketId, user: admin, patch: { status: 'open' } })
    expect((await msg('A1')).resolvedAt).toBeNull()
    expect(await conv()).toMatchObject({ openCount: 4 })
  })

  it('auto-selesai: tiket ikut Selesai kalau semua pesannya diselesaikan lewat jalur pesan', async () => {
    const c = await conv()
    const { ticketId } = await createTicket(db, { conversationId: c.id, messageIds: await ids('A1', 'A2'), title: 'X', user: budi })
    await resolveMessage(db, { messageId: (await msg('A1')).id, userId: sari.id, scope: 'single' })
    expect((await getTicket(db, ticketId))!.status).toBe('in_progress')
    await setMessagesStatus(db, { conversationId: c.id, messageIds: await ids('A2'), status: 'resolved', user: sari })
    const d = (await getTicket(db, ticketId))!
    expect(d).toMatchObject({ status: 'resolved', resolvedBy: { id: sari.id } })
    expect(d.events[0]).toMatchObject({ type: 'status', data: { to: 'resolved', auto: true } })

    // resolveAll tidak menggandakan event untuk tiket yang sudah selesai.
    await resolveAll(db, { conversationId: c.id, userId: budi.id })
    expect((await getTicket(db, ticketId))!.events.filter((e) => e.type === 'status')).toHaveLength(1)
  })

  it('tambah / keluarkan pesan; tiket minimal 1 pesan; hapus tiket tidak menghapus pesan', async () => {
    const c = await conv()
    const { ticketId } = await createTicket(db, {
      conversationId: c.id,
      messageIds: await ids('A1'),
      title: 'X',
      status: 'testing',
      assigneeUserId: null,
      user: budi,
    })
    await addTicketMessages(db, { ticketId, messageIds: await ids('A3', 'A4'), user: sari })
    expect((await msg('A4')).workStatus).toBe('testing')
    expect((await getTicket(db, ticketId))!.messageCount).toBe(3)

    await removeTicketMessages(db, { ticketId, messageIds: await ids('A4'), user: sari })
    expect((await getTicket(db, ticketId))!.messageCount).toBe(2)
    expect((await msg('A4')).workStatus).toBe('testing') // status pesan tidak diubah
    await expect(removeTicketMessages(db, { ticketId, messageIds: await ids('A1', 'A3'), user: sari })).rejects.toMatchObject({
      statusCode: 400,
    })

    await deleteTicket(db, ticketId)
    expect(await getTicket(db, ticketId)).toBeNull()
    expect(await db.select().from(messages)).toHaveLength(4)
  })

  it('daftar: aktif/tiket saya/pencarian nomor & judul', async () => {
    const c = await conv()
    const t1 = await createTicket(db, { conversationId: c.id, messageIds: await ids('A1'), title: 'Printer mati', user: budi })
    const t2 = await createTicket(db, {
      conversationId: c.id,
      messageIds: await ids('A2'),
      title: 'Stok kosong',
      priority: 'urgent',
      assigneeUserId: sari.id,
      user: budi,
    })
    await updateTicket(db, { ticketId: t1.ticketId, user: budi, patch: { status: 'resolved' } })

    expect((await listTickets(db)).items.map((x) => x.id)).toEqual([t2.ticketId])
    expect((await listTickets(db, { status: 'all' })).items).toHaveLength(2)
    expect((await listTickets(db, { status: 'all', assigneeUserId: budi.id })).items.map((x) => x.id)).toEqual([t1.ticketId])
    expect((await listTickets(db, { status: 'all', q: ticketNumber(t1.ticketId) })).items.map((x) => x.id)).toEqual([t1.ticketId])
    expect((await listTickets(db, { status: 'all', q: 'stok' })).items[0]).toMatchObject({
      id: t2.ticketId,
      conversationTitle: expect.any(String),
    })
    // Panel chat: aktif dulu, prioritas tinggi dulu.
    expect((await listConversationTickets(db, c.id)).map((x) => x.id)).toEqual([t2.ticketId, t1.ticketId])
  })
})
