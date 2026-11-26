<script setup lang="ts">
import type { ChatMessage } from '#shared/types/api'

const props = defineProps<{ conversationId: number; replyTo: ChatMessage | null }>()
const emit = defineEmits<{ sent: [message: ChatMessage]; cancelReply: []; typing: [] }>()

const text = ref('')
const file = ref<File | null>(null)
const filePreview = ref<string | null>(null)
const sending = ref(false)
const input = ref<{ textareaRef?: HTMLTextAreaElement } | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const toast = useToast()
const { me, load: loadMe } = useMe()
onMounted(() => loadMe().catch(() => {}))

const MAX_TEXT = 4096
const MAX_CAPTION = 1024
const maxChars = computed(() => (file.value ? MAX_CAPTION : MAX_TEXT))
const canSend = computed(
  () => !sending.value && text.value.length <= maxChars.value && (!!file.value || text.value.trim().length > 0),
)

function setFile(f: File | null) {
  if (filePreview.value) URL.revokeObjectURL(filePreview.value)
  filePreview.value = null
  file.value = null
  if (!f) return
  const maxMb = me.value?.uploadMaxMb ?? 16
  if (f.size > maxMb * 1024 * 1024) {
    toast.add({ title: 'File terlalu besar', description: `Ukuran maksimal ${maxMb} MB.`, color: 'error' })
    return
  }
  file.value = f
  if (/^image\/(jpeg|png|webp|gif)$/.test(f.type)) filePreview.value = URL.createObjectURL(f)
  nextTick(() => input.value?.textareaRef?.focus())
}
onBeforeUnmount(() => setFile(null))
defineExpose({ setFile })

function onPick(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0]
  setFile(f ?? null)
  if (fileInput.value) fileInput.value.value = ''
}

function onPaste(e: ClipboardEvent) {
  const f = [...(e.clipboardData?.files ?? [])][0]
  if (f) {
    e.preventDefault()
    setFile(f)
  }
}

async function send() {
  if (!canSend.value) return
  sending.value = true
  const quotedMessageId = props.replyTo?.waMessageId ?? undefined
  try {
    let message: ChatMessage
    if (file.value) {
      const form = new FormData()
      form.append('file', file.value, file.value.name || 'file')
      if (text.value.trim()) form.append('caption', text.value.trim())
      if (quotedMessageId) form.append('quotedMessageId', quotedMessageId)
      message = await $fetch<ChatMessage>(`/api/conversations/${props.conversationId}/attachments`, {
        method: 'POST',
        body: form,
      })
    } else {
      message = await $fetch<ChatMessage>(`/api/conversations/${props.conversationId}/messages`, {
        method: 'POST',
        body: { text: text.value, quotedMessageId },
      })
    }
    text.value = ''
    setFile(null)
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

    <div v-if="file" class="mb-2 flex items-center gap-3 rounded bg-elevated px-3 py-2 text-sm">
      <img v-if="filePreview" :src="filePreview" alt="" class="size-12 rounded object-cover" />
      <UIcon v-else name="i-lucide-paperclip" class="size-5 text-primary" />
      <div class="min-w-0 flex-1">
        <div class="truncate font-medium">{{ file.name }}</div>
        <div class="text-xs text-muted">{{ formatBytes(file.size) }} · teks di bawah jadi caption</div>
      </div>
      <UButton icon="i-lucide-x" size="xs" color="neutral" variant="ghost" aria-label="Batal lampirkan" :disabled="sending" @click="setFile(null)" />
    </div>

    <div class="flex items-end gap-2">
      <input ref="fileInput" type="file" class="hidden" @change="onPick" />
      <UButton
        icon="i-lucide-paperclip"
        color="neutral"
        variant="ghost"
        aria-label="Lampirkan file"
        :disabled="sending"
        @click="fileInput?.click()"
      />
      <UTextarea
        ref="input"
        v-model="text"
        :rows="1"
        :maxrows="8"
        autoresize
        :placeholder="file ? 'Tambahkan caption (opsional)…' : 'Tulis balasan… (Enter kirim, Shift+Enter baris baru)'"
        class="flex-1"
        :disabled="sending"
        @keydown="onKeydown"
        @paste="onPaste"
      />
      <UButton icon="i-lucide-send-horizontal" :loading="sending" :disabled="!canSend" aria-label="Kirim" @click="send" />
    </div>
    <div
      v-if="text.length > maxChars - 200"
      class="text-xs mt-1 text-right"
      :class="text.length > maxChars ? 'text-error' : 'text-muted'"
    >
      {{ text.length }}/{{ maxChars }}
    </div>
  </div>
</template>
