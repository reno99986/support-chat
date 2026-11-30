import { bus } from '../services/bus'
import type { TrashMessagesResult } from '../services/trash'

/** Siarkan buang/pulihkan pesan: bubble, ringkasan percakapan, dan tiket (jumlah pesan) ikut berubah. */
export function publishTrash(type: 'message.trashed' | 'message.restored', res: TrashMessagesResult) {
  bus.publish({ type, conversationId: res.conversationId, messageIds: res.messageIds })
  bus.publish({ type: 'conversation.updated', conversationId: res.conversationId })
  bus.publish({ type: 'tickets.changed', conversationId: res.conversationId })
}
