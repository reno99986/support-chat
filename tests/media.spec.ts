import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../server/db/client'
import { attachments } from '../server/db/schema'
import { resolveStoredPath } from '../server/lib/storage'
import { ingestEvent } from '../server/services/ingest'
import { processInboundAttachment } from '../server/services/media'
import type { OpenwaClient } from '../server/services/openwa'
import { hasTestDb, setupTestDb, truncateAll } from './helpers/db'

const CUSTOMER = '6281111@c.us'

describe.skipIf(!hasTestDb)('processInboundAttachment', () => {
  let db: Db
  let close: () => Promise<void>
  let storageDir: string

  beforeAll(async () => {
    ;({ db, close } = await setupTestDb())
    storageDir = await mkdtemp(join(tmpdir(), 'sc-media-'))
  })
  afterAll(async () => {
    await close?.()
    await rm(storageDir, { recursive: true, force: true })
  })
  beforeEach(async () => truncateAll(db))

  async function imageMessage(media: Record<string, unknown>) {
    const res = await ingestEvent(
      db,
      {
        event: 'message.received',
        sessionId: 's',
        data: { id: 'IMG', chatId: CUSTOMER, from: CUSTOMER, fromMe: false, type: 'image', hasMedia: true, timestamp: 1_790_000_000, media },
      },
      { features: { groups: true } },
    )
    const task = res.tasks.find((t) => t.type === 'downloadMedia')
    if (task?.type !== 'downloadMedia') throw new Error('no download task')
    return task
  }

  const openwa = (download: OpenwaClient['downloadMedia']) => ({ downloadMedia: download }) as unknown as OpenwaClient

  it('stores inline base64 without calling OpenWA', async () => {
    const task = await imageMessage({ mimetype: 'image/jpeg', data: Buffer.from('inline-bytes').toString('base64') })
    expect(task.inlineBase64).toBeDefined()
    const status = await processInboundAttachment(
      { db, storageDir, openwa: openwa(() => Promise.reject(new Error('should not be called'))) },
      task.attachmentId,
      task.inlineBase64,
    )
    expect(status).toBe('stored')
    const [att] = await db.select().from(attachments)
    expect(att).toMatchObject({ status: 'stored', sizeBytes: 12 })
    expect(await readFile(resolveStoredPath(storageDir, att!.storagePath!), 'utf8')).toBe('inline-bytes')
  })

  it('downloads omitted media from OpenWA', async () => {
    const task = await imageMessage({ mimetype: 'image/jpeg', omitted: true, sizeBytes: 5_000_000 })
    expect(task.inlineBase64).toBeUndefined()
    let asked: string[] = []
    const status = await processInboundAttachment(
      {
        db,
        storageDir,
        openwa: openwa(async (chatId, messageId) => {
          asked = [chatId, messageId]
          return Buffer.from('big-file')
        }),
      },
      task.attachmentId,
    )
    expect(status).toBe('stored')
    expect(asked).toEqual([CUSTOMER, 'IMG'])
  })

  it('marks 404 as too_large and other errors as failed, and skips stored ones', async () => {
    const task = await imageMessage({ mimetype: 'image/jpeg', omitted: true })
    const notFound = Object.assign(new Error('Not Found'), { status: 404 })
    expect(await processInboundAttachment({ db, storageDir, openwa: openwa(() => Promise.reject(notFound)) }, task.attachmentId)).toBe('too_large')

    await db.update(attachments).set({ status: 'pending' }).where(eq(attachments.id, task.attachmentId))
    expect(
      await processInboundAttachment({ db, storageDir, openwa: openwa(() => Promise.reject(new Error('ECONNRESET'))) }, task.attachmentId),
    ).toBe('failed')
    const [att] = await db.select().from(attachments)
    expect(att!.error).toBe('ECONNRESET')

    await processInboundAttachment({ db, storageDir, openwa: openwa(async () => Buffer.from('ok')) }, task.attachmentId)
    expect(await processInboundAttachment({ db, storageDir, openwa: openwa(async () => Buffer.from('x')) }, task.attachmentId)).toBe('skipped')
  })
})

describe.skipIf(!hasTestDb)('processInboundAttachment race', () => {
  let db: Db
  let close: () => Promise<void>
  let storageDir: string
  beforeAll(async () => {
    ;({ db, close } = await setupTestDb())
    storageDir = await mkdtemp(join(tmpdir(), 'sc-media-race-'))
  })
  afterAll(async () => {
    await close?.()
    await rm(storageDir, { recursive: true, force: true })
  })
  beforeEach(async () => truncateAll(db))

  it('does not overwrite a file stored while the download was in flight', async () => {
    const res = await ingestEvent(
      db,
      {
        event: 'message.sent',
        sessionId: 's',
        data: { id: 'OUT', chatId: CUSTOMER, fromMe: true, type: 'document', hasMedia: true, timestamp: 1_790_000_000, media: { mimetype: 'application/pdf', omitted: true } },
      },
      { features: { groups: true } },
    )
    const task = res.tasks.find((t) => t.type === 'downloadMedia')
    if (task?.type !== 'downloadMedia') throw new Error('no task')

    const status = await processInboundAttachment(
      {
        db,
        storageDir,
        openwa: {
          downloadMedia: async () => {
            // Upload staff selesai duluan dan menandai lampiran sebagai stored.
            await db
              .update(attachments)
              .set({ status: 'stored', storagePath: 'staff.pdf', sizeBytes: 3 })
              .where(eq(attachments.id, task.attachmentId))
            return Buffer.from('openwa-copy')
          },
        } as unknown as OpenwaClient,
      },
      task.attachmentId,
    )
    expect(status).toBe('skipped')
    const [att] = await db.select().from(attachments)
    expect(att).toMatchObject({ storagePath: 'staff.pdf', sizeBytes: 3 })
  })
})
