<script setup lang="ts">
import type { TrashConversationItem, TrashCounts, TrashListResponse, TrashMessageItem } from '#shared/types/api'

/**
 * Sampah (milestone 12 §A.5). Semua user bisa melihat; pulihkan = yang menghapus atau admin;
 * hapus permanen & kosongkan = admin.
 */
const route = useRoute()
const router = useRouter()
const toast = useToast()
const realtime = useRealtime()
const { user } = useUserSession()
const isAdmin = computed(() => user.value?.role === 'admin')

type Tab = 'conversation' | 'message'
const tab = ref<Tab>(route.query.type === 'message' ? 'message' : 'conversation')
const conversationFilter = ref<number | null>(Number(route.query.conversation) || null)

const convItems = ref<TrashConversationItem[]>([])
const msgItems = ref<TrashMessageItem[]>([])
const counts = ref<TrashCounts>({ conversations: 0, messages: 0 })
const nextCursor = ref<string | null>(null)
const loading = ref(true)
const loadingMore = ref(false)
const busy = ref<string | null>(null)
const errorOf = (err: unknown) => (err as { data?: { message?: string } }).data?.message ?? 'Coba lagi.'

function query(cursor?: string | null) {
  return { type: tab.value, cursor: cursor ?? undefined, conversationId: tab.value === 'message' ? (conversationFilter.value ?? undefined) : undefined }
}
function apply(res: TrashListResponse, append: boolean) {
  counts.value = res.counts
  nextCursor.value = res.nextCursor
  if (res.type === 'conversation') convItems.value = append ? [...convItems.value, ...res.items] : res.items
  else msgItems.value = append ? [...msgItems.value, ...res.items] : res.items
}
async function load() {
  loading.value = true
  try {
    apply(await $fetch<TrashListResponse>('/api/trash', { query: query() }), false)
  } catch (err) {
    toast.add({ title: 'Gagal memuat Sampah', description: errorOf(err), color: 'error' })
  } finally {
    loading.value = false
  }
}
async function loadMore() {
  if (!nextCursor.value || loadingMore.value) return
  loadingMore.value = true
  const res = await $fetch<TrashListResponse>('/api/trash', { query: query(nextCursor.value) }).catch(() => null)
  if (res) apply(res, true)
  loadingMore.value = false
}
watch([tab, conversationFilter], () => {
  router.replace({
    query: {
      type: tab.value === 'message' ? 'message' : undefined,
      conversation: tab.value === 'message' && conversationFilter.value ? conversationFilter.value : undefined,
    },
  })
  load()
})
onMounted(load)

// Sampah berubah dari tab/user lain.
let reloadTimer: ReturnType<typeof setTimeout> | undefined
function reloadSoon() {
  clearTimeout(reloadTimer)
  reloadTimer = setTimeout(load, 300)
}
for (const ev of ['conversation.deleted', 'conversation.restored', 'message.trashed', 'message.restored', 'reconnect']) realtime.on(ev, reloadSoon)
onBeforeUnmount(() => clearTimeout(reloadTimer))

const canRestore = (deletedBy: { id: number } | null) => isAdmin.value || (!!deletedBy && deletedBy.id === user.value?.id)

async function run(key: string, fn: () => Promise<unknown>, ok: string) {
  busy.value = key
  try {
    await fn()
    toast.add({ title: ok, color: 'success', duration: 2000 })
    await load()
  } catch (err) {
    toast.add({ title: 'Gagal', description: errorOf(err), color: 'error' })
  } finally {
    busy.value = null
  }
}
const restoreConversation = (c: TrashConversationItem) =>
  run(`c${c.id}`, () => $fetch(`/api/conversations/${c.id}/restore`, { method: 'POST' }), 'Percakapan dipulihkan')
const restoreMessage = (m: TrashMessageItem) =>
  run(`m${m.id}`, () => $fetch('/api/messages/restore', { method: 'POST', body: { ids: [m.id] } }), 'Pesan dipulihkan')

// --- hapus permanen / kosongkan (admin, dengan konfirmasi) -----------------------------------------
type Purge =
  | { kind: 'conversation'; item: TrashConversationItem }
  | { kind: 'message'; item: TrashMessageItem }
  | { kind: 'empty' }
