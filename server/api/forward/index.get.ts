import { and, desc, eq, inArray } from 'drizzle-orm'
import type { ForwardAdminResponse } from '../../../shared/types/api'
import { contacts, conversations, notificationForwards } from '../../db/schema'
import { notDeleted } from '../../db/soft-delete'
import { getForwardSettings } from '../../services/forward'

/** Pengaturan pengingat + pilihan grup tujuan + riwayat terbaru (admin). */
export default defineEventHandler(async (event): Promise<ForwardAdminResponse> => {
  await requireAdmin(event)
  const db = useDb()
  const settings = await getForwardSettings(db)
  // Pilihan percakapan asal: yang aktif terbaru + yang sudah terpilih (walau lama / di luar batas).
  const sourceRows = await db
    .select({
      id: conversations.id,
      chatId: conversations.chatId,
      type: conversations.type,
      title: conversations.title,
      displayName: contacts.displayName,
      pushName: contacts.pushName,
      phone: contacts.phone,
    })
    .from(conversations)
    .leftJoin(contacts, eq(contacts.id, conversations.contactId))
    .where(and(notDeleted(conversations), eq(conversations.isInternal, false)))
    .orderBy(desc(conversations.lastMessageAt))
    .limit(500)
  const selected = settings.sourceChatIds.length
    ? await db
        .select({
          id: conversations.id,
          chatId: conversations.chatId,
          type: conversations.type,
          title: conversations.title,
          displayName: contacts.displayName,
          pushName: contacts.pushName,
          phone: contacts.phone,
        })
        .from(conversations)
        .leftJoin(contacts, eq(contacts.id, conversations.contactId))
        .where(inArray(conversations.chatId, settings.sourceChatIds))
    : []
  const sourceMap = new Map([...selected, ...sourceRows].map((r) => [r.chatId, r]))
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
    settings,
    sources: [...sourceMap.values()].map((r) => ({
      conversationId: r.id,
      chatId: r.chatId,
      type: r.type,
      title:
        (r.type === 'group' ? r.title : (r.displayName ?? r.pushName ?? (r.phone ? `+${r.phone}` : null) ?? r.title)) ?? r.chatId,
    })),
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
