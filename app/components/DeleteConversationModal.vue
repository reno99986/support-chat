<script setup lang="ts">
/** Konfirmasi hapus percakapan (admin). Hanya menghapus data di SupportChat, bukan di WhatsApp. */
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ conversation: { id: number; title: string } | null }>()
const emit = defineEmits<{ deleted: [id: number] }>()

const toast = useToast()
const deleting = ref(false)

async function confirmDelete() {
  const c = props.conversation
  if (!c || deleting.value) return
  deleting.value = true
  try {
    await $fetch(`/api/conversations/${c.id}`, { method: 'DELETE' })
    toast.add({ title: 'Percakapan dihapus', description: c.title, color: 'success' })
    open.value = false
    emit('deleted', c.id)
  } catch (err) {
    toast.add({
      title: 'Gagal menghapus percakapan',
      description: (err as { data?: { message?: string } }).data?.message ?? 'Coba lagi.',
      color: 'error',
    })
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <UModal v-model:open="open" title="Hapus percakapan?" :description="conversation?.title">
    <template #body>
      <div class="space-y-2 text-sm">
        <p>Semua pesan, lampiran, dan catatan internal percakapan ini akan dihapus permanen dari SupportChat. Tindakan ini tidak bisa dibatalkan.</p>
        <p class="text-muted">Chat di WhatsApp tidak ikut terhapus. Kalau pelanggan mengirim pesan lagi, percakapan baru akan muncul di inbox.</p>
      </div>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2 w-full">
        <UButton color="neutral" variant="ghost" @click="open = false">Batal</UButton>
        <UButton color="error" icon="i-lucide-trash-2" :loading="deleting" @click="confirmDelete">Hapus permanen</UButton>
      </div>
    </template>
  </UModal>
</template>
