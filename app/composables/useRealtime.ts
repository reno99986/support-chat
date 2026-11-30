import type { PresenceUser, WaStatus } from '#shared/types/api'

type Handler = (data: any) => void

// Satu koneksi EventSource untuk seluruh aplikasi (aplikasi berjalan tanpa SSR).
const handlers = new Map<string, Set<Handler>>()
const connected = ref(false)
const waStatus = ref<WaStatus | null>(null)
const presence = ref<Record<number, PresenceUser[]>>({})
let source: EventSource | null = null
let everConnected = false

const EVENTS = [
  'hello',
  'message.created',
  'message.updated',
  'conversation.updated',
  'conversation.deleted',
  'conversation.restored',
  'message.trashed',
  'message.restored',
  'tickets.changed',
  'presence',
  'wa.status',
  'settings.updated',
  'notes.changed',
  'canned.changed',
  'messages.resolved',
]

function emit(type: string, data: unknown) {
  for (const h of handlers.get(type) ?? []) h(data)
}

function connect() {
  if (source) return
  source = new EventSource('/api/events')
  source.onopen = () => {
    connected.value = true
    // Setelah koneksi putus, event di sela-selanya hilang: minta semua komponen memuat ulang.
    if (everConnected) emit('reconnect', {})
    everConnected = true
  }
  source.onerror = () => {
    connected.value = false
  }
  for (const type of EVENTS) {
    source.addEventListener(type, (e) => {
      const data = JSON.parse((e as MessageEvent).data)
      if (type === 'hello') {
        presence.value = data.presence
        waStatus.value = data.waStatus
      } else if (type === 'presence') {
        presence.value = { ...presence.value, [data.conversationId]: data.users }
      } else if (type === 'wa.status') {
        waStatus.value = { status: data.status, reason: data.reason ?? null, updatedAt: new Date().toISOString() }
      }
      emit(type, data)
    })
  }
}

export function disconnectRealtime() {
  source?.close()
  source = null
  everConnected = false
  connected.value = false
}

export function useRealtime() {
  connect()

  function on(type: string, handler: Handler) {
    if (!handlers.has(type)) handlers.set(type, new Set())
    handlers.get(type)!.add(handler)
    if (getCurrentScope()) onScopeDispose(() => handlers.get(type)?.delete(handler))
  }

  return { on, connected, waStatus, presence }
}
