<script setup lang="ts">
import type { ChatMessage } from '#shared/types/api'

const props = defineProps<{ conversationId: number; replyTo: ChatMessage | null }>()
const emit = defineEmits<{ sent: [message: ChatMessage]; cancelReply: []; typing: [] }>()

const text = ref('')
const sending = ref(false)
const input = ref<{ textareaRef?: HTMLTextAreaElement } | null>(null)
const toast = useToast()

const MAX = 4096
const canSend = computed(() => text.value.trim().length > 0 && text.value.length <= MAX && !sending.value)

async function send() {
  if (!canSend.value) return
  sending.value = true
  try {
    const message = await $fetch<ChatMessage>(`/api/conversations/${props.conversationId}/messages`, {
      method: 'POST',
      body: { text: text.value, quotedMessageId: props.replyTo?.waMessageId ?? undefined },
    })
    text.value = ''
    emit('sent', message)
  } catch (err: unknown) {
    const e = err as { data?: { message?: string } }
    toast.add({ title: 'Pesan gagal dikirim', description: e.data?.message ?? 'Coba lagi.', color: 'error' })
  } finally {
    sending.value = false
    nextTick(() => input.value?.textareaRef?.focus())
  }
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    send()
  }
}

watch(text, (v, old) => {
  if (v.length > (old?.length ?? 0)) emit('typing')
})
watch(
  () => props.replyTo,
  (r) => r && nextTick(() => input.value?.textareaRef?.focus()),
)
</script>

<template>
  <div class="border-t border-default px-3 py-2 shrink-0">
    <div v-if="replyTo" class="mb-2 flex items-start gap-2 rounded bg-elevated px-3 py-1.5 text-sm">
      <UIcon name="i-lucide-reply" class="size-4 mt-0.5 text-primary shrink-0" />
      <div class="min-w-0 flex-1">
        <div class="text-xs font-medium text-primary">
          Membalas {{ replyTo.direction === 'out' ? 'pesan kita' : (replyTo.senderName ?? 'pelanggan') }}
        </div>
        <div class="truncate text-muted">{{ replyTo.body ?? '(lampiran)' }}</div>
      </div>
      <UButton icon="i-lucide-x" size="xs" color="neutral" variant="ghost" aria-label="Batal membalas" @click="emit('cancelReply')" />
    </div>
    <div class="flex items-end gap-2">
      <UTextarea
        ref="input"
        v-model="text"
        :rows="1"
        :maxrows="8"
        autoresize
        placeholder="Tulis balasan… (Enter kirim, Shift+Enter baris baru)"
        class="flex-1"
        :disabled="sending"
        @keydown="onKeydown"
      />
      <UButton icon="i-lucide-send-horizontal" :loading="sending" :disabled="!canSend" aria-label="Kirim" @click="send" />
    </div>
    <div v-if="text.length > MAX - 200" class="text-xs mt-1 text-right" :class="text.length > MAX ? 'text-error' : 'text-muted'">
      {{ text.length }}/{{ MAX }}
    </div>
  </div>
</template>
