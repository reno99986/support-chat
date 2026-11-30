import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { notDeleted } from '../../../db/soft-delete'
import { conversations } from '../../../db/schema'
import { bus } from '../../../services/bus'
import { listMessages } from '../../../services/conversations'
import { recordOutgoingMessage } from '../../../services/ingest'
import { describeOpenwaError } from '../../../services/openwa'

const bodySchema = z.object({
  text: z.string().max(4096).refine((t) => t.trim().length > 0, 'Pesan kosong'),
  quotedMessageId: z.string().max(191).optional(),
})

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const id = getIdParam(event)
  const { text, quotedMessageId } = await readBodyAs(event, bodySchema)
  const db = useDb()

  const [conv] = await db
    .select({ id: conversations.id, chatId: conversations.chatId })
    .from(conversations)
    .where(and(eq(conversations.id, id), notDeleted(conversations)))
    .limit(1)
  if (!conv) throw createError({ statusCode: 404, message: 'Percakapan tidak ditemukan' })

  let sent
  try {
    sent = await useOpenwa().sendText({ chatId: conv.chatId, text, quotedMessageId })
  } catch (err) {
    const { statusCode, message } = describeOpenwaError(err)
    console.warn('[send] gagal kirim teks:', (err as Error).message)
    throw createError({ statusCode, message })
  }
  if (!sent?.messageId) throw createError({ statusCode: 502, message: 'OpenWA tidak mengembalikan ID pesan' })

  const msg = await recordOutgoingMessage(db, {
    conversationId: conv.id,
    waMessageId: sent.messageId,
    source: 'staff',
    userId: user.id,
    type: 'text',
    body: text,
    quotedWaMessageId: quotedMessageId,
    at: sent.timestamp ? new Date(sent.timestamp * 1000) : new Date(),
  })

  bus.publish({ type: msg.created ? 'message.created' : 'message.updated', conversationId: conv.id, messageId: msg.id, direction: 'out' })
  bus.publish({ type: 'conversation.updated', conversationId: conv.id })

  const { items } = await listMessages(db, conv.id, { ids: [msg.id] })
  return items[0]
})
