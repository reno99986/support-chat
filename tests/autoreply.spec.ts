import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { BusinessHours } from '../shared/types/api'
import type { Db } from '../server/db/client'
import { contacts, conversations, messages } from '../server/db/schema'
import {
  isWithinBusinessHours,
  localTime,
  maybeSendAutoReply,
  nextOpening,
  renderAutoReply,
} from '../server/services/autoreply'
import { ingestEvent } from '../server/services/ingest'
import type { OpenwaClient } from '../server/services/openwa'
import { DEFAULT_BUSINESS_HOURS, getAdminSettings, saveAdminSettings } from '../server/services/settings'
import { hasTestDb, setupTestDb, truncateAll } from './helpers/db'

const hours: BusinessHours = DEFAULT_BUSINESS_HOURS // Asia/Jakarta (UTC+7), Sen–Jum 08–17, Sab 08–12
// 2026-11-23 adalah hari Senin.
const wib = (iso: string) => new Date(`${iso}+07:00`)

describe('business hours', () => {
  it('reads weekday and minutes in the configured timezone', () => {
    expect(localTime('Asia/Jakarta', new Date('2026-11-22T23:30:00Z'))).toEqual({ day: 'mon', minutes: 6 * 60 + 30 })
  })

  it('knows when the office is open', () => {
    expect(isWithinBusinessHours(hours, wib('2026-11-23T08:00:00'))).toBe(true)
    expect(isWithinBusinessHours(hours, wib('2026-11-23T16:59:00'))).toBe(true)
    expect(isWithinBusinessHours(hours, wib('2026-11-23T17:00:00'))).toBe(false)
    expect(isWithinBusinessHours(hours, wib('2026-11-23T07:59:00'))).toBe(false)
    expect(isWithinBusinessHours(hours, wib('2026-11-28T11:00:00'))).toBe(true) // Sabtu
    expect(isWithinBusinessHours(hours, wib('2026-11-28T13:00:00'))).toBe(false)
    expect(isWithinBusinessHours(hours, wib('2026-11-29T10:00:00'))).toBe(false) // Minggu
  })

  it('describes the next opening', () => {
    expect(nextOpening(hours, wib('2026-11-23T06:00:00'))).toBe('hari ini pukul 08:00')
    expect(nextOpening(hours, wib('2026-11-23T20:00:00'))).toBe('besok pukul 08:00')
    expect(nextOpening(hours, wib('2026-11-28T13:00:00'))).toBe('Senin pukul 08:00') // Sabtu sore → Senin
    const split: BusinessHours = { ...hours, days: { ...hours.days, mon: [{ start: '13:00', end: '17:00' }, { start: '08:00', end: '12:00' }] } }
    expect(nextOpening(split, wib('2026-11-23T12:30:00'))).toBe('hari ini pukul 13:00')
    const closed: BusinessHours = { ...hours, days: { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] } }
    expect(nextOpening(closed, wib('2026-11-23T12:30:00'))).toBeNull()
  })

  it('fills placeholders', () => {
    expect(renderAutoReply('Halo {nama}, buka {jam_buka}. {nama}!', { nama: 'Ani', jam_buka: 'besok pukul 08:00' })).toBe(
      'Halo Ani, buka besok pukul 08:00. Ani!',
    )
  })
})

