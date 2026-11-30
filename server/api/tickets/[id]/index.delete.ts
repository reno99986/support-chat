import { bus } from '../../../services/bus'
import { deleteTicket } from '../../../services/tickets'

/** Hapus tiket (admin). Pesan-pesannya tetap ada. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const res = await deleteTicket(useDb(), getIdParam(event))
  if (!res) throw createError({ statusCode: 404, message: 'Tiket tidak ditemukan' })
  if (res.messageIds.length) {
    bus.publish({ type: 'messages.resolved', conversationId: res.conversationId, messageIds: res.messageIds, resolvedBy: null })
  }
  bus.publish({ type: 'conversation.updated', conversationId: res.conversationId })
  bus.publish({ type: 'tickets.changed', conversationId: res.conversationId, ticketId: res.ticketId })
  return { ok: true }
})
