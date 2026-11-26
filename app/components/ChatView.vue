<script setup lang="ts">
import type { ChatMessage, ConversationDetail, MessageListResponse } from '#shared/types/api'

const props = defineProps<{ conversationId: number }>()
const emit = defineEmits<{ back: []; read: [] }>()

const conversation = ref<ConversationDetail | null>(null)
const items = ref<ChatMessage[]>([])
const hasMore = ref(false)
const loading = ref(true)
const loadingOlder = ref(false)
const error = ref('')
const scroller = ref<HTMLElement | null>(null)

const isGroup = computed(() => conversation.value?.type === 'group')
const subtitle = computed(() => {
  const c = conversation.value
  if (!c) return ''
  return c.type === 'group' ? 'Grup WhatsApp' : (c.phone ? `+${c.phone}` : c.chatId)
})

function isNearBottom() {
  const el = scroller.value
  return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 120
}

async function scrollToBottom() {
  await nextTick()
  if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight
}

async function markRead() {
  if (!conversation.value?.unreadCount) return
  await $fetch(`/api/conversations/${props.conversationId}/read`, { method: 'POST' }).catch(() => {})
  if (conversation.value) conversation.value.unreadCount = 0
  emit('read')
}

async function load() {
  loading.value = true
  error.value = ''
  items.value = []
  try {
    const [detail, page] = await Promise.all([
      $fetch<ConversationDetail>(`/api/conversations/${props.conversationId}`),
      $fetch<MessageListResponse>(`/api/conversations/${props.conversationId}/messages`),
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

/** Ambil halaman terbaru lalu gabungkan (dipakai polling sampai SSE tersedia di milestone 3). */
async function refresh() {
  if (loading.value) return
  const stick = isNearBottom()
  const [detail, page] = await Promise.all([
    $fetch<ConversationDetail>(`/api/conversations/${props.conversationId}`),
    $fetch<MessageListResponse>(`/api/conversations/${props.conversationId}/messages`),
  ]).catch(() => [null, null] as const)
  if (!detail || !page) return
  conversation.value = detail
  const byId = new Map(items.value.map((m) => [m.id, m]))
  for (const m of page.items) byId.set(m.id, m)
  items.value = [...byId.values()].sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id)
  if (stick) await scrollToBottom()
  await markRead()
}

async function loadOlder() {
  if (!hasMore.value || loadingOlder.value || !items.value.length) return
  loadingOlder.value = true
  const el = scroller.value
  const prevHeight = el?.scrollHeight ?? 0
  try {
    const page = await $fetch<MessageListResponse>(`/api/conversations/${props.conversationId}/messages`, {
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

function onScroll() {
  if (scroller.value && scroller.value.scrollTop < 80) loadOlder()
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
defineExpose({ refresh })
</script>

<template>
  <div class="flex flex-col h-full min-h-0">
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
        <div class="min-w-0">
          <div class="font-medium truncate">{{ conversation.title }}</div>
          <div class="text-xs text-muted truncate">{{ subtitle }}</div>
        </div>
        <UBadge v-if="conversation.status === 'resolved'" class="ml-auto" color="neutral" variant="subtle">
          Selesai
        </UBadge>
      </template>
    </div>

    <div ref="scroller" class="flex-1 overflow-y-auto px-3 sm:px-6 py-4 bg-muted/40" @scroll.passive="onScroll">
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
          <MessageBubble v-for="m in g.messages" :key="m.id" :message="m" :is-group="isGroup" />
        </div>
      </template>
    </div>

    <div class="border-t border-default px-4 py-3 text-sm text-muted text-center shrink-0">
      Membalas dari web tersedia di milestone 3.
    </div>
  </div>
</template>
