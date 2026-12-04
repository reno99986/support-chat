import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../server/db/client'
import { attachments, contacts, conversations, messages, settings, users } from '../server/db/schema'
import {
  ingestEvent,
  nextAckStatus,
  phoneFromWaId,
  previewFor,
  recordOutgoingMessage,
  type WebhookEnvelope,
} from '../server/services/ingest'
import { listConversations, listMessages, toFulltextQuery } from '../server/services/conversations'
import { hasTestDb, setupTestDb, truncateAll } from './helpers/db'

const SESSION = 'sess-1'
const CUSTOMER = '6281111@c.us'
const GROUP = '120363000000000001@g.us'
const opts = { features: { groups: true } }

const env = (event: string, data: Record<string, unknown>): WebhookEnvelope => ({ event, sessionId: SESSION, data })

const received = (over: Record<string, unknown> = {}) =>
  env('message.received', {
    id: 'false_6281111@c.us_AAA',
    from: CUSTOMER,
    to: '6289999@c.us',
    chatId: CUSTOMER,
    body: 'Halo, printer saya error',
    type: 'text',
    timestamp: 1_790_000_000,
    fromMe: false,
    isGroup: false,
    kind: 'individual',
    hasMedia: false,
    contact: { pushName: 'Budi Pelanggan' },
    ...over,
  })

describe('pure helpers', () => {
  it('nextAckStatus never goes backwards and failed does not override read', () => {
    expect(nextAckStatus(null, 'sent')).toBe('sent')
    expect(nextAckStatus('read', 'delivered')).toBeNull()
    expect(nextAckStatus('delivered', 'read')).toBe('read')
    expect(nextAckStatus('read', 'failed')).toBeNull()
    expect(nextAckStatus('sent', 'failed')).toBe('failed')
    expect(nextAckStatus('sent', 'sent')).toBeNull()
  })

  it('phoneFromWaId only maps phone JIDs', () => {
    expect(phoneFromWaId('6281111@c.us')).toBe('6281111')
    expect(phoneFromWaId('123456@lid')).toBeUndefined()
    expect(phoneFromWaId(GROUP)).toBeUndefined()
  })

  it('previewFor labels media and truncates', () => {
    expect(previewFor('image', 'lihat ini')).toBe('📷 Foto · lihat ini')
    expect(previewFor('text', 'x'.repeat(300))).toHaveLength(200)
    expect(previewFor('text', '')).toBe('(pesan)')
  })

  it('toFulltextQuery strips operators and short words', () => {
    expect(toFulltextQuery('printer +error* ab')).toBe('+printer* +error*')
    expect(toFulltextQuery('"a" -b')).toBeNull()
  })
})

