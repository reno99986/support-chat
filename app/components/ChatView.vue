<script setup lang="ts">
import { onKeyStroke } from '@vueuse/core'
import type { ChatMessage, ConversationDetail, MessageListResponse, MessageStatus, ResolveResponse } from '#shared/types/api'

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
const resolving = ref(false)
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
function queueMessages(ids: number[]) {
  for (const id of ids) queueMessage(id)
}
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
realtime.on('messages.resolved', (d: { conversationId: number; messageIds: number[] }) => {
  if (d.conversationId !== props.conversationId) return
  const loaded = new Set(items.value.map((m) => m.id))
  queueMessages(d.messageIds.filter((id) => loaded.has(id)))
})
realtime.on('conversation.updated', async (d: { conversationId: number }) => {
  if (d.conversationId !== props.conversationId) return
  const detail = await $fetch<ConversationDetail>(base.value).catch(() => null)
  if (!detail) return
  conversation.value = detail
  await markRead()
})
// --- hapus percakapan -------------------------------------------------------------------------------
const deleteOpen = ref(false)
let deletedHere = false
function onDeleted() {
  deletedHere = true
  emit('back')
}
realtime.on('conversation.deleted', (d: { conversationId: number }) => {
  // Event SSE bisa tiba sebelum respons DELETE kita sendiri (modal masih terbuka).
  if (d.conversationId !== props.conversationId || deletedHere || deleteOpen.value) return
  toast.add({ title: 'Percakapan ini dihapus oleh admin', color: 'info' })
  emit('back')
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

// --- resolve per pesan ------------------------------------------------------------------------------
const errorOf = (err: unknown) => (err as { data?: { message?: string } }).data?.message ?? 'Coba lagi.'

async function applyResolve(req: Promise<ResolveResponse>, done: (n: number) => string | null, quiet = false) {
  try {
    const res = await req
    conversation.value = res.conversation
    if (res.messageIds.length) queueMessages(res.messageIds)
    if (res.skipped) {
      toast.add({
        title: `${res.skipped} pesan dilewati`,
        description: 'Pesan itu diselesaikan staff lain. Hanya penyelesainya atau admin yang bisa mengubahnya.',
        color: 'warning',
      })
    }
    const msg = quiet ? null : done(res.messageIds.length)
    if (msg) toast.add({ title: msg, color: 'success', duration: 2000 })
  } catch (err) {
    toast.add({ title: 'Gagal mengubah status pesan', description: errorOf(err), color: 'error' })
  }
}

function resolveOne(m: ChatMessage, scope: 'single' | 'until_here') {
  return applyResolve(
    $fetch<ResolveResponse>(`/api/messages/${m.id}/resolve`, { method: 'POST', body: { scope } }),
    (n) => (n > 1 ? `${n} pesan diselesaikan` : n ? null : 'Pesan sudah selesai'),
  )
}

function postStatus(ids: number[], status: MessageStatus) {
  return applyResolve(
    $fetch<ResolveResponse>(`${base.value}/status`, { method: 'POST', body: { messageIds: ids, status } }),
    () => null,
    true,
  )
}
function setStatusOne(m: ChatMessage, status: MessageStatus) {
  return postStatus([m.id], status)
}

async function resolveAllOpen() {
  resolving.value = true
  await applyResolve(
    $fetch<ResolveResponse>(`${base.value}/resolve-all`, { method: 'POST' }),
    (n) => (n ? `${n} pesan diselesaikan` : null),
  )
  resolving.value = false
}

// --- pilih banyak pesan -----------------------------------------------------------------------------
const selecting = ref(false)
const selectedIds = ref(new Set<number>())
const selectedMessages = computed(() => items.value.filter((m) => selectedIds.value.has(m.id)))
/** Yang benar-benar bisa diselesaikan dari pilihan: pesan masuk yang masih terbuka. */
const selectedOpen = computed(() =>
  selectedMessages.value.filter((m) => m.direction === 'in' && !m.isRevoked && !m.resolvedAt),
)
function startSelect(m: ChatMessage) {
  selecting.value = true
  selectedIds.value = new Set([m.id])
}
function toggleSelect(m: ChatMessage) {
  const next = new Set(selectedIds.value)
  if (next.has(m.id)) next.delete(m.id)
  else next.add(m.id)
  selectedIds.value = next
}
function exitSelect() {
  selecting.value = false
  selectedIds.value = new Set()
}
function selectAllOpen() {
  selectedIds.value = new Set(
    items.value.filter((m) => m.direction === 'in' && !m.isRevoked && !m.resolvedAt).map((m) => m.id),
  )
}
/** Pesan terpilih yang punya status (pesan masuk, tidak dihapus). */
const selectedStatusable = computed(() => selectedMessages.value.filter((m) => m.direction === 'in' && !m.isRevoked))
async function setSelectedStatus(status: MessageStatus) {
  const ids = (status === 'resolved' ? selectedOpen.value : selectedStatusable.value).map((m) => m.id)
  if (!ids.length) return
  resolving.value = true
  await applyResolve(
    $fetch<ResolveResponse>(`${base.value}/status`, { method: 'POST', body: { messageIds: ids, status } }),
    (n) => (n ? `${n} pesan → ${MESSAGE_STATUS[status].label.toLowerCase()}` : 'Status tidak berubah'),
  )
  resolving.value = false
  exitSelect()
}
const selectStatusMenu = computed(() => [
  MESSAGE_STATUS_ORDER.map((s) => ({
    label: MESSAGE_STATUS[s].label,
    icon: MESSAGE_STATUS[s].icon,
    color: MESSAGE_STATUS[s].color,
    onSelect: () => setSelectedStatus(s),
  })),
])
async function copySelected() {
  const lines = selectedMessages.value
    .filter((m) => m.body && !m.isRevoked)
    .map((m) => {
      const who = m.direction === 'out' ? (m.user?.name ?? 'Kita') : (m.senderName ?? conversation.value?.title ?? 'Pelanggan')
      return `[${formatTime(m.at)}] ${who}: ${m.body}`
    })
  if (!lines.length) return
  try {
    await navigator.clipboard.writeText(lines.join('\n'))
    toast.add({ title: `${lines.length} pesan disalin`, color: 'success', duration: 1500 })
    exitSelect()
  } catch {
    toast.add({ title: 'Gagal menyalin', color: 'error' })
  }
}
watch(() => props.conversationId, exitSelect)
onKeyStroke('Escape', () => {
  if (selecting.value) exitSelect()
})

/** Lompat ke pesan belum selesai paling lama yang sudah dimuat. */
async function jumpToOldestOpen() {
  const first = items.value.find((m) => m.direction === 'in' && !m.isRevoked && !m.resolvedAt)
  if (!first) {
    toast.add({ title: 'Pesan belum selesai ada di riwayat lama', description: 'Gulir ke atas untuk memuatnya.', color: 'info' })
    return
  }
  const el = scroller.value?.querySelector<HTMLElement>(`[data-message-id="${first.id}"]`)
  el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  el?.classList.add('ring-2', 'ring-warning', 'rounded-lg')
  setTimeout(() => el?.classList.remove('ring-2', 'ring-warning', 'rounded-lg'), 1500)
}

/** Label "Diselesaikan oleh" hanya di pesan terakhir dari satu rangkaian yang diselesaikan bersamaan. */
const resolutionShownIds = computed(() => {
  const shown = new Set<number>()
  const list = items.value
  for (let i = 0; i < list.length; i++) {
    const m = list[i]!
    if (m.direction !== 'in' || !m.resolvedAt) continue
    const next = list.slice(i + 1).find((x) => x.direction === 'in' && !x.isRevoked)
    const sameBatch =
      next &&
      next.resolvedAt === m.resolvedAt &&
      next.resolution === m.resolution &&
      (next.resolvedBy?.id ?? null) === (m.resolvedBy?.id ?? null) &&
      (!isGroup.value || next.senderWaId === m.senderWaId)
    if (!sameBatch) shown.add(m.id)
  }
  return shown
})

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
          v-if="!selecting"
          class="md:hidden"
          icon="i-lucide-arrow-left"
          color="neutral"
          variant="ghost"
          aria-label="Kembali"
          @click="emit('back')"
        />
        <template v-if="conversation && selecting">
          <UButton icon="i-lucide-x" color="neutral" variant="ghost" aria-label="Batal pilih" title="Batal (Esc)" @click="exitSelect" />
          <div class="min-w-0 flex-1">
            <div class="font-medium truncate">{{ selectedIds.size }} dipilih</div>
            <div class="text-xs text-muted truncate">
              <template v-if="selectedOpen.length">{{ selectedOpen.length }} belum selesai</template>
              <template v-else>Ketuk pesan untuk memilih</template>
            </div>
          </div>
          <UButton
            icon="i-lucide-list-checks"
            color="neutral"
            variant="ghost"
            size="sm"
            title="Pilih semua yang belum selesai"
            @click="selectAllOpen"
          >
            <span class="hidden sm:inline">Pilih yang belum selesai</span>
          </UButton>
          <UButton
            icon="i-lucide-copy"
            color="neutral"
            variant="ghost"
            size="sm"
            aria-label="Salin"
            title="Salin teks pesan terpilih"
            :disabled="!selectedMessages.some((m) => m.body && !m.isRevoked)"
            @click="copySelected"
          />
          <UFieldGroup size="sm">
            <UButton
              icon="i-lucide-check-check"
              color="success"
              :loading="resolving"
              :disabled="!selectedOpen.length"
              @click="setSelectedStatus('resolved')"
            >
              <span class="hidden sm:inline">Selesaikan</span><template v-if="selectedOpen.length">&nbsp;({{ selectedOpen.length }})</template>
            </UButton>
            <UDropdownMenu :items="selectStatusMenu" :disabled="!selectedStatusable.length">
              <UButton
                color="success"
                variant="subtle"
                icon="i-lucide-chevron-down"
                aria-label="Ubah status pesan terpilih"
                title="Ubah status pesan terpilih"
                :disabled="!selectedStatusable.length"
              />
            </UDropdownMenu>
          </UFieldGroup>
        </template>
        <template v-else-if="conversation">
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
          <template v-if="conversation.openCount > 0">
            <UButton
              icon="i-lucide-circle-dot"
              color="warning"
              variant="soft"
              size="sm"
              :title="`${conversation.openCount} pesan belum selesai — klik untuk melihat`"
              @click="jumpToOldestOpen"
            >
              {{ conversation.openCount }}<span class="hidden sm:inline">&nbsp;belum selesai</span>
            </UButton>
            <UTooltip
              v-if="conversation.progressCount || conversation.testingCount"
              :text="`${conversation.progressCount} sedang dikerjakan · ${conversation.testingCount} sedang dites`"
            >
              <span class="hidden sm:flex items-center gap-2 text-xs shrink-0">
                <span v-if="conversation.progressCount" class="flex items-center gap-0.5 text-info">
                  <UIcon :name="MESSAGE_STATUS.in_progress.icon" class="size-3.5" />{{ conversation.progressCount }}
                </span>
                <span v-if="conversation.testingCount" class="flex items-center gap-0.5 text-secondary">
                  <UIcon :name="MESSAGE_STATUS.testing.icon" class="size-3.5" />{{ conversation.testingCount }}
                </span>
              </span>
            </UTooltip>
            <UButton
              icon="i-lucide-check-check"
              color="primary"
              variant="soft"
              size="sm"
              :loading="resolving"
              title="Selesaikan semua pesan"
              @click="resolveAllOpen"
            >
              <span class="hidden sm:inline">Selesaikan semua</span>
            </UButton>
          </template>
          <span
            v-else
            class="hidden sm:flex items-center gap-1 text-xs text-success shrink-0"
            :title="conversation.lastResolvedAt ? new Date(conversation.lastResolvedAt).toLocaleString('id-ID') : ''"
          >
            <UIcon name="i-lucide-circle-check" class="size-4" />
            Selesai<template v-if="conversation.lastResolvedBy"> · {{ conversation.lastResolvedBy.name }}</template>
            <template v-if="conversation.lastResolvedAt">, {{ formatTime(conversation.lastResolvedAt) }}</template>
          </span>
          <UButton
            icon="i-lucide-panel-right"
            color="neutral"
            :variant="panelOpen ? 'soft' : 'ghost'"
            size="sm"
            aria-label="Info & catatan"
            title="Info & catatan"
            @click="panelOpen = !panelOpen"
          />
          <UDropdownMenu
            v-if="user?.role === 'admin'"
            :items="[[{ label: 'Hapus percakapan', icon: 'i-lucide-trash-2', color: 'error', onSelect: () => (deleteOpen = true) }]]"
          >
            <UButton icon="i-lucide-ellipsis-vertical" color="neutral" variant="ghost" size="sm" aria-label="Lainnya" title="Lainnya" />
          </UDropdownMenu>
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
              :data-message-id="m.id"
              :message="m"
              :is-group="isGroup"
              :show-resolution="resolutionShownIds.has(m.id)"
              :selecting="selecting"
              :selected="selectedIds.has(m.id)"
              @reply="replyTo = $event"
              @resolve="resolveOne"
              @set-status="setStatusOne"
              @start-select="startSelect"
              @toggle-select="toggleSelect"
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
    <DeleteConversationModal
      v-model:open="deleteOpen"
      :conversation="conversation ? { id: conversation.id, title: conversation.title } : null"
      @deleted="onDeleted"
    />
  </div>
</template>
