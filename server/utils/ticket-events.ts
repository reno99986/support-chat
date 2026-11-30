import type { TicketMutationResponse } from '../../shared/types/api'
import { bus } from '../services/bus'
import { getConversation } from '../services/conversations'
import { getTicket, type TicketMutation } from '../services/tickets'

/** Siarkan perubahan tiket + pesan terkait, lalu kembalikan respons standar. */
export async function respondTicketMutation(res: TicketMutation): Promise<TicketMutationResponse> {
  const db = useDb()
  if (res.messageIds.length) {
    bus.publish({ type: 'messages.resolved', conversationId: res.conversationId, messageIds: res.messageIds, resolvedBy: null })
  }
  bus.publish({ type: 'conversation.updated', conversationId: res.conversationId })
  bus.publish({ type: 'tickets.changed', conversationId: res.conversationId, ticketId: res.ticketId })
  const ticket = await getTicket(db, res.ticketId)
  if (!ticket) throw createError({ statusCode: 404, message: 'Tiket tidak ditemukan' })
  return { ticket, messageIds: res.messageIds, skipped: res.skipped, conversation: await getConversation(db, res.conversationId) }
}
