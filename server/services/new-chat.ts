/**
 * Memulai percakapan baru ke nomor yang belum pernah chat (tombol "Chat baru").
 *
 * Nomor dicek dulu ke OpenWA (`contacts/check`), lalu percakapan dibuat dengan chat ID kanonis
 * dari WhatsApp. Kalau percakapan untuk nomor itu sudah ada, percakapan lama yang dibuka.
 * Pesan pertama dikirim staff lewat composer seperti biasa.
 */
import { and, eq, isNull } from 'drizzle-orm'
import type { Db } from '../db/client'
import { contacts, conversations } from '../db/schema'
import { findOrCreateConversation, phoneFromWaId, upsertContact } from './ingest'
import type { OpenwaClient } from './openwa'

/**
 * Normalisasi nomor bebas ke format internasional tanpa `+` (default Indonesia):
 * `0812-3456-7890` → `6281234567890`, `+62 812…` → `62812…`, `812…` → `62812…`.
 */
export function normalizePhone(input: string): string | null {
  let digits = input.replace(/\D/g, '')
  if (digits.startsWith('00')) digits = digits.slice(2)
  else if (digits.startsWith('0')) digits = `62${digits.slice(1)}`
  else if (digits.startsWith('8')) digits = `62${digits}`
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null
}

export class NewChatError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message)
  }
}

export async function startConversation(
  deps: { db: Db; openwa: OpenwaClient },
  input: { phone: string; name?: string | null },
): Promise<{ id: number; created: boolean; restored: boolean }> {
  const phone = normalizePhone(input.phone)
  if (!phone) throw new NewChatError(400, 'Nomor tidak valid. Contoh: 0812xxxx atau +62812xxxx')

  const check = await deps.openwa.checkNumber(phone)
  const chatId = check?.exists ? check.whatsappId : null
  if (!chatId) throw new NewChatError(404, `Nomor +${phone} tidak terdaftar di WhatsApp`)
  if (chatId.endsWith('@g.us')) throw new NewChatError(400, 'Nomor tidak valid')

  const name = input.name?.trim().slice(0, 191) || null
  return deps.db.transaction(async (tx) => {
    const contactId = await upsertContact(tx, chatId, { phone: phoneFromWaId(chatId) ?? phone })
    // Nama dari staff hanya mengisi nama tampilan yang masih kosong; tidak menimpa yang sudah diatur.
    if (name) {
      await tx
        .update(contacts)
        .set({ displayName: name })
        .where(and(eq(contacts.id, contactId), isNull(contacts.displayName)))
    }
    const conv = await findOrCreateConversation(tx, chatId, {
      type: 'individual',
      contactId,
      lastMessageAt: new Date(),
    })
    // Staff sengaja membuka chat ke nomor ini lagi: percakapan di Sampah dipulihkan.
    if (conv.deletedAt) {
      await tx.update(conversations).set({ deletedAt: null, deletedByUserId: null }).where(eq(conversations.id, conv.id))
    }
    return { id: conv.id, created: conv.created, restored: !!conv.deletedAt }
  })
}
