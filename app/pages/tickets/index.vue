<script setup lang="ts">
import { refDebounced } from '@vueuse/core'
import type { TicketListResponse, TicketPriority, TicketSummary } from '#shared/types/api'

/** Daftar tiket (SPEC-UPDATE-02 §E.3). Filter disimpan di query string supaya bisa dibagikan. */
const route = useRoute()
const router = useRouter()
const realtime = useRealtime()
const staff = useStaffOptions()
const { user } = useUserSession()

type StatusFilter = 'active' | 'open' | 'in_progress' | 'testing' | 'resolved' | 'cancelled' | 'all'
const status = ref<StatusFilter>((route.query.status as StatusFilter) || 'active')
const assignee = ref<string>((route.query.assignee as string) || 'any')
const priority = ref<TicketPriority | 'any'>((route.query.priority as TicketPriority) || 'any')
const search = ref((route.query.q as string) || '')
const debouncedSearch = refDebounced(search, 300)

const items = ref<TicketSummary[]>([])
const nextCursor = ref<string | null>(null)
const loading = ref(true)
const loadingMore = ref(false)
const error = ref('')

function query(cursor?: string | null) {
  return {
    status: status.value,
    assignee: assignee.value === 'any' ? undefined : assignee.value,
    priority: priority.value === 'any' ? undefined : priority.value,
    q: debouncedSearch.value.trim() || undefined,
    cursor: cursor ?? undefined,
  }
}
async function load() {
  loading.value = true
  error.value = ''
  try {
    const res = await $fetch<TicketListResponse>('/api/tickets', { query: query() })
    items.value = res.items
    nextCursor.value = res.nextCursor
  } catch {
    error.value = 'Gagal memuat tiket'
  } finally {
    loading.value = false
  }
}
async function loadMore() {
  if (!nextCursor.value || loadingMore.value) return
  loadingMore.value = true
  const res = await $fetch<TicketListResponse>('/api/tickets', { query: query(nextCursor.value) }).catch(() => null)
  if (res) {
    items.value.push(...res.items)
    nextCursor.value = res.nextCursor
  }
  loadingMore.value = false
}
watch([status, assignee, priority, debouncedSearch], () => {
  router.replace({
    query: {
      status: status.value === 'active' ? undefined : status.value,
      assignee: assignee.value === 'any' ? undefined : assignee.value,
      priority: priority.value === 'any' ? undefined : priority.value,
      q: debouncedSearch.value || undefined,
    },
  })
  load()
})
onMounted(load)
let timer: ReturnType<typeof setTimeout> | undefined
realtime.on('tickets.changed', () => {
  clearTimeout(timer)
  timer = setTimeout(load, 300)
})
realtime.on('reconnect', load)
onBeforeUnmount(() => clearTimeout(timer))

const statusTabs: { value: StatusFilter; label: string }[] = [
  { value: 'active', label: 'Aktif' },
  { value: 'open', label: 'Belum selesai' },
  { value: 'in_progress', label: 'Dikerjakan' },
  { value: 'testing', label: 'Dites' },
  { value: 'resolved', label: 'Selesai' },
  { value: 'cancelled', label: 'Dibatalkan' },
  { value: 'all', label: 'Semua' },
]
const assigneeItems = computed(() => [
  { label: 'Semua penanggung jawab', value: 'any' },
  { label: 'Tiket saya', value: 'me' },
  { label: 'Belum ditentukan', value: 'none' },
  ...(staff.value ?? []).filter((u) => u.id !== user.value?.id).map((u) => ({ label: u.name, value: String(u.id) })),
])
const priorityItems = [
  { label: 'Semua prioritas', value: 'any' },
  ...TICKET_PRIORITY_ORDER.slice().reverse().map((p) => ({ label: TICKET_PRIORITY[p].label, value: p })),
]
</script>

<template>
  <div class="min-h-dvh flex flex-col">
    <AppHeader />
    <WaStatusBanner />
    <main class="flex-1 px-3 sm:px-4 py-4 sm:py-6">
      <div class="max-w-5xl mx-auto space-y-4">
        <div class="flex items-center gap-2">
          <UIcon name="i-lucide-ticket" class="size-6 text-primary" />
          <h1 class="text-xl font-semibold">Tiket</h1>
        </div>

        <div class="flex flex-wrap gap-1">
          <UButton
            v-for="t in statusTabs"
            :key="t.value"
            size="sm"
            :color="status === t.value ? 'primary' : 'neutral'"
            :variant="status === t.value ? 'soft' : 'ghost'"
            @click="status = t.value"
          >
            {{ t.label }}
          </UButton>
        </div>
        <div class="flex flex-col sm:flex-row gap-2">
          <UInput v-model="search" icon="i-lucide-search" placeholder="Cari nomor (T-0012), judul, atau nama" class="flex-1" />
          <USelect v-model="assignee" :items="assigneeItems" class="sm:w-56" />
          <USelect v-model="priority" :items="priorityItems" class="sm:w-44" />
        </div>

        <div v-if="loading" class="py-10 text-center text-muted text-sm">Memuat…</div>
        <div v-else-if="error" class="py-10 text-center text-error text-sm">{{ error }}</div>
        <div v-else-if="!items.length" class="py-10 text-center text-muted text-sm space-y-1">
          <UIcon name="i-lucide-ticket" class="size-8" />
          <p>Tidak ada tiket.</p>
          <p class="text-xs">Buat tiket dari chat: klik kanan / tahan pesan → Pilih beberapa pesan → Buat tiket.</p>
        </div>
        <ul v-else class="rounded-lg border border-default divide-y divide-default bg-default">
          <li v-for="t in items" :key="t.id">
            <NuxtLink :to="`/tickets/${t.id}`" class="flex gap-3 px-3 sm:px-4 py-3 hover:bg-elevated/60">
              <div class="flex-1 min-w-0 space-y-1">
                <div class="flex flex-wrap items-center gap-2">
                  <TicketBadge :number="t.number" :status="t.status" />
                  <UBadge v-if="t.priority !== 'normal'" size="sm" :color="TICKET_PRIORITY[t.priority].color" variant="outline" :icon="TICKET_PRIORITY[t.priority].icon">
                    {{ TICKET_PRIORITY[t.priority].label }}
                  </UBadge>
                  <span class="font-medium truncate">{{ t.title }}</span>
                </div>
                <div class="text-xs text-muted flex flex-wrap gap-x-3 gap-y-0.5">
                  <span class="flex items-center gap-1">
                    <UIcon :name="t.conversationType === 'group' ? 'i-lucide-users' : 'i-lucide-user'" class="size-3.5" />
                    {{ t.conversationTitle }}
                  </span>
                  <span>{{ TICKET_STATUS[t.status].label }}</span>
                  <span>{{ t.messageCount }} pesan</span>
                  <span>{{ t.assignee ? t.assignee.name : 'Belum ada penanggung jawab' }}</span>
                </div>
              </div>
              <div class="text-xs text-muted shrink-0 text-right" :title="new Date(t.createdAt).toLocaleString('id-ID')">
                {{ shortAge(t.createdAt) }}
              </div>
            </NuxtLink>
          </li>
        </ul>
        <div v-if="nextCursor" class="text-center">
          <UButton color="neutral" variant="ghost" :loading="loadingMore" @click="loadMore">Muat lagi</UButton>
        </div>
      </div>
    </main>
  </div>
</template>
