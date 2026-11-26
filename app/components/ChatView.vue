<script setup lang="ts">
import type { ChatMessage, ConversationDetail, MessageListResponse } from '#shared/types/api'

const props = defineProps<{ conversationId: number }>()
const emit = defineEmits<{ back: [] }>()

const conversation = ref<ConversationDetail | null>(null)
const items = ref<ChatMessage[]>([])
const hasMore = ref(false)
const loading = ref(true)
const loadingOlder = ref(false)
const error = ref('')
const scroller = ref<HTMLElement | null>(null)
const replyTo = ref<ChatMessage | null>(null)
const updatingStatus = ref(false)
const toast = useToast()
const composer = ref<{ setFile: (f: File | null) => void } | null>(null)
const dragging = ref(false)
let dragDepth = 0
function onDragEnter(e: DragEvent) {
  if (!e.dataTransfer?.types.includes('Files')) return
  dragDepth++
  dragging.value = true
}
function onDragLeave() {
  dragDepth = Math.max(0, dragDepth - 1)
  if (!dragDepth) dragging.value = false
}
function onDrop(e: DragEvent) {
  dragDepth = 0
  dragging.value = false
  const f = e.dataTransfer?.files?.[0]
  if (f) composer.value?.setFile(f)
}

const { user } = useUserSession()
const realtime = useRealtime()

const base = computed(() => `/api/conversations/${props.conversationId}`)
const isGroup = computed(() => conversation.value?.type === 'group')
const customerName = computed(() => conversation.value?.contact?.displayName ?? conversation.value?.contact?.pushName ?? null)
const panelOpen = useState('chat-panel-open', () => false)
const subtitle = computed(() => {
  const c = conversation.value
  if (!c) return ''
  return c.type === 'group' ? 'Grup WhatsApp' : c.phone ? `+${c.phone}` : c.chatId
})

// --- presence ---------------------------------------------------------------------------------------
const others = computed(() =>
  (realtime.presence.value[props.conversationId] ?? []).filter((p) => p.userId !== user.value?.id),
)
const presenceText = computed(() => {
  const typing = others.value.filter((p) => p.state === 'typing').map((p) => p.name)
  if (typing.length) return `${typing.join(', ')} sedang mengetik…`
  const viewing = others.value.map((p) => p.name)
  return viewing.length ? `${viewing.join(', ')} sedang melihat` : ''
})

let typingUntil = 0
function sendPresence(state: 'viewing' | 'typing' | 'idle') {
  $fetch(`${base.value}/presence`, { method: 'POST', body: { state } }).catch(() => {})
}
function heartbeat() {
  if (document.hidden) return
  sendPresence(Date.now() < typingUntil ? 'typing' : 'viewing')
}
let lastTypingSent = 0
function onTyping() {
  typingUntil = Date.now() + 4_000
  if (Date.now() - lastTypingSent > 3_000) {
    lastTypingSent = Date.now()
    sendPresence('typing')
  }
}
let presenceTimer: ReturnType<typeof setInterval> | undefined
function onVisibility() {
  if (document.hidden) sendPresence('idle')
  else heartbeat()
}
onMounted(() => {
  heartbeat()
  presenceTimer = setInterval(heartbeat, 5_000)
  document.addEventListener('visibilitychange', onVisibility)
})
onBeforeUnmount(() => {
  clearInterval(presenceTimer)
  document.removeEventListener('visibilitychange', onVisibility)
  sendPresence('idle')
})

// --- data -------------------------------------------------------------------------------------------
function isNearBottom() {
  const el = scroller.value
  return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 120
}

async function scrollToBottom() {
  stickToBottom = true
  await nextTick()
  if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight
}

async function markRead() {
  if (!conversation.value?.unreadCount || document.hidden) return
  conversation.value.unreadCount = 0
  await $fetch(`${base.value}/read`, { method: 'POST' }).catch(() => {})
}

function merge(incoming: ChatMessage[]) {
  const byId = new Map(items.value.map((m) => [m.id, m]))
  for (const m of incoming) byId.set(m.id, m)
  items.value = [...byId.values()].sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id)
}

