<script setup lang="ts">
import type { MessageStatus, TicketStatus, TicketDetail, TicketEvent, TicketMutationResponse, TicketPriority } from '#shared/types/api'

/** Detail tiket: edit judul/deskripsi/status/prioritas/penanggung jawab, daftar pesan, riwayat. */
const props = defineProps<{ ticketId: number; compact?: boolean }>()
const emit = defineEmits<{
  /** Lompat ke pesan di chat. */
  openMessage: [conversationId: number, messageId: number]
  deleted: []
  changed: [res: TicketMutationResponse]
}>()

const toast = useToast()
const { user } = useUserSession()
const staff = useStaffOptions()
const realtime = useRealtime()
const errorOf = (err: unknown) => (err as { data?: { message?: string } }).data?.message ?? 'Coba lagi.'

const ticket = ref<TicketDetail | null>(null)
const loading = ref(true)
const error = ref('')
const saving = ref(false)

async function load() {
  try {
    ticket.value = await $fetch<TicketDetail>(`/api/tickets/${props.ticketId}`)
    error.value = ''
  } catch (err) {
    error.value = (err as { statusCode?: number }).statusCode === 404 ? 'Tiket tidak ditemukan (mungkin sudah dihapus).' : 'Gagal memuat tiket.'
  } finally {
    loading.value = false
  }
}
watch(() => props.ticketId, () => {
  loading.value = true
  load()
}, { immediate: true })
realtime.on('tickets.changed', (d: { conversationId: number; ticketId?: number }) => {
  if (ticket.value && (d.ticketId === props.ticketId || (!d.ticketId && d.conversationId === ticket.value.conversationId))) load()
})
realtime.on('reconnect', load)

async function patch(body: Record<string, unknown>) {
  if (!ticket.value) return
  saving.value = true
  try {
    const res = await $fetch<TicketMutationResponse>(`/api/tickets/${ticket.value.id}`, { method: 'PATCH', body })
    ticket.value = res.ticket
    if (res.skipped) {
      toast.add({
        title: `${res.skipped} pesan tidak ikut berubah`,
        description: 'Pesan itu diselesaikan staff lain; hanya penyelesainya atau admin yang bisa membukanya lagi.',
        color: 'warning',
      })
    }
    emit('changed', res)
  } catch (err) {
    toast.add({ title: 'Gagal mengubah tiket', description: errorOf(err), color: 'error' })
  } finally {
    saving.value = false
  }
}

// --- judul & deskripsi ------------------------------------------------------------------------------
const editingTitle = ref(false)
const titleDraft = ref('')
function startTitle() {
  titleDraft.value = ticket.value?.title ?? ''
  editingTitle.value = true
}
async function saveTitle() {
  if (!titleDraft.value.trim()) return
  await patch({ title: titleDraft.value })
  editingTitle.value = false
}
const editingDesc = ref(false)
const descDraft = ref('')
function startDesc() {
  descDraft.value = ticket.value?.description ?? ''
  editingDesc.value = true
}
async function saveDesc() {
  await patch({ description: descDraft.value || null })
  editingDesc.value = false
}

// --- pilihan ----------------------------------------------------------------------------------------
const statusItems = TICKET_STATUS_ORDER.map((s) => ({ label: TICKET_STATUS[s].label, value: s, icon: TICKET_STATUS[s].icon }))
const priorityItems = TICKET_PRIORITY_ORDER.map((p) => ({ label: TICKET_PRIORITY[p].label, value: p, icon: TICKET_PRIORITY[p].icon }))
const assigneeItems = computed(() => [
  { label: 'Belum ditentukan', value: 'none' as const },
  ...(staff.value ?? []).map((u) => ({ label: u.id === user.value?.id ? `${u.name} (saya)` : u.name, value: u.id })),
])
const statusModel = computed({
  get: () => ticket.value?.status ?? 'open',
  set: (v: TicketStatus) => v !== ticket.value?.status && patch({ status: v }),
})
const priorityModel = computed({
  get: () => ticket.value?.priority ?? 'normal',
  set: (v: TicketPriority) => v !== ticket.value?.priority && patch({ priority: v }),
})
const assigneeModel = computed<number | 'none'>({
  get: () => ticket.value?.assignee?.id ?? 'none',
  set: (v) => {
    const next = v === 'none' ? null : v
    if (next !== (ticket.value?.assignee?.id ?? null)) patch({ assigneeUserId: next })
  },
})
const canReopen = computed(
  () =>
    ticket.value?.status !== 'resolved' ||
    !ticket.value.resolvedBy ||
    ticket.value.resolvedBy.id === user.value?.id ||
    user.value?.role === 'admin',
)

