import { eq, sql } from 'drizzle-orm'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../server/db/client'
import { conversations, messages, users } from '../server/db/schema'
import { listConversations } from '../server/services/conversations'
import { ingestEvent, recordOutgoingMessage, type WebhookEnvelope } from '../server/services/ingest'
import { resolveAll, resolveMessage, setMessagesStatus, unresolveMessage } from '../server/services/resolve'
import { hasTestDb, setupTestDb, truncateAll } from './helpers/db'

const CUSTOMER = '6281111@c.us'
const GROUP = '120363000000000001@g.us'
const opts = { features: { groups: true } }
let t = 1_790_000_000

const env = (event: string, data: Record<string, unknown>): WebhookEnvelope => ({ event, sessionId: 's', data })
function incoming(id: string, over: Record<string, unknown> = {}) {
  return env('message.received', {
    id,
    chatId: CUSTOMER,
    from: CUSTOMER,
    body: `pesan ${id}`,
    type: 'text',
    timestamp: t++,
    fromMe: false,
    ...over,
  })
}
const inGroup = (id: string, author: string) =>
  incoming(id, { chatId: GROUP, from: GROUP, isGroup: true, author, contact: { pushName: author } })

describe.skipIf(!hasTestDb)('resolve per pesan', () => {
  let db: Db
  let close: () => Promise<void>
  let budi: number
  let sari: number
  let admin: number

  const conv = async (chatId = CUSTOMER) =>
    (await db.select().from(conversations).where(eq(conversations.chatId, chatId)))[0]!
  const msg = async (waId: string) => (await db.select().from(messages).where(eq(messages.waMessageId, waId)))[0]!

  beforeAll(async () => {
    ;({ db, close } = await setupTestDb())
  })
  afterAll(() => close())
  beforeEach(async () => {
    await truncateAll(db)
    const ins = (name: string, role: 'admin' | 'staff') =>
      db.insert(users).values({ name, username: name.toLowerCase(), role, passwordHash: 'x' }).$returningId()
    budi = (await ins('Budi', 'staff'))[0]!.id
    sari = (await ins('Sari', 'staff'))[0]!.id
    admin = (await ins('Admin', 'admin'))[0]!.id
  })

  it('pesan masuk menambah open_count; until_here menyelesaikan pesan sebelumnya', async () => {
    for (const id of ['A1', 'A2', 'A3']) await ingestEvent(db, incoming(id), opts)
    expect(await conv()).toMatchObject({ openCount: 3, status: 'open' })

    const res = await resolveMessage(db, { messageId: (await msg('A2')).id, userId: budi, scope: 'until_here' })
    expect(res.messageIds).toHaveLength(2)
    expect(await conv()).toMatchObject({ openCount: 1, status: 'open', lastResolvedByUserId: budi })
    expect(await msg('A1')).toMatchObject({ resolvedByUserId: budi, resolution: 'staff' })
    expect((await msg('A3')).resolvedAt).toBeNull()

    await resolveMessage(db, { messageId: (await msg('A3')).id, userId: sari, scope: 'single' })
    expect(await conv()).toMatchObject({ openCount: 0, status: 'resolved', lastResolvedByUserId: sari })

    // Pesan baru membuka lagi.
    await ingestEvent(db, incoming('A4'), opts)
    expect(await conv()).toMatchObject({ openCount: 1, status: 'open' })
    const { items } = await listConversations(db, { filter: 'unresolved' })
    expect(items.map((c) => c.openCount)).toEqual([1])
  })

  it('resolve bersifat idempoten dan tidak mengganti penyelesai', async () => {
    await ingestEvent(db, incoming('B1'), opts)
    const id = (await msg('B1')).id
    await resolveMessage(db, { messageId: id, userId: budi, scope: 'single' })
    const again = await resolveMessage(db, { messageId: id, userId: sari, scope: 'single' })
    expect(again.messageIds).toEqual([])
    expect((await msg('B1')).resolvedByUserId).toBe(budi)
  })

  it('di grup, until_here hanya menyelesaikan pengirim yang sama', async () => {
    await ingestEvent(db, inGroup('G1', '62811@c.us'), opts)
    await ingestEvent(db, inGroup('G2', '62822@c.us'), opts)
    await ingestEvent(db, inGroup('G3', '62811@c.us'), opts)
    await resolveMessage(db, { messageId: (await msg('G3')).id, userId: budi, scope: 'until_here' })
    expect((await msg('G1')).resolvedAt).not.toBeNull()
    expect((await msg('G2')).resolvedAt).toBeNull()
    expect(await conv(GROUP)).toMatchObject({ openCount: 1, status: 'open' })
  })

  it('pesan keluar dan pesan revoked tidak bisa diselesaikan; revoke mengurangi open_count', async () => {
    await ingestEvent(db, incoming('C1'), opts)
    await ingestEvent(db, incoming('C2'), opts)
    const c = await conv()
    const out = await recordOutgoingMessage(db, {
      conversationId: c.id,
      waMessageId: 'OUT1',
      source: 'staff',
      userId: budi,
      type: 'text',
      body: 'ok',
      at: new Date(),
    })
    await expect(resolveMessage(db, { messageId: out.id, userId: budi, scope: 'single' })).rejects.toMatchObject({
      statusCode: 400,
    })
    expect(await conv()).toMatchObject({ openCount: 2 })

    const res = await ingestEvent(db, env('message.revoked', { revokedId: 'C2' }), opts)
    expect(res.events).toContainEqual({ type: 'conversation.updated', conversationId: c.id })
    expect(await conv()).toMatchObject({ openCount: 1 })
    await expect(
      resolveMessage(db, { messageId: (await msg('C2')).id, userId: budi, scope: 'single' }),
    ).rejects.toMatchObject({ statusCode: 400 })
  })

  it('batalkan: hanya penyelesai atau admin', async () => {
    await ingestEvent(db, incoming('D1'), opts)
    const id = (await msg('D1')).id
    await resolveMessage(db, { messageId: id, userId: budi, scope: 'single' })
    await expect(unresolveMessage(db, { messageId: id, user: { id: sari, role: 'staff' } })).rejects.toMatchObject({
      statusCode: 403,
    })
    await unresolveMessage(db, { messageId: id, user: { id: admin, role: 'admin' } })
    expect(await msg('D1')).toMatchObject({ resolvedAt: null, resolvedByUserId: null, resolution: null })
    expect(await conv()).toMatchObject({ openCount: 1, status: 'open' })
  })

  it('pilih banyak: hanya pesan masuk terbuka di percakapan itu yang diselesaikan', async () => {
    for (const id of ['M1', 'M2', 'M3']) await ingestEvent(db, incoming(id), opts)
    await ingestEvent(db, incoming('X1', { chatId: '6283333@c.us', from: '6283333@c.us' }), opts)
    const c = await conv()
    const out = await recordOutgoingMessage(db, {
      conversationId: c.id,
      waMessageId: 'MOUT',
      source: 'staff',
      userId: budi,
      type: 'text',
      body: 'ok',
      at: new Date(),
    })
    const ids = [(await msg('M1')).id, (await msg('M3')).id, out.id, (await msg('X1')).id, (await msg('M1')).id]
    const res = await setMessagesStatus(db, { conversationId: c.id, messageIds: ids, status: 'resolved', user: { id: sari, role: 'staff' } })
    expect(res.messageIds.sort()).toEqual([(await msg('M1')).id, (await msg('M3')).id].sort())
    expect((await msg('M2')).resolvedAt).toBeNull()
    expect((await msg('X1')).resolvedAt).toBeNull()
    expect(await conv()).toMatchObject({ openCount: 1, status: 'open', lastResolvedByUserId: sari })
  })

  it('dropdown status: dikerjakan → dites → selesai → kembali belum selesai', async () => {
    for (const id of ['S1', 'S2']) await ingestEvent(db, incoming(id), opts)
    const c = await conv()
    const s1 = (await msg('S1')).id
    const s2 = (await msg('S2')).id
    const set = (ids: number[], status: 'open' | 'in_progress' | 'testing' | 'resolved', user = { id: budi, role: 'staff' as const }) =>
      setMessagesStatus(db, { conversationId: c.id, messageIds: ids, status, user })

    await set([s1, s2], 'in_progress')
    expect(await msg('S1')).toMatchObject({ workStatus: 'in_progress', workStatusByUserId: budi })
    expect(await conv()).toMatchObject({ openCount: 2, progressCount: 2, testingCount: 0, status: 'open' })

    await set([s1], 'testing', { id: sari, role: 'staff' })
    expect(await msg('S1')).toMatchObject({ workStatus: 'testing', workStatusByUserId: sari })
    expect(await conv()).toMatchObject({ progressCount: 1, testingCount: 1 })

    await set([s1], 'resolved', { id: sari, role: 'staff' })
    expect(await msg('S1')).toMatchObject({ resolvedByUserId: sari, workStatus: null })
    expect(await conv()).toMatchObject({ openCount: 1, progressCount: 1, testingCount: 0 })

    // Staff lain tidak bisa membuka lagi pesan yang diselesaikan Sari; admin bisa.
    const denied = await set([s1, s2], 'open')
    expect(denied).toMatchObject({ skipped: 1, messageIds: [s2] })
    expect((await msg('S1')).resolvedAt).not.toBeNull()
    await set([s1], 'testing', { id: admin, role: 'admin' })
    expect(await msg('S1')).toMatchObject({ resolvedAt: null, resolution: null, workStatus: 'testing' })
    expect(await conv()).toMatchObject({ openCount: 2, progressCount: 0, testingCount: 1, status: 'open' })

    // Resolve biasa ikut menghapus tahap kerja.
    await resolveAll(db, { conversationId: c.id, userId: budi })
    expect(await conv()).toMatchObject({ openCount: 0, progressCount: 0, testingCount: 0, status: 'resolved' })
  })

  it('resolve-all dan dua staff bersamaan tetap konsisten', async () => {
    for (const id of ['E1', 'E2', 'E3', 'E4']) await ingestEvent(db, incoming(id), opts)
    const c = await conv()
    const e2 = (await msg('E2')).id
    const results = await Promise.allSettled([
      resolveMessage(db, { messageId: e2, userId: budi, scope: 'until_here' }),
      resolveAll(db, { conversationId: c.id, userId: sari }),
    ])
    // Salah satu boleh kalah deadlock; hasil akhirnya tetap konsisten.
    if (results.some((r) => r.status === 'rejected')) await resolveAll(db, { conversationId: c.id, userId: sari })
    const resolved = results.flatMap((r) => (r.status === 'fulfilled' ? r.value.messageIds : []))
    expect(new Set(resolved).size).toBe(resolved.length)
    expect(await conv()).toMatchObject({ openCount: 0, status: 'resolved' })
  })

  it('migrasi legacy: resolved → semua selesai; open → hanya sampai balasan terakhir', async () => {
    // Bangun ulang keadaan "sebelum update": kosongkan kolom resolve, lalu jalankan backfill dari file migrasi.
    await ingestEvent(db, incoming('L1'), opts)
    await ingestEvent(db, incoming('L2'), opts)
    const c = await conv()
    await recordOutgoingMessage(db, {
      conversationId: c.id,
      waMessageId: 'LOUT',
      source: 'staff',
      userId: budi,
      type: 'text',
      body: 'dibalas',
      at: new Date((t++) * 1000),
    })
    await ingestEvent(db, incoming('L3'), opts)
    await ingestEvent(db, incoming('R1', { chatId: '6282222@c.us', from: '6282222@c.us' }), opts)
    await db.update(conversations).set({ status: 'resolved' }).where(eq(conversations.chatId, '6282222@c.us'))
    await db.update(conversations).set({ openCount: 0, status: 'open' }).where(eq(conversations.id, c.id))

    const sqlText = readFileSync('server/db/migrations/0002_resolve_per_message.sql', 'utf8')
    const backfill = sqlText.slice(sqlText.indexOf('-- Backfill'))
    for (const stmt of backfill.split('--> statement-breakpoint')) {
      const body = stmt.replace(/^--.*$/gm, '').trim()
      if (body) await db.execute(sql.raw(body))
    }

    expect((await msg('L1')).resolution).toBe('legacy')
    expect((await msg('L2')).resolution).toBe('legacy')
    expect((await msg('L3')).resolvedAt).toBeNull()
    expect(await conv()).toMatchObject({ openCount: 1, status: 'open' })
    expect((await msg('R1')).resolution).toBe('legacy')
    expect(await conv('6282222@c.us')).toMatchObject({ openCount: 0, status: 'resolved' })
  })
})