async function load() {
  loading.value = true
  error.value = ''
  items.value = []
  replyTo.value = null
  try {
    const [detail, page] = await Promise.all([
      $fetch<ConversationDetail>(base.value),
      $fetch<MessageListResponse>(`${base.value}/messages`),
    ])
    conversation.value = detail
    items.value = page.items
    hasMore.value = page.hasMore
    await scrollToBottom()
    await markRead()
  } catch {
    error.value = 'Gagal memuat percakapan'
  } finally {
    loading.value = false
  }
}

async function refreshLatest() {
  const stick = isNearBottom()
  const [detail, page] = await Promise.all([
    $fetch<ConversationDetail>(base.value),
    $fetch<MessageListResponse>(`${base.value}/messages`),
  ]).catch(() => [null, null] as const)
  if (!detail || !page) return
  conversation.value = detail
  merge(page.items)
  if (stick) await scrollToBottom()
  await markRead()
}

async function loadOlder() {
  if (!hasMore.value || loadingOlder.value || !items.value.length) return
  loadingOlder.value = true
  const el = scroller.value
  const prevHeight = el?.scrollHeight ?? 0
  try {
    const page = await $fetch<MessageListResponse>(`${base.value}/messages`, {
      query: { before: items.value[0]!.id },
    })
    items.value = [...page.items, ...items.value]
    hasMore.value = page.hasMore
    await nextTick()
    if (el) el.scrollTop = el.scrollHeight - prevHeight
  } finally {
    loadingOlder.value = false
  }
}