const purge = ref<Purge | null>(null)
const purgeOpen = computed({
  get: () => !!purge.value,
  set: (v) => {
    if (!v) purge.value = null
  },
})
const emptyConfirm = ref('')
watch(purge, () => (emptyConfirm.value = ''))
const purgeTitle = computed(() =>
  purge.value?.kind === 'empty' ? 'Kosongkan Sampah?' : purge.value?.kind === 'conversation' ? 'Hapus percakapan permanen?' : 'Hapus pesan permanen?',
)
async function confirmPurge() {
  const p = purge.value
  if (!p) return
  if (p.kind === 'empty' && emptyConfirm.value !== 'KOSONGKAN') return
  purge.value = null
  if (p.kind === 'conversation')
    await run(`c${p.item.id}`, () => $fetch(`/api/conversations/${p.item.id}/permanent`, { method: 'DELETE' }), 'Percakapan dihapus permanen')
  else if (p.kind === 'message')
    await run(`m${p.item.id}`, () => $fetch('/api/messages/permanent', { method: 'DELETE', body: { ids: [p.item.id] } }), 'Pesan dihapus permanen')
  else await run('empty', () => $fetch('/api/trash/empty', { method: 'POST', body: { confirm: 'KOSONGKAN' } }), 'Sampah dikosongkan')
}

const fmt = (iso: string) => new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
const empty = computed(() => (tab.value === 'conversation' ? !convItems.value.length : !msgItems.value.length))
const filterTitle = computed(() => (conversationFilter.value ? (msgItems.value[0]?.conversationTitle ?? `#${conversationFilter.value}`) : null))
</script>

