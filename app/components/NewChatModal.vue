<script setup lang="ts">
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ created: [id: number] }>()

const toast = useToast()
const phone = ref('')
const name = ref('')
const saving = ref(false)
const error = ref('')

watch(open, (v) => {
  if (v) {
    phone.value = ''
    name.value = ''
    error.value = ''
  }
})

let opened = false
/** Setelah chat dibuat, fokus pindah ke kotak balasan (bukan kembali ke tombol "Chat baru"). */
function onCloseAutoFocus(e: Event) {
  if (!opened) return
  opened = false
  e.preventDefault()
  setTimeout(() => document.querySelector<HTMLTextAreaElement>('main textarea')?.focus(), 50)
}

async function submit() {
  if (!phone.value.trim() || saving.value) return
  saving.value = true
  error.value = ''
  try {
    const res = await $fetch<{ id: number; created: boolean }>('/api/conversations', {
      method: 'POST',
      body: { phone: phone.value, name: name.value || null },
    })
    if (!res.created) toast.add({ title: 'Percakapan dengan nomor ini sudah ada', color: 'info' })
    opened = true
    open.value = false
    emit('created', res.id)
  } catch (err) {
    error.value = (err as { data?: { message?: string } }).data?.message ?? 'Gagal membuat chat. Coba lagi.'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="Chat baru"
    description="Kirim pesan ke nomor yang belum ada di inbox."
    :content="{ onCloseAutoFocus }"
  >
    <template #body>
      <form id="new-chat-form" class="space-y-4" @submit.prevent="submit">
        <UFormField label="Nomor WhatsApp" required help="Contoh: 0812 3456 7890 atau +62 812 3456 7890">
          <UInput v-model="phone" type="tel" inputmode="tel" class="w-full" autocomplete="off" autofocus placeholder="08…" />
        </UFormField>
        <UFormField label="Nama (opsional)" help="Disimpan sebagai nama tampilan kontak.">
          <UInput v-model="name" class="w-full" :maxlength="191" autocomplete="off" />
        </UFormField>
        <p v-if="error" class="text-sm text-error">{{ error }}</p>
      </form>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2 w-full">
        <UButton color="neutral" variant="ghost" @click="open = false">Batal</UButton>
        <UButton type="submit" form="new-chat-form" icon="i-lucide-message-square-plus" :loading="saving" :disabled="!phone.trim()">
          Buka chat
        </UButton>
      </div>
    </template>
  </UModal>
</template>
