import { bus } from '../services/bus'
import type { ResolveResult } from '../services/resolve'
import { ResolveError } from '../services/resolve'

/** Siarkan hasil resolve/unresolve ke semua staff. */
export function publishResolve(res: ResolveResult, resolvedBy: { id: number; name: string } | null) {
  if (res.messageIds.length) {
    bus.publish({ type: 'messages.resolved', conversationId: res.conversationId, messageIds: res.messageIds, resolvedBy })
  }
  bus.publish({ type: 'conversation.updated', conversationId: res.conversationId })
  // Menyelesaikan pesan bisa membuat tiketnya ikut Selesai.
  if (res.messageIds.length || res.ticketIds?.length) bus.publish({ type: 'tickets.changed', conversationId: res.conversationId })
}

export function toResolveHttpError(err: unknown): never {
  if (err instanceof ResolveError) throw createError({ statusCode: err.statusCode, message: err.message })
  throw err
}
