import { EventEmitter } from 'node:events'
import type { Features, PresenceUser } from '../../shared/types/api'

/** Event realtime yang dikirim ke browser lewat SSE (SPEC §6). */
export type BusEvent =
  | { type: 'message.created'; conversationId: number; messageId: number }
  | { type: 'message.updated'; conversationId: number; messageId: number }
  | { type: 'conversation.updated'; conversationId: number }
  | { type: 'wa.status'; status: string; reason?: string }
  | { type: 'presence'; conversationId: number; users: PresenceUser[] }
  | { type: 'settings.updated'; features: Features; uploadMaxMb: number }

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
