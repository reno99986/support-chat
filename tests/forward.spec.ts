import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../server/db/client'
import { conversations, messages, notificationForwards, settings, users } from '../server/db/schema'
import { listConversations, markConversationRead } from '../server/services/conversations'
import {
  escapeWa,
  getForwardSettings,
  renderReminder,
  runForward,
  saveForwardSettings,
  type ReminderItem,
} from '../server/services/forward'
import { ingestEvent, recordOutgoingMessage, type WebhookEnvelope } from '../server/services/ingest'
import { trashConversation } from '../server/services/trash'
import { hasTestDb, setupTestDb, truncateAll } from './helpers/db'

const NOW = new Date('2026-12-04T06:00:00Z') // 13.00 WIB
const min = (m: number) => new Date(NOW.getTime() - m * 60_000)
const TEAM = '120363000000@g.us'
const CUST = '6281234@c.us'
const GROUP = '120363999999@g.us'
const opts = { features: { groups: true, auto_reply: true } }
let seq = 0

const msgIn = (chatId: string, at: Date, body = 'halo', extra: Record<string, unknown> = {}): WebhookEnvelope => ({
  event: 'message.received',
  sessionId: 's',
  data: {
    id: `IN${++seq}`,
    chatId,
    from: chatId,
    body,
    type: 'text',
    timestamp: at.getTime() / 1000,
    fromMe: false,
    ...(chatId.endsWith('@g.us') ? { author: '628555@c.us', contact: { pushName: 'Ahmad' } } : { contact: { pushName: 'Budi' } }),
    ...extra,
  },
})
const msgOut = (chatId: string, at: Date, id = `OUT${++seq}`): WebhookEnvelope => ({
  event: 'message.sent',
  sessionId: 's',
  data: { id, chatId, to: chatId, body: 'ok', type: 'text', timestamp: at.getTime() / 1000, fromMe: true },
})

describe('renderReminder', () => {
  const item = (over: Partial<ReminderItem> = {}): ReminderItem => ({
    conversationId: 3,
    title: 'PUSKESMAS *TABALONG*',
    isGroup: true,
    since: new Date('2026-12-04T05:48:00Z'),
    total: 4,
    snippets: [
      { sender: 'Ahmad_K', type: 'text', body: 'Ka bisa minta tolong *buka* menu laporan\ndi akun perawat ' + 'x'.repeat(120) },
      { sender: 'Ahmad_K', type: 'image', body: null },
      { sender: 'Rina', type: 'text', body: 'kak fix ~bug~ lagi ya' },
      { sender: 'Rina', type: 'text', body: 'keempat' },
    ],
    ...over,
  })
  const opts = { appUrl: 'https://support.inotive.my.id/', timezone: 'Asia/Jakarta' }

  it('format digest: judul, cuplikan maks 3, +N lainnya, label media, escape, link, waktu lokal', () => {
    const text = renderReminder([item(), item({ conversationId: 7, title: 'Budi', isGroup: false, total: 1, snippets: [{ sender: null, type: 'text', body: 'tidak bisa login' }] })], NOW, opts)
    expect(text).toContain('⏰ *Pengingat: 2 percakapan belum dibalas*')
    expect(text).toContain('*1. PUSKESMAS ∗TABALONG∗* (grup) · 4 pesan · sejak 12.48 (12 mnt)')
    expect(text).toContain('• AhmadˍK: Ka bisa minta tolong ∗buka∗ menu laporan di akun perawat')
    expect(text).toMatch(/xxx…\n/)
    expect(text).toContain('• AhmadˍK: 📷 Foto')
    expect(text).toContain('• Rina: kak fix ∼bug∼ lagi ya')
    expect(text).not.toContain('keempat')
    expect(text).toContain('_+1 pesan lainnya_')
    expect(text).toContain('👉 https://support.inotive.my.id/?c=3')
    expect(text).toContain('*2. Budi* · 1 pesan')
    expect(text).toContain('• tidak bisa login') // chat pribadi: tanpa nama pengirim
    expect(text.trim().endsWith('_Dibuka atau dibalas di SupportChat akan menghentikan pengingat ini._')).toBe(true)
  })

  it('percakapan lebih: "…dan N lain"; terlalu panjang → cuplikan dikurangi; tanpa appUrl tanpa link', () => {
    const text = renderReminder([item()], NOW, { ...opts, extraCount: 2 })
    expect(text).toContain('Pengingat: 3 percakapan')
    expect(text).toContain('_…dan 2 percakapan lain belum dibalas_\n👉 https://support.inotive.my.id/')
    const many = Array.from({ length: 20 }, (_, i) => item({ conversationId: i }))
    const short = renderReminder(many, NOW, { ...opts, maxChars: 3000 })
    expect(short.length).toBeLessThanOrEqual(3000)
    expect(renderReminder([item()], NOW, { appUrl: '', timezone: 'Asia/Jakarta' })).not.toContain('👉')
    expect(escapeWa('a*b_c~d`e')).toBe('a∗bˍc∼dˋe')
  })
})