// --- pesan ------------------------------------------------------------------------------------------
async function removeMessage(id: number) {
  if (!ticket.value) return
  try {
    const res = await $fetch<TicketMutationResponse>(`/api/tickets/${ticket.value.id}/messages`, {
      method: 'DELETE',
      body: { messageIds: [id] },
    })
    ticket.value = res.ticket
    emit('changed', res)
  } catch (err) {
    toast.add({ title: 'Gagal mengeluarkan pesan', description: errorOf(err), color: 'error' })
  }
}

// --- hapus (admin) ----------------------------------------------------------------------------------
const confirmDelete = ref(false)
const deleting = ref(false)
async function deleteTicket() {
  if (!ticket.value) return
  deleting.value = true
  try {
    await $fetch(`/api/tickets/${ticket.value.id}`, { method: 'DELETE' })
    toast.add({ title: `Tiket #${ticket.value.number} dihapus`, color: 'success' })
    confirmDelete.value = false
    emit('deleted')
  } catch (err) {
    toast.add({ title: 'Gagal menghapus tiket', description: errorOf(err), color: 'error' })
  } finally {
    deleting.value = false
  }
}

// --- riwayat ----------------------------------------------------------------------------------------
const statusName = (s: unknown) => TICKET_STATUS[s as TicketStatus]?.label ?? String(s)
const priorityName = (p: unknown) => TICKET_PRIORITY[p as TicketPriority]?.label ?? String(p)
function describe(e: TicketEvent): string {
  const d = e.data
  const n = (d.messageIds as number[] | undefined)?.length ?? 0
  switch (e.type) {
    case 'created':
      return `membuat tiket dengan ${n} pesan`
    case 'status':
      return d.auto
        ? `Tiket otomatis ${statusName(d.to).toLowerCase()} (semua pesan selesai)`
        : `mengubah status: ${statusName(d.from)} → ${statusName(d.to)}${d.bulk ? ' (Selesaikan semua)' : ''}`
    case 'priority':
      return `mengubah prioritas: ${priorityName(d.from)} → ${priorityName(d.to)}`
    case 'assignee':
      return `mengganti penanggung jawab: ${(d.fromName as string) ?? '—'} → ${(d.toName as string) ?? '—'}`
    case 'title':
      return `mengganti judul: "${d.to}"`
    case 'description':
      return 'mengubah deskripsi'
    case 'messages_added':
      return `menambahkan ${n} pesan`
    case 'messages_removed':
      return `mengeluarkan ${n} pesan`
  }
}
const fmtDateTime = (iso: string) => new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
</script>

