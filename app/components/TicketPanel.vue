<script setup lang="ts">
import type { TicketSummary } from '#shared/types/api'

/** Panel kanan di chat: tiket percakapan ini, lalu detailnya. */
const props = defineProps<{ conversationId: number }>()
const selected = defineModel<number | null>('selected', { default: null })
const emit = defineEmits<{ close: []; openMessage: [messageId: number] }>()

const realtime = useRealtime()
const items = ref<TicketSummary[]>([])
const loading = ref(true)
const showResolved = ref(false)

async function load() {
  items.value = await $fetch<TicketSummary[]>(`/api/conversations/${props.conversationId}/tickets`).catch(() => items.value)
  loading.value = false
}
watch(() => props.conversationId, () => {
  loading.value = true
  load()
}, { immediate: true })
realtime.on('tickets.changed', (d: { conversationId: number }) => {
  if (d.conversationId === props.conversationId) load()
})
realtime.on('reconnect', load)

const active = computed(() => items.value.filter((t) => isActiveTicket(t.status)))
const resolved = computed(() => items.value.filter((t) => !isActiveTicket(t.status)))
</script>

<template>
  <div class="h-full flex flex-col bg-default">
    <div class="flex items-center gap-2 px-3 h-14 border-b border-default shrink-0">
      <UButton
        v-if="selected"
        icon="i-lucide-arrow-left"
        color="neutral"
        variant="ghost"
        size="sm"
        aria-label="Kembali ke daftar tiket"
        @click="selected = null"
      />
      <UIcon v-else name="i-lucide-ticket" class="size-5 text-primary ml-1" />
      <span class="font-medium flex-1 truncate">{{ selected ? 'Detail tiket' : 'Tiket percakapan ini' }}</span>
      <UButton icon="i-lucide-x" color="neutral" variant="ghost" size="sm" aria-label="Tutup" @click="emit('close')" />
    </div>

    <div class="flex-1 overflow-y-auto p-3">
      <TicketDetailView
        v-if="selected"
        :ticket-id="selected"
        compact
        @open-message="(_c, m) => emit('openMessage', m)"
        @deleted="selected = null"
      />
      <template v-else>
        <div v-if="loading" class="text-center text-muted text-sm py-6">Memuat…</div>
        <div v-else-if="!items.length" class="text-center text-muted text-sm py-6 space-y-2">
          <UIcon name="i-lucide-ticket" class="size-8" />
          <p>Belum ada tiket.</p>
          <p class="text-xs">Klik kanan / tahan pesan → <b>Pilih beberapa pesan</b> → <b>Buat tiket</b>.</p>
        </div>
        <div v-else class="space-y-2">
          <button
            v-for="t in active"
            :key="t.id"
            type="button"
            class="w-full text-left rounded-md border border-default p-3 hover:bg-elevated/60 space-y-1.5"
            @click="selected = t.id"
          >
            <div class="flex items-center gap-2">
              <TicketBadge :number="t.number" :status="t.status" />
              <UBadge size="sm" :color="TICKET_PRIORITY[t.priority].color" variant="outline">{{ TICKET_PRIORITY[t.priority].label }}</UBadge>
              <span class="ml-auto text-xs text-muted">{{ shortAge(t.createdAt) }}</span>
            </div>
            <div class="text-sm font-medium line-clamp-2">{{ t.title }}</div>
            <div class="text-xs text-muted">
              {{ TICKET_STATUS[t.status].label }} · {{ t.messageCount }} pesan ·
              {{ t.assignee ? t.assignee.name : 'belum ada penanggung jawab' }}
            </div>
          </button>
          <UButton
            v-if="resolved.length"
            size="xs"
            color="neutral"
            variant="link"
            :icon="showResolved ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
            @click="showResolved = !showResolved"
          >
            {{ resolved.length }} tiket selesai / dibatalkan
          </UButton>
          <template v-if="showResolved">
            <button
              v-for="t in resolved"
              :key="t.id"
              type="button"
              class="w-full text-left rounded-md border border-default p-2.5 hover:bg-elevated/60 opacity-80"
              @click="selected = t.id"
            >
              <div class="flex items-center gap-2">
                <TicketBadge :number="t.number" :status="t.status" />
                <span class="text-sm truncate">{{ t.title }}</span>
              </div>
            </button>
          </template>
        </div>
      </template>
    </div>
  </div>
</template>