describe.skipIf(!hasTestDb)('pengingat ke grup', () => {
  let db: Db
  let close: () => Promise<void>
  const send = vi.fn(async () => ({ messageId: `FWD${++seq}`, timestamp: NOW.getTime() / 1000 }))
  let ready = true
  const run = () => runForward({ db, openwa: { sendText: send }, waReady: async () => ready, appUrl: 'https://sc.test', now: () => NOW })
  const conv = async (chatId: string) => (await db.select().from(conversations).where(eq(conversations.chatId, chatId)))[0]!

  beforeAll(async () => {
    ;({ db, close } = await setupTestDb())
  })
  afterAll(() => close())
  beforeEach(async () => {
    await truncateAll(db)
    send.mockClear()
    ready = true
    await ingestEvent(db, msgIn(TEAM, min(60), 'grup tim'), opts)
    await db.update(conversations).set({ title: 'Tim Support' }).where(eq(conversations.chatId, TEAM))
    await saveForwardSettings(db, { enabled: true, delayMinutes: 5, targetChatId: TEAM, businessHoursOnly: false, maxPerRun: 5, sourceChatIds: [] })
  })

  it('belum dibuka 5 menit → tepat 1 pengingat; dibuka sebelum 5 menit → tidak', async () => {
    await ingestEvent(db, msgIn(CUST, min(7), 'aplikasi error'), opts)
    await ingestEvent(db, msgIn(GROUP, min(2)), opts) // belum 5 menit
    const res = await run()
    expect(res).toMatchObject({ outcome: 'sent', conversationIds: [(await conv(CUST)).id] })
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0]![0]).toMatchObject({ chatId: TEAM })
    expect((send.mock.calls[0]![0] as { text: string }).text).toContain('• aplikasi error')
    expect(await run()).toEqual({ outcome: 'idle' }) // sekali per episode
    expect(send).toHaveBeenCalledTimes(1)

    await markConversationRead(db, (await conv(GROUP)).id)
    expect(await conv(GROUP)).toMatchObject({ unreadSince: null })
    expect(await run()).toEqual({ outcome: 'idle' })

    // Echo pesan pengingat tercatat sebagai 'forward' di grup tim, tanpa baris ganda.
    const team = await conv(TEAM)
    const fwd = await db.select().from(messages).where(eq(messages.conversationId, team.id))
    expect(fwd.filter((m) => m.source === 'forward')).toHaveLength(1)
    await ingestEvent(db, msgOut(TEAM, NOW, fwd.find((m) => m.source === 'forward')!.waMessageId!), opts)
    expect((await db.select().from(messages).where(eq(messages.source, 'forward'))).length).toBe(1)
    expect(await db.select().from(notificationForwards)).toHaveLength(1)
  })

  it('dibalas dari HP → tidak; auto-reply / pengingat bukan balasan → tetap', async () => {
    await ingestEvent(db, msgIn(CUST, min(9)), opts)
    await ingestEvent(db, msgOut(CUST, min(8)), opts)
    expect(await conv(CUST)).toMatchObject({ unreadSince: null, unreadCount: 0 })

    await ingestEvent(db, msgIn(GROUP, min(9)), opts)
    const g = await conv(GROUP)
    await recordOutgoingMessage(db, { conversationId: g.id, waMessageId: 'AR1', source: 'auto_reply', userId: null, type: 'text', body: 'di luar jam', at: min(8) })
    await recordOutgoingMessage(db, { conversationId: g.id, waMessageId: 'FW0', source: 'forward', userId: null, type: 'text', body: 'x', at: min(8) })
    expect((await conv(GROUP)).unreadSince).not.toBeNull()
    expect(await run()).toMatchObject({ outcome: 'sent', conversationIds: [g.id] })
  })

  it('grup tujuan: internal, tidak memicu pengingat / auto-reply, tidak di inbox default', async () => {
    const team = await conv(TEAM)
    expect(team).toMatchObject({ isInternal: true, unreadSince: null })
    const res = await ingestEvent(db, msgIn(TEAM, min(30), 'ok saya cek'), opts)
    expect(res.tasks.some((t) => t.type === 'autoReply')).toBe(false)
    expect(res.events.find((e) => e.type === 'message.created')).toMatchObject({ internal: true })
    expect((await conv(TEAM)).unreadSince).toBeNull()
    expect(await run()).toEqual({ outcome: 'idle' })
    expect((await listConversations(db, {})).items.map((c) => c.id)).not.toContain(team.id)
    expect((await listConversations(db, { filter: 'internal' })).items.map((c) => c.id)).toEqual([team.id])

    // Ganti tujuan: grup lama kembali biasa.
    await ingestEvent(db, msgIn(GROUP, min(1)), opts)
    await saveForwardSettings(db, { ...(await getForwardSettings(db)), targetChatId: GROUP })
    expect((await conv(TEAM)).isInternal).toBe(false)
    expect((await conv(GROUP)).isInternal).toBe(true)
    await expect(saveForwardSettings(db, { ...(await getForwardSettings(db)), targetChatId: CUST })).rejects.toMatchObject({ statusCode: 400 })
  })

  it('percakapan asal dipilih → hanya itu yang memicu; tujuan dibuang dari asal; kosong = semua', async () => {
    const OTHER = '6289000@c.us'
    await ingestEvent(db, msgIn(CUST, min(10)), opts)
    await ingestEvent(db, msgIn(GROUP, min(10)), opts)
    await ingestEvent(db, msgIn(OTHER, min(10)), opts)
    const saved = await saveForwardSettings(db, { ...(await getForwardSettings(db)), sourceChatIds: [GROUP, OTHER, GROUP, TEAM] })
    expect(saved.sourceChatIds).toEqual([GROUP, OTHER])
    const res = await run()
    expect(res).toMatchObject({ outcome: 'sent' })
    expect([...(res as { conversationIds: number[] }).conversationIds].sort()).toEqual([(await conv(GROUP)).id, (await conv(OTHER)).id].sort())
    expect((await conv(CUST)).forwardedAt).toBeNull()

    await saveForwardSettings(db, { ...(await getForwardSettings(db)), sourceChatIds: [] })
    expect(await run()).toMatchObject({ outcome: 'sent', conversationIds: [(await conv(CUST)).id] })
  })

  it('WhatsApp belum siap → tidak ada yang ditandai; setelah siap → terkirim', async () => {
    await ingestEvent(db, msgIn(CUST, min(10)), opts)
    ready = false
    expect(await run()).toEqual({ outcome: 'wa_not_ready' })
    expect((await conv(CUST)).forwardedAt).toBeNull()
    ready = true
    expect(await run()).toMatchObject({ outcome: 'sent' })
  })

  it('dua worker bersamaan → tiap percakapan tetap 1 pengingat', async () => {
    for (const c of [CUST, GROUP, '6289000@c.us']) await ingestEvent(db, msgIn(c, min(10)), opts)
    const [a, b] = await Promise.all([run(), run()])
    const ids = [a, b].flatMap((r) => ('conversationIds' in r ? r.conversationIds : []))
    expect(ids).toHaveLength(3)
    expect(new Set(ids).size).toBe(3)
    expect((await db.select().from(notificationForwards)).filter((f) => f.status === 'sent')).toHaveLength(3)
  })

  it('Sampah / pengingat dimatikan / episode > 24 jam / data lama tanpa unread_since → tidak', async () => {
    await ingestEvent(db, msgIn(CUST, min(10)), opts)
    const [u] = await db.insert(users).values({ name: 'A', username: 'a', role: 'admin', passwordHash: 'x' }).$returningId()
    await trashConversation(db, { conversationId: (await conv(CUST)).id, user: { id: u!.id, role: 'admin' } })
    await ingestEvent(db, msgIn(GROUP, min(10)), opts)
    await db.update(conversations).set({ forwardMode: 'off' }).where(eq(conversations.chatId, GROUP))
    await ingestEvent(db, msgIn('6289000@c.us', min(25 * 60)), opts)
    // Data lama: unread_count > 0 tanpa episode (sebelum fitur ada).
    await ingestEvent(db, msgIn('6287000@c.us', min(60)), opts)
    await db.update(conversations).set({ unreadSince: null }).where(eq(conversations.chatId, '6287000@c.us'))
    expect(await run()).toEqual({ outcome: 'idle' })
    expect(send).not.toHaveBeenCalled()
  })

  it('nonaktif secara default; kirim gagal → 1 kali coba lagi lalu berhenti', async () => {
    await db.delete(settings).where(eq(settings.key, 'forward'))
    expect((await getForwardSettings(db)).enabled).toBe(false)
    await ingestEvent(db, msgIn(CUST, min(10)), opts)
    expect(await run()).toEqual({ outcome: 'disabled' })

    await saveForwardSettings(db, { enabled: true, delayMinutes: 5, targetChatId: TEAM, businessHoursOnly: false, maxPerRun: 5, sourceChatIds: [] })
    send.mockRejectedValue(new Error('OpenWA 503'))
    expect(await run()).toMatchObject({ outcome: 'failed', error: 'OpenWA 503' })
    expect((await conv(CUST)).forwardedAt).toBeNull() // dilepas untuk 1 retry
    expect(await run()).toMatchObject({ outcome: 'failed' })
    expect((await conv(CUST)).forwardedAt).not.toBeNull() // berhenti
    expect(await run()).toEqual({ outcome: 'idle' })
    send.mockReset()
    send.mockImplementation(async () => ({ messageId: `FWD${++seq}`, timestamp: NOW.getTime() / 1000 }))
  })
})
