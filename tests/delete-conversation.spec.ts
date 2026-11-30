import { eq } from 'drizzle-orm'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../server/db/client'
import { attachments, contacts, conversations, messages, notes, users } from '../server/db/schema'
import { deleteConversation } from '../server/services/delete-conversation'
import { ingestEvent, type WebhookEnvelope } from '../server/services/ingest'
import { hasTestDb, setupTestDb, truncateAll } from './helpers/db'

const opts = { features: { groups: true } }
let t = 1_795_000_000
const incoming = (id: string, chatId: string): WebhookEnvelope => ({
  event: 'message.received',
  sessionId: 's',
  data: { id, chatId, from: chatId, body: `pesan ${id}`, type: 'text', timestamp: t++, fromMe: false },
})

describe.skipIf(!hasTestDb)('hapus percakapan', () => {
  let db: Db
  let close: () => Promise<void>
  let storageDir: string

  beforeAll(async () => {
    ;({ db, close } = await setupTestDb())
    storageDir = await mkdtemp(join(tmpdir(), 'sc-del-'))
  })
  afterAll(async () => {
    await close()
    await rm(storageDir, { recursive: true, force: true })
  })
  beforeEach(() => truncateAll(db))

  it('menghapus pesan, lampiran + file, dan catatan; percakapan lain tidak tersentuh', async () => {
    await ingestEvent(db, incoming('D1', '6281000@c.us'), opts)
    await ingestEvent(db, incoming('D2', '6281000@c.us'), opts)
    await ingestEvent(db, incoming('K1', '6282000@c.us'), opts)
    const [target] = await db.select().from(conversations).where(eq(conversations.chatId, '6281000@c.us'))
    const [d1] = await db.select().from(messages).where(eq(messages.waMessageId, 'D1'))
    await mkdir(join(storageDir, '2026'), { recursive: true })
    await writeFile(join(storageDir, '2026', 'a.jpg'), 'x')
    await db.insert(attachments).values({ messageId: d1!.id, mimetype: 'image/jpeg', storagePath: '2026/a.jpg', status: 'stored' })
    const [u] = await db.insert(users).values({ name: 'A', username: 'a', role: 'admin', passwordHash: 'x' }).$returningId()
    await db.insert(notes).values({ conversationId: target!.id, userId: u!.id, body: 'catatan' })

    const res = await deleteConversation(db, { conversationId: target!.id, storageDir })
    expect(res).toEqual({ deleted: true, files: 1 })
    expect(existsSync(join(storageDir, '2026', 'a.jpg'))).toBe(false)
    expect(await db.select().from(conversations).where(eq(conversations.id, target!.id))).toHaveLength(0)
    expect(await db.select().from(messages).where(eq(messages.conversationId, target!.id))).toHaveLength(0)
    expect(await db.select().from(attachments)).toHaveLength(0)
    expect(await db.select().from(notes)).toHaveLength(0)
    // Kontak tetap ada; percakapan lain utuh.
    expect((await db.select().from(contacts)).length).toBe(2)
    expect(await db.select().from(messages)).toHaveLength(1)

    // Pesan baru dari nomor yang sama membuat percakapan baru.
    await ingestEvent(db, incoming('D3', '6281000@c.us'), opts)
    const [fresh] = await db.select().from(conversations).where(eq(conversations.chatId, '6281000@c.us'))
    expect(fresh!.id).not.toBe(target!.id)
    expect(fresh!.openCount).toBe(1)
  })

  it('id tidak ada → deleted=false', async () => {
    expect(await deleteConversation(db, { conversationId: 999, storageDir })).toEqual({ deleted: false, files: 0 })
  })
})
