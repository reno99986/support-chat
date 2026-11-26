<script setup lang="ts">
import { refDebounced } from '@vueuse/core'
import type { ConversationFilter, ConversationListResponse, ConversationSummary } from '#shared/types/api'

defineProps<{ selectedId: number | null }>()
const emit = defineEmits<{ select: [id: number] }>()

const filters: { value: ConversationFilter; label: string }[] = [
  { value: 'all', label: 'Semua' },
  { value: 'waiting', label: 'Menunggu' },
  { value: 'open', label: 'Open' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'group', label: 'Grup' },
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
defineExpose({ refresh })

function onScroll(e: Event) {
  const el = e.target as HTMLElement
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 80) loadMore()
}
</script>

<template>
  <div class="flex flex-col h-full min-h-0">
    <div class="p-3 space-y-2 border-b border-default">
      <UInput v-model="search" icon="i-lucide-search" placeholder="Cari nama, nomor, atau isi pesan" class="w-full">
        <template v-if="search" #trailing>
          <UButton icon="i-lucide-x" size="xs" color="neutral" variant="link" aria-label="Hapus pencarian" @click="search = ''" />
        </template>
      </UInput>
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
        {{ debouncedSearch ? 'Tidak ada hasil.' : 'Belum ada percakapan.' }}
      </div>

      <button
        v-for="c in items"
        :key="c.id"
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
            <span class="truncate text-sm text-muted">
              <UIcon v-if="c.lastMessageDirection === 'out'" name="i-lucide-reply" class="size-3.5 align-middle" />
              {{ c.lastMessagePreview }}
            </span>
            <div class="flex items-center gap-1 shrink-0">
              <UBadge v-if="c.status === 'resolved'" size="sm" color="neutral" variant="subtle">Selesai</UBadge>
              <UBadge v-if="c.unreadCount" size="sm" color="primary">{{ c.unreadCount }}</UBadge>
            </div>
          </div>
        </div>
      </button>

      <div v-if="loadingMore" class="p-3 text-center text-muted text-xs">Memuat…</div>
    </div>
  </div>
</template>
