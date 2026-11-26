import { asc, eq } from 'drizzle-orm'
import type { NoteItem } from '../../shared/types/api'
import type { Db } from '../db/client'
import { notes, users } from '../db/schema'

export async function listNotes(db: Db, conversationId: number, id?: number): Promise<NoteItem[]> {
  const rows = await db
    .select({
      id: notes.id,
      conversationId: notes.conversationId,
      body: notes.body,
      createdAt: notes.createdAt,
      userId: users.id,
      userName: users.name,
    })
    .from(notes)
    .innerJoin(users, eq(users.id, notes.userId))
    .where(id ? eq(notes.id, id) : eq(notes.conversationId, conversationId))
    .orderBy(asc(notes.createdAt), asc(notes.id))
  return rows.map((r) => ({
    id: r.id,
    conversationId: r.conversationId,
    body: r.body,
    user: { id: r.userId, name: r.userName },
    createdAt: r.createdAt.toISOString(),
  }))
}
