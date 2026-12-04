import { EventEmitter } from 'node:events'
import type { Features, PresenceUser } from '../../shared/types/api'

/** Event realtime yang dikirim ke browser lewat SSE (SPEC §6). */
export type BusEvent =
  /** internal = grup internal (tujuan pengingat): tidak memicu notifikasi staff. */
  | { type: 'message.created'; conversationId: number; messageId: number; direction?: 'in' | 'out'; internal?: boolean }
  | { type: 'message.updated'; conversationId: number; messageId: number; direction?: 'in' | 'out' }
  | { type: 'conversation.updated'; conversationId: number }
  /** Percakapan masuk Sampah (atau dihapus permanen). */
  | { type: 'conversation.deleted'; conversationId: number; permanent?: boolean }
  /** Dipulihkan dari Sampah; auto = karena ada pesan baru. */
  | { type: 'conversation.restored'; conversationId: number; auto?: boolean }
  | { type: 'message.trashed'; conversationId: number; messageIds: number[] }
  | { type: 'message.restored'; conversationId: number; messageIds: number[] }
  /** Tiket di percakapan ini berubah (dibuat, diubah, dihapus, atau auto-selesai). */
  | { type: 'tickets.changed'; conversationId: number; ticketId?: number }
  | { type: 'wa.status'; status: string; reason?: string }
  | { type: 'presence'; conversationId: number; users: PresenceUser[] }
  | { type: 'settings.updated'; features: Features; uploadMaxMb: number }
  | { type: 'notes.changed'; conversationId: number }
  | { type: 'canned.changed' }
  | {
      type: 'messages.resolved'
      conversationId: number
      messageIds: number[]
      /** null = resolve dibatalkan */
      resolvedBy: { id: number; name: string } | null
    }

const emitter = new EventEmitter()
emitter.setMaxListeners(0)

export const bus = {
  publish(event: BusEvent) {
    emitter.emit('event', event)
  },
  subscribe(listener: (event: BusEvent) => void): () => void {
    emitter.on('event', listener)
    return () => emitter.off('event', listener)
  },
}
