<script setup lang="ts">
import { refDebounced } from '@vueuse/core'
import type {
  ConversationDetail,
  ConversationFilter,
  ConversationListResponse,
  ConversationSummary,
} from '#shared/types/api'

defineProps<{ selectedId: number | null }>()
const emit = defineEmits<{ select: [id: number] }>()

const filters: { value: ConversationFilter; label: string }[] = [
  { value: 'all', label: 'Semua' },
  { value: 'waiting', label: 'Menunggu' },
  { value: 'unresolved', label: 'Belum selesai' },
  { value: 'resolved', label: 'Selesai' },
  { value: 'group', label: 'Grup' },
  { value: 'internal', label: 'Internal' },
]

const filter = ref<ConversationFilter>('all')
const search = ref('')
const debouncedSearch = refDebounced(search, 300)
const items = ref<ConversationSummary[]>([])
const nextCursor = ref<string | null>(null)
const loading = ref(false)
const loadingMore = ref(false)
const error = ref('')

async function fetchPage(cursor?: string) {
  return $fetch<ConversationListResponse>('/api/conversations', {
    query: { filter: filter.value, q: debouncedSearch.value || undefined, cursor },
  })
}

async function refresh() {
  loading.value = items.value.length === 0
  error.value = ''
  try {
    const res = await fetchPage()
    items.value = res.items
    nextCursor.value = res.nextCursor
  } catch {
    error.value = 'Gagal memuat percakapan'
  } finally {
    loading.value = false
  }
}

async function loadMore() {
  if (!nextCursor.value || loadingMore.value) return
  loadingMore.value = true
  try {
    const res = await fetchPage(nextCursor.value)
    const seen = new Set(items.value.map((c) => c.id))
    items.value.push(...res.items.filter((c) => !seen.has(c.id)))
    nextCursor.value = res.nextCursor
  } finally {
    loadingMore.value = false
  }
}

watch([filter, debouncedSearch], () => {
  items.value = []
  refresh()
})
onMounted(refresh)

// --- realtime ---------------------------------------------------------------------------------------
const realtime = useRealtime()
const { user } = useUserSession()

function matchesFilter(c: ConversationSummary) {
  if (c.isInternal !== (filter.value === 'internal')) return false
  switch (filter.value) {
    case 'waiting':
      return c.status === 'open' && c.lastMessageDirection === 'in'
    case 'unresolved':
      return c.status === 'open'
    case 'resolved':
      return c.status === 'resolved'
    case 'group':
      return c.type === 'group'
    default:
      return true
  }
}

function sortItems() {
  items.value.sort(
    (a, b) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? '') || b.id - a.id,
  )
}

// Kumpulkan percakapan yang berubah, lalu perbarui item-nya tanpa memuat ulang seluruh daftar.
const pending = new Set<number>()
let timer: ReturnType<typeof setTimeout> | undefined
async function flush() {
  const ids = [...pending]
  pending.clear()
  if (debouncedSearch.value) return refresh() // hasil pencarian dihitung server
  const details = await Promise.all(
    ids.map((id) => $fetch<ConversationDetail>(`/api/conversations/${id}`).catch(() => null)),
  )
  for (const [i, detail] of details.entries()) {
    const idx = items.value.findIndex((c) => c.id === ids[i])
    if (!detail || !matchesFilter(detail)) {
      if (idx >= 0) items.value.splice(idx, 1)
      continue
    }
    const { contact: _contact, ...summary } = detail
    if (idx >= 0) items.value[idx] = summary
    else items.value.push(summary)
  }
  sortItems()
}
function queueConversation(d: { conversationId: number }) {
  pending.add(d.conversationId)
  clearTimeout(timer)
  timer = setTimeout(flush, 150)
}
realtime.on('conversation.updated', queueConversation)
// Dipulihkan dari Sampah (manual atau otomatis karena pesan baru): muncul lagi di daftar.
realtime.on('conversation.restored', queueConversation)
realtime.on('reconnect', refresh)
onBeforeUnmount(() => clearTimeout(timer))

function othersIn(id: number) {
  return (realtime.presence.value[id] ?? []).filter((p) => p.userId !== user.value?.id)
}

// --- chat baru ---------------------------------------------------------------------------------------
const newChatOpen = ref(false)
async function onCreated(id: number) {
  // Tampilkan di daftar sekarang juga (filter dan pencarian bisa saja menyembunyikannya).
  if (filter.value !== 'all') filter.value = 'all'
  search.value = ''
  pending.add(id)
  await flush()
  emit('select', id)
}

// --- pindahkan ke Sampah (admin, lewat klik kanan / tekan lama di daftar) ---------------------------
const trash = useTrash()
function listMenu(c: ConversationSummary) {
  return [
    [{ label: 'Buka', icon: 'i-lucide-message-square', onSelect: () => emit('select', c.id) }],
    [
      {
        label: 'Pindahkan ke Sampah',
        icon: 'i-lucide-trash-2',
        color: 'error' as const,
        onSelect: () =>
          trash.trashConversation(
            { id: c.id, title: c.title },
            { onTrashed: () => removeItem(c.id) },
          ),
      },
    ],
  ]
}
function removeItem(id: number) {
  const idx = items.value.findIndex((c) => c.id === id)
  if (idx >= 0) items.value.splice(idx, 1)
}
realtime.on('conversation.deleted', (d: { conversationId: number }) => removeItem(d.conversationId))

