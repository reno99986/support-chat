import { eq } from 'drizzle-orm'
import type { Db } from '../db/client'
import { conversations } from '../db/schema'

export async function conversationIdByChat(db: Db, chatId: string): Promise<number | null> {
  const [row] = await db.select({ id: conversations.id }).from(conversations).where(eq(conversations.chatId, chatId)).limit(1)
  return row?.id ?? null
}
