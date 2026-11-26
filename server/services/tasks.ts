import { eq } from 'drizzle-orm'
import type { Db } from '../db/client'
import { conversations } from '../db/schema'
import { bus } from './bus'
import { maybeSendAutoReply } from './autoreply'
import type { IngestTask } from './ingest'
import { enqueueInboundAttachment } from './media'
import type { OpenwaClient } from './openwa'

// Satu percobaan ambil nama grup per 10 menit per grup, supaya OpenWA tidak dibanjiri request
// ketika grup ramai tapi nama belum bisa diambil.
const GROUP_TITLE_RETRY_MS = 10 * 60 * 1000
const lastGroupTitleAttempt = new Map<string, number>()

/** Menjalankan pekerjaan lanjutan dari ingest. Error dicatat, tidak dilempar. */
export async function runIngestTasks(
  db: Db,
  openwa: OpenwaClient,
  storageDir: string,
  tasks: IngestTask[],
): Promise<void> {
  for (const task of tasks) {
    try {
      if (task.type === 'downloadMedia') {
        await enqueueInboundAttachment({ db, openwa, storageDir }, task.attachmentId, task.inlineBase64)
        continue
      }
      if (task.type === 'autoReply') {
        await maybeSendAutoReply({ db, openwa }, task)
        continue
      }
      if (task.type === 'fetchGroupTitle') {
        const last = lastGroupTitleAttempt.get(task.chatId) ?? 0
        if (Date.now() - last < GROUP_TITLE_RETRY_MS) continue
        lastGroupTitleAttempt.set(task.chatId, Date.now())
        const info = await openwa.getGroupInfo(task.chatId)
        const name = info?.name?.trim()
        if (name) {
          await db
            .update(conversations)
            .set({ title: name.slice(0, 191) })
            .where(eq(conversations.id, task.conversationId))
          bus.publish({ type: 'conversation.updated', conversationId: task.conversationId })
        }
      }
    } catch (err) {
      console.warn(`[tasks] ${task.type} gagal:`, (err as Error).message)
    }
  }
}