describe.skipIf(!hasTestDb)('ingestEvent (database)', () => {
  let db: Db
  let close: () => Promise<void>

  beforeAll(async () => {
    ;({ db, close } = await setupTestDb())
  })
  afterAll(async () => close?.())
  beforeEach(async () => truncateAll(db))

  it('creates contact, conversation and message for an inbound chat', async () => {
    const res = await ingestEvent(db, received(), opts)
    expect(res.handled).toBe(true)
    expect(res.events.map((e) => e.type)).toEqual(['message.created', 'conversation.updated'])

    const [conv] = await db.select().from(conversations)
    expect(conv).toMatchObject({ chatId: CUSTOMER, type: 'individual', unreadCount: 1, status: 'open' })
    expect(conv!.lastMessagePreview).toBe('Halo, printer saya error')
    const [contact] = await db.select().from(contacts)
    expect(contact).toMatchObject({ waId: CUSTOMER, phone: '6281111', pushName: 'Budi Pelanggan' })
    const [msg] = await db.select().from(messages)
    expect(msg).toMatchObject({ direction: 'in', source: 'customer', senderName: 'Budi Pelanggan' })
  })

  it('is idempotent for a re-delivered message', async () => {
    await ingestEvent(db, received(), opts)
    const again = await ingestEvent(db, received(), opts)
    expect(again.events).toEqual([])
    expect(await db.$count(messages)).toBe(1)
    const [conv] = await db.select().from(conversations)
    expect(conv!.unreadCount).toBe(1)
  })

  it('records replies sent from the phone as source=phone and resets unread', async () => {
    await ingestEvent(db, received(), opts)
    await ingestEvent(
      db,
      env('message.sent', {
        id: 'true_6281111@c.us_BBB',
        from: '6289999@c.us',
        to: CUSTOMER,
        chatId: CUSTOMER,
        body: 'Baik, kami cek',
        type: 'text',
        timestamp: 1_790_000_100,
        fromMe: true,
      }),
      opts,
    )
    const out = await db.select().from(messages).where(eq(messages.direction, 'out'))
    expect(out[0]).toMatchObject({ source: 'phone', ackStatus: 'sent', userId: null })
    const [conv] = await db.select().from(conversations)
    expect(conv).toMatchObject({ unreadCount: 0, lastMessageDirection: 'out' })
  })

  it('staff send then echo → one row owned by the staff member', async () => {
    await ingestEvent(db, received(), opts)
    const [conv] = await db.select().from(conversations)
    const [u] = await db.insert(users).values({ name: 'Sari', username: 'sari', passwordHash: 'x' }).$returningId()

    await recordOutgoingMessage(db, {
      conversationId: conv!.id,
      waMessageId: 'true_X1',
      source: 'staff',
      userId: u!.id,
      type: 'text',
      body: 'Halo dari staff',
      at: new Date(1_790_000_200_000),
    })
    await ingestEvent(
      db,
      env('message.sent', { id: 'true_X1', chatId: CUSTOMER, fromMe: true, body: 'Halo dari staff', timestamp: 1_790_000_200 }),
      opts,
    )
    const out = await db.select().from(messages).where(eq(messages.waMessageId, 'true_X1'))
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ source: 'staff', userId: u!.id })
  })

  it('echo then staff send → echo row is taken over by the staff member', async () => {
    await ingestEvent(db, received(), opts)
    const [conv] = await db.select().from(conversations)
    const [u] = await db.insert(users).values({ name: 'Sari', username: 'sari', passwordHash: 'x' }).$returningId()

    await ingestEvent(
      db,
      env('message.sent', { id: 'true_X2', chatId: CUSTOMER, fromMe: true, body: 'Cepat', timestamp: 1_790_000_300 }),
      opts,
    )
    const res = await recordOutgoingMessage(db, {
      conversationId: conv!.id,
      waMessageId: 'true_X2',
      source: 'staff',
      userId: u!.id,
      type: 'text',
      body: 'Cepat',
      at: new Date(),
    })
    expect(res.created).toBe(false)
    const out = await db.select().from(messages).where(eq(messages.waMessageId, 'true_X2'))
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ source: 'staff', userId: u!.id })
  })

  it('staff send and echo at the same time → no crash, one row (regression: TypeError reading id)', async () => {
    await ingestEvent(db, received(), opts)
    const [conv] = await db.select().from(conversations)
    const [u] = await db.insert(users).values({ name: 'Sari', username: 'sari', passwordHash: 'x' }).$returningId()
    for (let i = 0; i < 15; i++) {
      const id = `true_RACE${i}`
      const [a, b] = await Promise.all([
        recordOutgoingMessage(db, { conversationId: conv!.id, waMessageId: id, source: 'staff', userId: u!.id, type: 'text', body: 'x', at: new Date() }),
        ingestEvent(db, env('message.sent', { id, chatId: CUSTOMER, fromMe: true, body: 'x', timestamp: 1_790_000_400 + i }), opts),
      ])
      expect(a.id).toBeGreaterThan(0)
      expect(b.handled).toBe(true)
      const rows = await db.select().from(messages).where(eq(messages.waMessageId, id))
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ source: 'staff', userId: u!.id })
    }
  })

  it('applies acks monotonically, revokes, edits and reactions', async () => {
    await ingestEvent(
      db,
      env('message.sent', { id: 'M1', chatId: CUSTOMER, fromMe: true, body: 'tes', timestamp: 1_790_000_000 }),
      opts,
    )
    await ingestEvent(db, env('message.ack', { id: 'M1', messageId: 'M1', status: 'read', ack: 3 }), opts)
    const stale = await ingestEvent(db, env('message.ack', { messageId: 'M1', status: 'delivered' }), opts)
    expect(stale.events).toEqual([])
    await ingestEvent(db, env('message.edited', { messageId: 'M1', body: 'tes (edit)', timestamp: 1_790_000_050 }), opts)
    await ingestEvent(db, env('message.reaction', { messageId: 'M1', senderId: CUSTOMER, reaction: '👍' }), opts)
    await ingestEvent(db, env('message.revoked', { id: 'NOTIF', revokedId: 'M1', chatId: CUSTOMER }), opts)

    const [m] = await db.select().from(messages)
    expect(m).toMatchObject({ ackStatus: 'read', body: 'tes (edit)', isRevoked: true, reactions: { [CUSTOMER]: '👍' } })
    expect(m!.editedAt).toBeInstanceOf(Date)

    await ingestEvent(db, env('message.reaction', { messageId: 'M1', senderId: CUSTOMER, reaction: '' }), opts)
    const [m2] = await db.select().from(messages)
    expect(m2!.reactions).toEqual({})
  })

  it('stores group messages with the author as sender and queues a title lookup', async () => {
    const res = await ingestEvent(
      db,
      received({
        id: 'G1',
        chatId: GROUP,
        from: GROUP,
        isGroup: true,
        kind: 'group',
        author: '6282222@c.us',
        contact: { pushName: 'Andi' },
      }),
      opts,
    )
    expect(res.tasks).toEqual([{ type: 'fetchGroupTitle', conversationId: expect.any(Number), chatId: GROUP }])
    const [conv] = await db.select().from(conversations)
    expect(conv).toMatchObject({ type: 'group', contactId: null })
    const [msg] = await db.select().from(messages)
    expect(msg).toMatchObject({ senderWaId: '6282222@c.us', senderName: 'Andi' })
    expect(await db.$count(contacts)).toBe(1)
  })

  it('ignores groups when the feature is off, and status broadcasts always', async () => {
    const off = await ingestEvent(db, received({ id: 'G2', chatId: GROUP, isGroup: true }), { features: { groups: false } })
    const status = await ingestEvent(db, received({ id: 'S1', chatId: 'status@broadcast', isStatusBroadcast: true }), opts)
    expect(off.handled).toBe(false)
    expect(status.handled).toBe(false)
    expect(await db.$count(messages)).toBe(0)
  })

  it('creates a pending attachment for media messages', async () => {
    await ingestEvent(
      db,
      received({
        id: 'IMG1',
        type: 'image',
        body: 'ini fotonya',
        hasMedia: true,
        media: { mimetype: 'image/jpeg', omitted: true, sizeBytes: 2_000_000 },
      }),
      opts,
    )
    const [att] = await db.select().from(attachments)
    expect(att).toMatchObject({ mimetype: 'image/jpeg', sizeBytes: 2_000_000, status: 'pending' })
    const [conv] = await db.select().from(conversations)
    expect(conv!.lastMessagePreview).toBe('📷 Foto · ini fotonya')
  })

  it('stores session status for the WhatsApp banner', async () => {
    const res = await ingestEvent(db, env('session.disconnected', { sessionId: SESSION, reason: 'LOGOUT' }), opts)
    expect(res.events).toEqual([{ type: 'wa.status', status: 'disconnected', reason: 'LOGOUT' }])
    const [row] = await db.select().from(settings).where(eq(settings.key, 'wa_status'))
    expect(row!.value).toMatchObject({ status: 'disconnected', reason: 'LOGOUT' })
  })

  it('lists, filters, searches and pages conversations and messages', async () => {
    await ingestEvent(db, received(), opts)
    await ingestEvent(
      db,
      received({ id: 'X2', chatId: '6283333@c.us', from: '6283333@c.us', body: 'Tagihan bulan ini', timestamp: 1_790_000_500, contact: { pushName: 'Citra' } }),
      opts,
    )
    const all = await listConversations(db, {})
    expect(all.items.map((c) => c.title)).toEqual(['Citra', 'Budi Pelanggan'])
    expect((await listConversations(db, { filter: 'waiting' })).items).toHaveLength(2)
    expect((await listConversations(db, { q: 'printer' })).items.map((c) => c.title)).toEqual(['Budi Pelanggan'])
    expect((await listConversations(db, { q: '6283' })).items.map((c) => c.title)).toEqual(['Citra'])

    const conv = all.items[1]!
    for (let i = 0; i < 55; i++) {
      await ingestEvent(db, received({ id: `P${i}`, body: `pesan ${i}`, timestamp: 1_790_001_000 + i }), opts)
    }
    const page1 = await listMessages(db, conv.id)
    expect(page1.items).toHaveLength(50)
    expect(page1.hasMore).toBe(true)
    expect(page1.items.at(-1)!.body).toBe('pesan 54')
    const page2 = await listMessages(db, conv.id, { before: page1.items[0]!.id })
    expect(page2.items).toHaveLength(6)
    expect(page2.hasMore).toBe(false)
  })
})
