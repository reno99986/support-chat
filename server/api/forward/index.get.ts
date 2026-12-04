import { and, desc, eq } from 'drizzle-orm'
import type { ForwardAdminResponse } from '../../../shared/types/api'
import { contacts, conversations, notificationForwards } from '../../db/schema'
import { notDeleted } from '../../db/soft-delete'
import { getForwardSettings } from '../../services/forward'

/** Pengaturan pengingat + pilihan grup tujuan + riwayat terbaru (admin). */
export default defineEventHandler(async (event): Promise<ForwardAdminResponse> => {
  await requireAdmin(event)
  const db = useDb()
  const groups = await db
    .select({ id: conversations.id, chatId: conversations.chatId, title: conversations.title, isInternal: conversations.isInternal })
    .from(conversations)
    .where(and(eq(conversations.type, 'group'), notDeleted(conversations)))
    .orderBy(desc(conversations.isInternal), desc(conversations.lastMessageAt))
    .limit(200)
  const recent = await db
    .select({
      id: notificationForwards.id,
      conversationId: notificationForwards.conversationId,
      status: notificationForwards.status,
      error: notificationForwards.error,
      at: notificationForwards.createdAt,
      type: conversations.type,
      title: conversations.title,
      chatId: conversations.chatId,
      displayName: contacts.displayName,
      pushName: contacts.pushName,
    })
    .from(notificationForwards)
    .innerJoin(conversations, eq(conversations.id, notificationForwards.conversationId))
    .leftJoin(contacts, eq(contacts.id, conversations.contactId))
    .orderBy(desc(notificationForwards.id))
    .limit(20)
  return {
    settings: await getForwardSettings(db),
    targets: groups.map((g) => ({ conversationId: g.id, chatId: g.chatId, title: g.title ?? g.chatId, isInternal: g.isInternal })),
    appUrlConfigured: !!useRuntimeConfig().public.appUrl,
    recent: recent.map((r) => ({
      id: r.id,
      conversationId: r.conversationId,
      conversationTitle: (r.type === 'group' ? r.title : (r.displayName ?? r.pushName ?? r.title)) ?? r.chatId,
      status: r.status,
      error: r.error,
      at: r.at.toISOString(),
    })),
  }
})