function onScroll(e: Event) {
  const el = e.target as HTMLElement
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 80) loadMore()
}
</script>

<template>
  <div class="flex flex-col h-full min-h-0">
    <div class="p-3 space-y-2 border-b border-default">
      <div class="flex gap-2">
        <UInput v-model="search" icon="i-lucide-search" placeholder="Cari nama, nomor, atau isi pesan" class="flex-1 min-w-0">
          <template v-if="search" #trailing>
            <UButton icon="i-lucide-x" size="xs" color="neutral" variant="link" aria-label="Hapus pencarian" @click="search = ''" />
          </template>
        </UInput>
        <UTooltip text="Chat baru">
          <UButton icon="i-lucide-message-square-plus" color="primary" variant="soft" aria-label="Chat baru" @click="newChatOpen = true" />
        </UTooltip>
      </div>
      <div class="flex flex-wrap gap-1">
        <UButton
          v-for="f in filters"
          :key="f.value"
          size="xs"
          :color="filter === f.value ? 'primary' : 'neutral'"
          :variant="filter === f.value ? 'soft' : 'ghost'"
          @click="filter = f.value"
        >
          {{ f.label }}
        </UButton>
      </div>
    </div>

    <div class="flex-1 overflow-y-auto" @scroll.passive="onScroll">
      <div v-if="loading" class="p-6 text-center text-muted text-sm">Memuat…</div>
      <div v-else-if="error" class="p-6 text-center text-error text-sm">{{ error }}</div>
      <div v-else-if="!items.length" class="p-6 text-center text-muted text-sm">
        {{ debouncedSearch ? 'Tidak ada hasil.' : 'Belum ada percakapan. Pesan masuk akan muncul otomatis, atau mulai lewat tombol Chat baru.' }}
      </div>

      <UContextMenu
        v-for="c in items"
        :key="c.id"
        :items="listMenu(c)"
        :disabled="user?.role !== 'admin'"
      >
      <button
        type="button"
        class="w-full text-left flex gap-3 px-3 py-2.5 border-b border-default hover:bg-elevated/60 transition-colors"
        :class="c.id === selectedId ? 'bg-elevated' : ''"
        @click="emit('select', c.id)"
      >
        <UAvatar
          :text="c.type === 'group' ? undefined : initials(c.title)"
          :icon="c.type === 'group' ? 'i-lucide-users' : undefined"
          size="md"
        />
        <div class="flex-1 min-w-0">
          <div class="flex items-baseline justify-between gap-2">
            <span class="truncate font-medium" :class="c.unreadCount ? 'text-highlighted' : ''">{{ c.title }}</span>
            <span class="text-xs shrink-0" :class="c.unreadCount ? 'text-primary' : 'text-muted'">
              {{ formatListTime(c.lastMessageAt) }}
            </span>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span v-if="othersIn(c.id).some((p) => p.state === 'typing')" class="truncate text-sm text-primary">
              {{ othersIn(c.id).filter((p) => p.state === 'typing').map((p) => p.name).join(', ') }} mengetik…
            </span>
            <span v-else class="truncate text-sm text-muted">
              <UIcon v-if="c.lastMessageDirection === 'out'" name="i-lucide-reply" class="size-3.5 align-middle" />
              {{ c.lastMessagePreview }}
            </span>
            <div class="flex items-center gap-1 shrink-0">
              <UTooltip v-if="othersIn(c.id).length" :text="`Dibuka: ${othersIn(c.id).map((p) => p.name).join(', ')}`">
                <UIcon name="i-lucide-eye" class="size-3.5 text-primary" />
              </UTooltip>
              <UTooltip
                v-if="c.status === 'resolved'"
                :text="c.lastResolvedBy ? `Diselesaikan oleh ${c.lastResolvedBy.name}` : 'Selesai'"
              >
                <UBadge size="sm" color="success" variant="subtle" icon="i-lucide-check">
                  <span class="max-w-20 truncate">{{ c.lastResolvedBy?.name ?? 'Selesai' }}</span>
                </UBadge>
              </UTooltip>
              <template v-else-if="c.openCount">
                <UTooltip v-if="c.progressCount" :text="`${c.progressCount} sedang dikerjakan`">
                  <UBadge size="sm" color="info" variant="subtle" :icon="MESSAGE_STATUS.in_progress.icon">{{ c.progressCount }}</UBadge>
                </UTooltip>
                <UTooltip v-if="c.testingCount" :text="`${c.testingCount} sedang dites`">
                  <UBadge size="sm" color="secondary" variant="subtle" :icon="MESSAGE_STATUS.testing.icon">{{ c.testingCount }}</UBadge>
                </UTooltip>
                <UTooltip :text="`${c.openCount} pesan belum selesai`">
                  <UBadge size="sm" color="warning" variant="outline">{{ c.openCount }}</UBadge>
                </UTooltip>
              </template>
              <UBadge v-if="c.unreadCount" size="sm" color="primary">{{ c.unreadCount }}</UBadge>
            </div>
          </div>
        </div>
      </button>
      </UContextMenu>

      <div v-if="loadingMore" class="p-3 text-center text-muted text-xs">Memuat…</div>
    </div>
    <NewChatModal v-model:open="newChatOpen" @created="onCreated" />
  </div>
</template>
