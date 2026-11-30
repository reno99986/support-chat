import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../server/db/client'
import { contacts, conversations } from '../server/db/schema'
import { NewChatError, normalizePhone, startConversation } from '../server/services/new-chat'
import type { OpenwaClient } from '../server/services/openwa'
import { hasTestDb, setupTestDb, truncateAll } from './helpers/db'

describe('normalizePhone', () => {
  it.each([
    ['0812-3456-7890', '6281234567890'],
    ['+62 812 3456 7890', '6281234567890'],
    ['81234567890', '6281234567890'],
    ['6281234567890', '6281234567890'],
    ['0065 9123 4567', '6591234567'],
  ])('%s → %s', (input, out) => expect(normalizePhone(input)).toBe(out))

  it.each(['', 'abc', '0812', '+62 812 3456 7890 1234 5'])('menolak %s', (input) =>
    expect(normalizePhone(input)).toBeNull(),
  )
})

describe.skipIf(!hasTestDb)('startConversation', () => {
  let db: Db
  let close: () => Promise<void>
  const registered = new Set(['6281234567890'])
  const openwa = {
    checkNumber: async (n: string) => ({
      number: n,
      exists: registered.has(n),
      whatsappId: registered.has(n) ? `${n}@c.us` : null,
    }),
  } as unknown as OpenwaClient

  beforeAll(async () => {
    ;({ db, close } = await setupTestDb())
  })
  afterAll(() => close())
  beforeEach(() => truncateAll(db))

  it('membuat percakapan + kontak dengan nama tampilan', async () => {
    const res = await startConversation({ db, openwa }, { phone: '0812 3456 7890', name: 'Budi' })
    expect(res.created).toBe(true)
    const [conv] = await db.select().from(conversations).where(eq(conversations.id, res.id))
    expect(conv).toMatchObject({ chatId: '6281234567890@c.us', type: 'individual', status: 'open' })
    const [contact] = await db.select().from(contacts).where(eq(contacts.id, conv!.contactId!))
    expect(contact).toMatchObject({ phone: '6281234567890', displayName: 'Budi' })
  })

  it('membuka percakapan lama dan tidak menimpa nama tampilan', async () => {
    const first = await startConversation({ db, openwa }, { phone: '081234567890', name: 'Budi' })
    const again = await startConversation({ db, openwa }, { phone: '+6281234567890', name: 'Lain' })
    expect(again).toEqual({ id: first.id, created: false, restored: false })
    const [contact] = await db.select().from(contacts)
    expect(contact!.displayName).toBe('Budi')
  })

  it('menolak nomor tidak valid / tidak terdaftar', async () => {
    await expect(startConversation({ db, openwa }, { phone: '123' })).rejects.toMatchObject({ statusCode: 400 })
    await expect(startConversation({ db, openwa }, { phone: '089999999999' })).rejects.toBeInstanceOf(NewChatError)
    expect(await db.select().from(conversations)).toHaveLength(0)
  })
})