describe.skipIf(!hasTestDb)('auto-reply delivery', () => {
  let db: Db
  let close: () => Promise<void>
  beforeAll(async () => {
    ;({ db, close } = await setupTestDb())
  })
  afterAll(async () => close?.())
  beforeEach(async () => truncateAll(db))

  const night = wib('2026-11-23T21:00:00')
  let sent: { chatId: string; text: string }[] = []
  let fail = false
  const openwa = {
    sendText: async (input: { chatId: string; text: string }) => {
      if (fail) throw new Error('boom')
      sent.push(input)
      return { messageId: `AR_${sent.length}`, timestamp: Math.floor(night.getTime() / 1000) }
    },
  } as unknown as OpenwaClient

  async function enable(patch: Partial<{ includeGroups: boolean; cooldownHours: number }> = {}) {
    const s = await getAdminSettings(db)
    s.features.auto_reply = true
    Object.assign(s.autoReply, patch)
    await saveAdminSettings(db, s)
  }

  async function makeConversation(type: 'individual' | 'group' = 'individual') {
    const chatId = type === 'group' ? '120363@g.us' : '628111@c.us'
    const [c] = await db.insert(contacts).values({ waId: chatId, pushName: 'Budi', displayName: type === 'group' ? null : 'Pak Budi' }).$returningId()
    const [conv] = await db
      .insert(conversations)
      .values({ chatId, type, contactId: type === 'group' ? null : c!.id })
      .$returningId()
    return conv!.id
  }

  beforeEach(() => {
    sent = []
    fail = false
  })

  it('sends once per cooldown, outside business hours only', async () => {
    await enable({ cooldownHours: 12 })
    const id = await makeConversation()
    const at = (d: Date) => ({ db, openwa, now: () => d })

    expect(await maybeSendAutoReply(at(wib('2026-11-23T10:00:00')), { conversationId: id, messageAt: wib('2026-11-23T10:00:00') })).toBe('in_hours')
    expect(await maybeSendAutoReply(at(night), { conversationId: id, messageAt: night })).toBe('sent')
    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).toContain('Halo Pak Budi')
    expect(sent[0]!.text).toContain('besok pukul 08:00')

    const later = new Date(night.getTime() + 3600_000)
    expect(await maybeSendAutoReply(at(later), { conversationId: id, messageAt: later })).toBe('cooldown')

    const [row] = await db.select().from(messages).where(eq(messages.conversationId, id))
    expect(row).toMatchObject({ source: 'auto_reply', userId: null, direction: 'out', waMessageId: 'AR_1' })

    const nextNight = new Date(night.getTime() + 24 * 3600_000)
    expect(await maybeSendAutoReply(at(nextNight), { conversationId: id, messageAt: nextNight })).toBe('sent')
  })

  it('claims the cooldown atomically under concurrent webhooks', async () => {
    await enable()
    const id = await makeConversation()
    const results = await Promise.all(
      [1, 2, 3].map(() => maybeSendAutoReply({ db, openwa, now: () => night }, { conversationId: id, messageAt: night })),
    )
    expect(results.filter((r) => r === 'sent')).toHaveLength(1)
    expect(sent).toHaveLength(1)
  })

  it('releases the claim when sending fails', async () => {
    await enable()
    const id = await makeConversation()
    fail = true
    expect(await maybeSendAutoReply({ db, openwa, now: () => night }, { conversationId: id, messageAt: night })).toBe('failed')
    const [conv] = await db.select().from(conversations).where(eq(conversations.id, id))
    expect(conv!.autoReplySentAt).toBeNull()
    fail = false
    expect(await maybeSendAutoReply({ db, openwa, now: () => night }, { conversationId: id, messageAt: night })).toBe('sent')
  })

  it('respects the feature flag, group option and message age', async () => {
    const id = await makeConversation('group')
    const deps = { db, openwa, now: () => night }
    expect(await maybeSendAutoReply(deps, { conversationId: id, messageAt: night })).toBe('disabled')
    await enable()
    expect(await maybeSendAutoReply(deps, { conversationId: id, messageAt: night })).toBe('group')
    await enable({ includeGroups: true })
    const old = new Date(night.getTime() - 3600_000)
    expect(await maybeSendAutoReply(deps, { conversationId: id, messageAt: old })).toBe('stale')
    expect(await maybeSendAutoReply(deps, { conversationId: id, messageAt: night, senderName: 'Sari' })).toBe('sent')
    expect(sent[0]!.text).toContain('Halo Sari')
  })

  it('ingest schedules auto-reply only for new incoming messages when enabled', async () => {
    const envelope = (id: string, fromMe = false) => ({
      event: fromMe ? 'message.sent' : 'message.received',
      sessionId: 's',
      data: { id, chatId: '628222@c.us', from: '628222@c.us', fromMe, body: 'hi', timestamp: 1_700_000_000 },
    })
    const on = { features: { groups: true, auto_reply: true } }
    const r1 = await ingestEvent(db, envelope('A'), on)
    expect(r1.tasks).toEqual([expect.objectContaining({ type: 'autoReply' })])
    expect(r1.events[0]).toMatchObject({ type: 'message.created', direction: 'in' })
    expect((await ingestEvent(db, envelope('A'), on)).tasks).toEqual([]) // duplikat
    expect((await ingestEvent(db, envelope('B', true), on)).tasks).toEqual([]) // keluar
    expect((await ingestEvent(db, envelope('C'), { features: { groups: true, auto_reply: false } })).tasks).toEqual([])
  })
})
