/**
 * Hapus percakapan dari SupportChat (admin). Pesan, lampiran, dan catatan ikut terhapus lewat
 * FK `ON DELETE CASCADE`; file lampiran di disk dihapus setelah transaksi selesai.
 *
 * Chat di WhatsApp tidak ikut terhapus. Kalau pelanggan mengirim pesan lagi, percakapan baru dibuat.
 */
import { unlink } from 'node:fs/promises'
import { and, eq, isNotNull } from 'drizzle-orm'
import type { Db } from '../db/client'
import { attachments, conversations, messages } from '../db/schema'
import { resolveStoredPath } from '../lib/storage'

export async function deleteConversation(
  db: Db,
  input: { conversationId: number; storageDir: string },
): Promise<{ deleted: boolean; files: number }> {
  const paths = await db.transaction(async (tx) => {
    const [c] = await tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.id, input.conversationId))
      .for('update')
      .limit(1)
    if (!c) return null
    const rows = await tx
      .select({ path: attachments.storagePath })
      .from(attachments)
      .innerJoin(messages, eq(messages.id, attachments.messageId))
      .where(and(eq(messages.conversationId, c.id), isNotNull(attachments.storagePath)))
    await tx.delete(conversations).where(eq(conversations.id, c.id))
    return rows.map((r) => r.path!).filter(Boolean)
  })
  if (!paths) return { deleted: false, files: 0 }

  let files = 0
  for (const p of paths) {
    try {
      await unlink(resolveStoredPath(input.storageDir, p))
      files++
    } catch {
      // File sudah tidak ada / path di luar storage: abaikan, baris DB-nya sudah terhapus.
    }
  }
  return { deleted: true, files }
}