<template>
  <div v-if="loading" class="p-6 text-center text-muted text-sm">Memuat tiket…</div>
  <div v-else-if="error" class="p-6 text-center text-error text-sm">{{ error }}</div>
  <div v-else-if="ticket" class="space-y-5" :class="compact ? 'text-sm' : ''">
    <!-- judul -->
    <div class="space-y-1">
      <div class="flex items-center gap-2 text-xs text-muted">
        <span class="font-mono font-medium text-highlighted">#{{ ticket.number }}</span>
        <span>·</span>
        <span class="truncate">{{ ticket.conversationTitle }}</span>
        <UButton
          class="ml-auto"
          size="xs"
          color="neutral"
          variant="link"
          icon="i-lucide-message-square"
          @click="emit('openMessage', ticket.conversationId, ticket.messages[0]?.id ?? 0)"
        >
          Buka chat
        </UButton>
      </div>
      <form v-if="editingTitle" class="flex gap-2" @submit.prevent="saveTitle">
        <UInput v-model="titleDraft" class="flex-1" :maxlength="191" autofocus @keydown.esc="editingTitle = false" />
        <UButton type="submit" size="sm" :loading="saving">Simpan</UButton>
      </form>
      <button v-else type="button" class="text-left font-semibold hover:underline" :class="compact ? 'text-base' : 'text-lg'" @click="startTitle">
        {{ ticket.title }}
      </button>
    </div>

    <!-- status, prioritas, penanggung jawab -->
    <div class="grid gap-3" :class="compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-3'">
      <UFormField label="Status">
        <USelect v-model="statusModel" :items="statusItems" class="w-full" :disabled="saving || !canReopen" />
      </UFormField>
      <UFormField label="Prioritas">
        <USelect v-model="priorityModel" :items="priorityItems" class="w-full" :disabled="saving" />
      </UFormField>
      <UFormField label="Penanggung jawab">
        <USelect v-model="assigneeModel" :items="assigneeItems" class="w-full" :disabled="saving" />
      </UFormField>
    </div>
    <p v-if="ticket.status === 'cancelled'" class="text-xs text-muted -mt-3">
      Tiket dibatalkan: pesannya kembali jadi pesan lepas dengan status terakhirnya dan bisa dipindah ke tiket lain.
    </p>
    <p v-if="!canReopen" class="text-xs text-muted -mt-3">
      Diselesaikan oleh {{ ticket.resolvedBy?.name }}. Hanya dia atau admin yang bisa membuka tiket ini lagi.
    </p>

    <!-- deskripsi -->
    <div>
      <div class="flex items-center justify-between mb-1">
        <span class="text-xs font-medium text-muted uppercase tracking-wide">Deskripsi</span>
        <UButton v-if="!editingDesc" size="xs" color="neutral" variant="ghost" icon="i-lucide-pencil" @click="startDesc">Ubah</UButton>
      </div>
      <form v-if="editingDesc" class="space-y-2" @submit.prevent="saveDesc">
        <UTextarea v-model="descDraft" class="w-full" :rows="3" autoresize autofocus />
        <div class="flex justify-end gap-2">
          <UButton size="sm" color="neutral" variant="ghost" @click="editingDesc = false">Batal</UButton>
          <UButton type="submit" size="sm" :loading="saving">Simpan</UButton>
        </div>
      </form>
      <p v-else-if="ticket.description" class="whitespace-pre-wrap text-sm">{{ ticket.description }}</p>
      <p v-else class="text-sm text-muted italic">Belum ada deskripsi.</p>
    </div>

    <!-- pesan -->
    <div>
      <div class="text-xs font-medium text-muted uppercase tracking-wide mb-1">Pesan ({{ ticket.messages.length }})</div>
      <ul class="rounded-md border border-default divide-y divide-default">
        <li v-for="m in ticket.messages" :key="m.id" class="group flex items-start gap-2 px-3 py-2 hover:bg-elevated/50">
          <UIcon
            v-if="m.status"
            :name="MESSAGE_STATUS[m.status].icon"
            class="size-4 mt-0.5 shrink-0"
            :class="MESSAGE_STATUS[m.status].text"
            :title="MESSAGE_STATUS[m.status].label"
          />
          <button type="button" class="flex-1 min-w-0 text-left" @click="emit('openMessage', ticket.conversationId, m.id)">
            <div class="text-xs text-muted">
              <span v-if="m.senderName" class="font-medium text-default">{{ m.senderName }}</span>
              {{ fmtDateTime(m.at) }}
            </div>
            <div class="text-sm line-clamp-2" :class="m.isRevoked ? 'italic text-muted' : ''">
              {{ m.isRevoked ? 'Pesan dihapus pelanggan' : (m.body ?? `(${m.type})`) }}
            </div>
          </button>
          <UButton
            v-if="ticket.messages.length > 1"
            class="opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-lucide-x"
            aria-label="Keluarkan dari tiket"
            title="Keluarkan dari tiket"
            @click="removeMessage(m.id)"
          />
        </li>
      </ul>
      <p class="text-xs text-muted mt-1">Tambah pesan: di chat, pilih pesan lalu "Tambah ke tiket".</p>
    </div>

    <!-- riwayat -->
    <div>
      <div class="text-xs font-medium text-muted uppercase tracking-wide mb-1">Riwayat</div>
      <ol class="space-y-2 border-l border-default pl-3">
        <li v-for="e in ticket.events" :key="e.id" class="text-sm">
          <div>
            <template v-if="e.user && !(e.type === 'status' && e.data.auto)"><span class="font-medium">{{ e.user.name }}</span>{{ ' ' }}</template>{{ describe(e) }}
          </div>
          <div class="text-xs text-muted">{{ fmtDateTime(e.at) }}</div>
        </li>
      </ol>
    </div>

    <div class="flex items-center justify-between text-xs text-muted border-t border-default pt-3">
      <span>Dibuat {{ ticket.createdBy ? `oleh ${ticket.createdBy.name}` : '' }} · {{ fmtDateTime(ticket.createdAt) }}</span>
      <UButton v-if="user?.role === 'admin'" size="xs" color="error" variant="ghost" icon="i-lucide-trash-2" @click="confirmDelete = true">
        Hapus tiket
      </UButton>
    </div>

    <UModal v-model:open="confirmDelete" :title="`Hapus tiket #${ticket.number}?`" description="Pesan-pesannya tetap ada dengan status terakhirnya.">
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton color="neutral" variant="ghost" @click="confirmDelete = false">Batal</UButton>
          <UButton color="error" icon="i-lucide-trash-2" :loading="deleting" @click="deleteTicket">Hapus tiket</UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
