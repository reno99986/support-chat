import type { PresenceState, PresenceUser } from '../../shared/types/api'

interface Entry extends PresenceUser {
  expiresAt: number
}

/**
 * Siapa sedang melihat / mengetik di percakapan mana (SPEC §3.1, pengganti claim).
 * Disimpan di memori; klien mengirim heartbeat tiap 5 detik, entri kedaluwarsa setelah `ttlMs`.
 */
export function createPresenceStore(ttlMs = 15_000, now: () => number = Date.now) {
  const byConversation = new Map<number, Map<number, Entry>>()

  const list = (conversationId: number): PresenceUser[] =>
    [...(byConversation.get(conversationId)?.values() ?? [])].map(({ userId, name, state }) => ({ userId, name, state }))

  return {
    /** Mencatat heartbeat. Mengembalikan daftar percakapan yang isinya berubah. */
    set(conversationId: number, user: { id: number; name: string }, state: PresenceState | 'idle'): number[] {
      const changed = new Set<number>()
      // Satu user hanya hadir di satu percakapan.
      for (const [convId, users] of byConversation) {
        if (convId !== conversationId && users.delete(user.id)) {
          changed.add(convId)
          if (!users.size) byConversation.delete(convId)
        }
      }
      let users = byConversation.get(conversationId)
      if (state === 'idle') {
        if (users?.delete(user.id)) changed.add(conversationId)
        if (users && !users.size) byConversation.delete(conversationId)
        return [...changed]
      }
      if (!users) byConversation.set(conversationId, (users = new Map()))
      const prev = users.get(user.id)
      if (!prev || prev.state !== state || prev.name !== user.name) changed.add(conversationId)
      users.set(user.id, { userId: user.id, name: user.name, state, expiresAt: now() + ttlMs })
      return [...changed]
    },

    /** Hapus entri kedaluwarsa. Mengembalikan percakapan yang berubah. */
    sweep(): number[] {
      const changed: number[] = []
      const t = now()
      for (const [convId, users] of byConversation) {
        let removed = false
        for (const [userId, entry] of users) {
          if (entry.expiresAt <= t) {
            users.delete(userId)
            removed = true
          }
        }
        if (removed) changed.push(convId)
        if (!users.size) byConversation.delete(convId)
      }
      return changed
    },

    list,

    snapshot(): Record<number, PresenceUser[]> {
      return Object.fromEntries([...byConversation.keys()].map((id) => [id, list(id)]))
    },
  }
}

export const presence = createPresenceStore()