// Gambar/video dimuat belakangan dan menambah tinggi konten; kalau user sedang di bawah, tetap di bawah.
let stickToBottom = true
function onScroll() {
  stickToBottom = isNearBottom()
  if (scroller.value && scroller.value.scrollTop < 80) loadOlder()
}
function onMediaLoad() {
  if (stickToBottom && scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight
}

// --- realtime ---------------------------------------------------------------------------------------
// Kumpulkan id pesan dari beberapa event lalu ambil sekaligus.
const pendingIds = new Set<number>()
let fetchTimer: ReturnType<typeof setTimeout> | undefined
function queueMessage(id: number) {
  pendingIds.add(id)
  clearTimeout(fetchTimer)
  fetchTimer = setTimeout(async () => {
    const ids = [...pendingIds]
    pendingIds.clear()
    const stick = isNearBottom()
    const page = await $fetch<MessageListResponse>(`${base.value}/messages`, {
      query: { ids: ids.join(',') },
    }).catch(() => null)
    if (!page) return
    merge(page.items)
    if (stick) await scrollToBottom()
  }, 100)
}

realtime.on('message.created', (d: { conversationId: number; messageId: number }) => {
  if (d.conversationId === props.conversationId) queueMessage(d.messageId)
})
realtime.on('message.updated', (d: { conversationId: number; messageId: number }) => {
  if (d.conversationId === props.conversationId && items.value.some((m) => m.id === d.messageId)) {
    queueMessage(d.messageId)
  }
})
realtime.on('conversation.updated', async (d: { conversationId: number }) => {
  if (d.conversationId !== props.conversationId) return
  const detail = await $fetch<ConversationDetail>(base.value).catch(() => null)
  if (!detail) return
  conversation.value = detail
  await markRead()
})
realtime.on('reconnect', () => {
  if (!loading.value) refreshLatest()
})

// --- aksi -------------------------------------------------------------------------------------------
async function onSent(message: ChatMessage) {
  replyTo.value = null
  typingUntil = 0
  merge([message])
  await scrollToBottom()
  sendPresence('viewing')
}

async function toggleStatus() {
  if (!conversation.value) return
  const status = conversation.value.status === 'open' ? 'resolved' : 'open'
  updatingStatus.value = true
  try {
    conversation.value = await $fetch<ConversationDetail>(base.value, { method: 'PATCH', body: { status } })
    toast.add({
      title: status === 'resolved' ? 'Ditandai selesai' : 'Dibuka kembali',
      color: 'success',
      duration: 2000,
    })
  } catch {
    toast.add({ title: 'Gagal mengubah status', color: 'error' })
  } finally {
    updatingStatus.value = false
  }
}

const groups = computed(() => {
  const out: { key: string; label: string; messages: ChatMessage[] }[] = []
  for (const m of items.value) {
    const key = dayKey(m.at)
    const last = out.at(-1)
    if (last?.key === key) last.messages.push(m)
    else out.push({ key, label: formatDayLabel(m.at), messages: [m] })
  }
  return out
})

watch(() => props.conversationId, load, { immediate: true })
onBeforeUnmount(() => clearTimeout(fetchTimer))
</script>

<template>
  <div class="relative flex h-full min-h-0">
    <div
      class="relative flex flex-col flex-1 min-w-0 h-full min-h-0"
      @dragenter.prevent="onDragEnter"
      @dragover.prevent
      @dragleave="onDragLeave"
      @drop.prevent="onDrop"
    >
      <div
        v-if="dragging"
        class="absolute inset-0 z-20 flex items-center justify-center bg-default/80 border-2 border-dashed border-primary rounded pointer-events-none"
      >
        <div class="text-center text-primary">
          <UIcon name="i-lucide-upload" class="size-8" />
          <p class="text-sm font-medium">Lepaskan untuk melampirkan</p>
        </div>
      </div>
      <div class="flex items-center gap-3 px-3 h-14 border-b border-default shrink-0">
        <UButton
          class="md:hidden"
          icon="i-lucide-arrow-left"
          color="neutral"
          variant="ghost"
          aria-label="Kembali"
          @click="emit('back')"
        />
        <template v-if="conversation">
          <UAvatar
            :text="isGroup ? undefined : initials(conversation.title)"
            :icon="isGroup ? 'i-lucide-users' : undefined"
          />
          <div class="min-w-0 flex-1">
            <div class="font-medium truncate">{{ conversation.title }}</div>
            <div class="text-xs truncate" :class="presenceText ? 'text-primary' : 'text-muted'">
              {{ presenceText || subtitle }}
            </div>
          </div>
          <UButton
            :icon="conversation.status === 'open' ? 'i-lucide-circle-check' : 'i-lucide-rotate-ccw'"
            :color="conversation.status === 'open' ? 'primary' : 'neutral'"
            variant="soft"
            size="sm"
            :loading="updatingStatus"
            @click="toggleStatus"
          >
            <span class="hidden sm:inline">{{ conversation.status === 'open' ? 'Selesai' : 'Buka lagi' }}</span>
          </UButton>
          <UButton
            icon="i-lucide-panel-right"
            color="neutral"
            :variant="panelOpen ? 'soft' : 'ghost'"
            size="sm"
            aria-label="Info & catatan"
            title="Info & catatan"
            @click="panelOpen = !panelOpen"
          />
        </template>
      </div>

      <div
        ref="scroller"
        class="flex-1 overflow-y-auto px-3 sm:px-6 py-4 bg-muted/40"
        @scroll.passive="onScroll"
        @load.capture="onMediaLoad"
        @loadedmetadata.capture="onMediaLoad"
      >
        <div v-if="loading" class="text-center text-muted text-sm py-6">Memuat…</div>
        <div v-else-if="error" class="text-center text-error text-sm py-6">{{ error }}</div>
        <template v-else>
          <div v-if="loadingOlder" class="text-center text-muted text-xs pb-3">Memuat pesan lama…</div>
          <div v-for="g in groups" :key="g.key" class="space-y-3 mb-3">
            <div class="flex justify-center sticky top-0 z-10">
              <span class="text-xs bg-default/90 border border-default rounded-full px-3 py-0.5 text-muted">
                {{ g.label }}
              </span>
            </div>
            <MessageBubble
              v-for="m in g.messages"
              :key="m.id"
              :message="m"
              :is-group="isGroup"
              @reply="replyTo = $event"
            />
          </div>
        </template>
      </div>

      <MessageComposer
        v-if="conversation"
        ref="composer"
        :conversation-id="conversationId"
        :reply-to="replyTo"
        :customer-name="customerName"
        @sent="onSent"
        @cancel-reply="replyTo = null"
        @typing="onTyping"
      />
    </div>
    <aside
      v-if="panelOpen && conversation"
      class="absolute inset-0 z-30 lg:static lg:z-auto lg:w-80 xl:w-96 lg:border-l border-default shrink-0"
    >
      <ConversationPanel :conversation="conversation" @close="panelOpen = false" />
    </aside>
  </div>
</template>
