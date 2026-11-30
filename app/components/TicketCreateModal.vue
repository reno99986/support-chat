<script setup lang="ts">
import type { ChatMessage, MessageStatus, TicketMutationResponse, TicketPriority } from '#shared/types/api'

/** Form buat tiket dari pesan-pesan pilihan (SPEC-UPDATE-02 §E.2). */
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ conversationId: number; messages: ChatMessage[] }>()
const emit = defineEmits<{ created: [res: TicketMutationResponse] }>()

const toast = useToast()
const { user } = useUserSession()
const staff = useStaffOptions()

const title = ref('')
const description = ref('')
const priority = ref<TicketPriority>('normal')
const assignee = ref<number | 'none'>('none')
const status = ref<MessageStatus>('in_progress')
const saving = ref(false)
const error = ref('')

watch(open, (v) => {
  if (!v) return
  const first = props.messages.find((m) => m.body?.trim())
  title.value = (first?.body ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
  description.value = ''
  priority.value = 'normal'
  assignee.value = user.value?.id ?? 'none'
  status.value = 'in_progress'
  error.value = ''
})

const priorityItems = TICKET_PRIORITY_ORDER.map((p) => ({ label: TICKET_PRIORITY[p].label, value: p, icon: TICKET_PRIORITY[p].icon }))
const statusItems = MESSAGE_STATUS_ORDER.map((s) => ({ label: MESSAGE_STATUS[s].label, value: s, icon: MESSAGE_STATUS[s].icon }))
const assigneeItems = computed(() => [
  { label: 'Belum ditentukan', value: 'none' as const },
  ...(staff.value ?? []).map((u) => ({ label: u.id === user.value?.id ? `${u.name} (saya)` : u.name, value: u.id })),
])
/** Pesan yang sudah ada di tiket lain — ditampilkan sebagai peringatan, server tetap menolak. */
const taken = computed(() => props.messages.filter((m) => m.ticket))

async function submit() {
  if (!title.value.trim() || saving.value) return
  saving.value = true
  error.value = ''
  try {
    const res = await $fetch<TicketMutationResponse>('/api/tickets', {
      method: 'POST',
      body: {
        conversationId: props.conversationId,
        messageIds: props.messages.map((m) => m.id),
        title: title.value,
        description: description.value || null,
        priority: priority.value,
        assigneeUserId: assignee.value === 'none' ? null : assignee.value,
        status: status.value,
      },
    })
    toast.add({ title: `Tiket #${res.ticket.number} dibuat`, description: res.ticket.title, color: 'success' })
    open.value = false
    emit('created', res)
  } catch (err) {
    error.value = (err as { data?: { message?: string } }).data?.message ?? 'Gagal membuat tiket. Coba lagi.'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal v-model:open="open" title="Buat tiket" :description="`${messages.length} pesan dipilih`">
    <template #body>
      <form id="ticket-create-form" class="space-y-4" @submit.prevent="submit">
        <UFormField label="Judul" required>
          <UInput v-model="title" class="w-full" :maxlength="191" autofocus placeholder="Ringkasan masalah" />
        </UFormField>
        <UFormField label="Deskripsi">
          <UTextarea v-model="description" class="w-full" :rows="3" autoresize placeholder="Opsional: detail, langkah, catatan" />
        </UFormField>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <UFormField label="Status awal">
            <USelect v-model="status" :items="statusItems" class="w-full" />
          </UFormField>
          <UFormField label="Prioritas">
            <USelect v-model="priority" :items="priorityItems" class="w-full" />
          </UFormField>
          <UFormField label="Penanggung jawab">
            <USelect v-model="assignee" :items="assigneeItems" class="w-full" />
          </UFormField>
        </div>
        <div class="rounded-md border border-default divide-y divide-default max-h-40 overflow-y-auto text-sm">
          <div v-for="m in messages" :key="m.id" class="px-3 py-1.5 flex gap-2">
            <span class="text-muted shrink-0">{{ formatTime(m.at) }}</span>
            <span class="truncate">
              <span v-if="m.senderName" class="font-medium">{{ m.senderName }}: </span>{{ m.body ?? '(lampiran)' }}
            </span>
            <UBadge v-if="m.ticket" size="sm" color="warning" variant="subtle" class="ml-auto shrink-0">#{{ m.ticket.number }}</UBadge>
          </div>
        </div>
        <p v-if="taken.length" class="text-sm text-warning">
          {{ taken.length }} pesan sudah ada di tiket lain. Keluarkan dari pilihan, atau keluarkan dulu dari tiketnya.
        </p>
        <p v-if="error" class="text-sm text-error">{{ error }}</p>
      </form>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2 w-full">
        <UButton color="neutral" variant="ghost" @click="open = false">Batal</UButton>
        <UButton
          type="submit"
          form="ticket-create-form"
          icon="i-lucide-ticket"
          :loading="saving"
          :disabled="!title.trim() || !!taken.length"
        >
          Buat tiket
        </UButton>
      </div>
    </template>
  </UModal>
</template>