<template>
  <div class="min-h-dvh flex flex-col">
    <AppHeader />
    <WaStatusBanner />
    <main class="flex-1 px-3 sm:px-4 py-4 sm:py-6">
      <div class="max-w-5xl mx-auto space-y-4">
        <div class="flex items-center gap-2">
          <UIcon name="i-lucide-trash-2" class="size-6 text-primary" />
          <h1 class="text-xl font-semibold">Sampah</h1>
          <UButton
            v-if="isAdmin"
            class="ml-auto"
            size="sm"
            color="error"
            variant="soft"
            icon="i-lucide-trash"
            :loading="busy === 'empty'"
            :disabled="!counts.conversations && !counts.messages"
            @click="purge = { kind: 'empty' }"
          >
            Kosongkan Sampah
          </UButton>
        </div>
        <p class="text-sm text-muted">
          Isi Sampah tidak dihapus otomatis. Pesan baru dari chat yang percakapannya ada di Sampah memulihkannya ke inbox.
          Chat di WhatsApp tidak ikut terhapus.
        </p>

        <div class="flex flex-wrap items-center gap-1">
          <UButton size="sm" :color="tab === 'conversation' ? 'primary' : 'neutral'" :variant="tab === 'conversation' ? 'soft' : 'ghost'" @click="tab = 'conversation'">
            Percakapan <UBadge size="sm" color="neutral" variant="subtle">{{ counts.conversations }}</UBadge>
          </UButton>
          <UButton size="sm" :color="tab === 'message' ? 'primary' : 'neutral'" :variant="tab === 'message' ? 'soft' : 'ghost'" @click="tab = 'message'">
            Pesan <UBadge size="sm" color="neutral" variant="subtle">{{ counts.messages }}</UBadge>
          </UButton>
          <UBadge v-if="tab === 'message' && conversationFilter" color="neutral" variant="outline" class="ml-2 gap-1">
            {{ filterTitle }}
            <button type="button" aria-label="Hapus filter percakapan" @click="conversationFilter = null">
              <UIcon name="i-lucide-x" class="size-3" />
            </button>
          </UBadge>
        </div>

        <div v-if="loading" class="text-center text-muted text-sm py-10">Memuat…</div>
        <div v-else-if="empty" class="text-center text-muted text-sm py-10">
          <UIcon name="i-lucide-trash-2" class="size-8 mb-2" />
          <p>Sampah kosong.</p>
        </div>

        <ul v-else-if="tab === 'conversation'" class="rounded-lg border border-default divide-y divide-default bg-default">
          <li v-for="c in convItems" :key="c.id" class="flex flex-col sm:flex-row sm:items-center gap-2 px-3 sm:px-4 py-3">
            <div class="flex-1 min-w-0 space-y-0.5">
              <div class="flex items-center gap-2">
                <UIcon :name="c.type === 'group' ? 'i-lucide-users' : 'i-lucide-user'" class="size-4 text-muted shrink-0" />
                <span class="font-medium truncate">{{ c.title }}</span>
                <span class="text-xs text-muted shrink-0">{{ c.messageCount }} pesan</span>
              </div>
              <div v-if="c.lastMessagePreview" class="text-sm text-muted truncate">{{ c.lastMessagePreview }}</div>
              <div class="text-xs text-muted">Dihapus {{ c.deletedBy ? `oleh ${c.deletedBy.name}` : '' }} · {{ fmt(c.deletedAt) }}</div>
            </div>
            <div class="flex gap-1 shrink-0">
              <UButton
                v-if="canRestore(c.deletedBy)"
                size="sm"
                color="primary"
                variant="soft"
                icon="i-lucide-undo-2"
                :loading="busy === `c${c.id}`"
                @click="restoreConversation(c)"
              >
                Pulihkan
              </UButton>
              <UButton v-if="isAdmin" size="sm" color="error" variant="ghost" icon="i-lucide-trash" @click="purge = { kind: 'conversation', item: c }">
                <span class="hidden sm:inline">Hapus permanen</span>
              </UButton>
            </div>
          </li>
        </ul>

        <ul v-else class="rounded-lg border border-default divide-y divide-default bg-default">
          <li v-for="m in msgItems" :key="m.id" class="flex flex-col sm:flex-row sm:items-center gap-2 px-3 sm:px-4 py-3">
            <div class="flex-1 min-w-0 space-y-0.5">
              <div class="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                <NuxtLink :to="{ path: '/', query: { c: m.conversationId } }" class="font-medium text-default hover:underline truncate">
                  {{ m.conversationTitle }}
                </NuxtLink>
                <span>{{ m.direction === 'out' ? 'Pesan keluar' : (m.senderName ?? 'Pelanggan') }} · {{ fmt(m.at) }}</span>
                <span v-if="m.ticket" class="font-mono">#{{ m.ticket.number }}</span>
              </div>
              <div class="text-sm line-clamp-2 whitespace-pre-line">{{ m.body || `(${m.type})` }}</div>
              <div class="text-xs text-muted">Dihapus {{ m.deletedBy ? `oleh ${m.deletedBy.name}` : '' }} · {{ fmt(m.deletedAt) }}</div>
            </div>
            <div class="flex gap-1 shrink-0">
              <UButton
                v-if="canRestore(m.deletedBy)"
                size="sm"
                color="primary"
                variant="soft"
                icon="i-lucide-undo-2"
                :loading="busy === `m${m.id}`"
                @click="restoreMessage(m)"
              >
                Pulihkan
              </UButton>
              <UButton v-if="isAdmin" size="sm" color="error" variant="ghost" icon="i-lucide-trash" @click="purge = { kind: 'message', item: m }">
                <span class="hidden sm:inline">Hapus permanen</span>
              </UButton>
            </div>
          </li>
        </ul>

        <div v-if="nextCursor" class="text-center">
          <UButton color="neutral" variant="ghost" :loading="loadingMore" @click="loadMore">Muat lagi</UButton>
        </div>
      </div>
    </main>

    <UModal v-model:open="purgeOpen" :title="purgeTitle">
      <template #body>
        <div class="space-y-3 text-sm">
          <template v-if="purge?.kind === 'empty'">
            <p>
              Semua isi Sampah ({{ counts.conversations }} percakapan dan {{ counts.messages }} pesan) beserta lampirannya akan dihapus
              permanen. Tindakan ini tidak bisa dibatalkan.
            </p>
            <UFormField label="Ketik KOSONGKAN untuk konfirmasi">
              <UInput v-model="emptyConfirm" class="w-full" autofocus @keydown.enter="confirmPurge" />
            </UFormField>
          </template>
          <template v-else-if="purge?.kind === 'conversation'">
            <p>
              <b>{{ purge.item.title }}</b>: {{ purge.item.messageCount }} pesan, lampiran, catatan, dan tiketnya akan dihapus permanen.
              Tindakan ini tidak bisa dibatalkan.
            </p>
          </template>
          <template v-else-if="purge?.kind === 'message'">
            <p>Pesan ini dan lampirannya akan dihapus permanen. Tindakan ini tidak bisa dibatalkan.</p>
          </template>
          <p class="text-muted">Chat di WhatsApp tidak ikut terhapus.</p>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton color="neutral" variant="ghost" @click="purge = null">Batal</UButton>
          <UButton
            color="error"
            icon="i-lucide-trash"
            :disabled="purge?.kind === 'empty' && emptyConfirm !== 'KOSONGKAN'"
            @click="confirmPurge"
          >
            Hapus permanen
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
