<script setup lang="ts">
import type { CannedResponse } from '#shared/types/api'

const toast = useToast()
const { me } = useMe()
const { data: items, refresh, status } = await useFetch<CannedResponse[]>('/api/canned-responses', { default: () => [] })
useRealtime().on('canned.changed', () => refresh())

const errorOf = (err: unknown) => (err as { data?: { message?: string } }).data?.message ?? 'Terjadi kesalahan'
const search = ref('')
const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return items.value
  return items.value.filter(
    (c) => c.shortcut.includes(q) || c.title.toLowerCase().includes(q) || c.body.toLowerCase().includes(q),
  )
})

const formOpen = ref(false)
const editing = ref<CannedResponse | null>(null)
const form = reactive({ shortcut: '', title: '', body: '' })
const saving = ref(false)

function openCreate() {
  editing.value = null
  Object.assign(form, { shortcut: '', title: '', body: '' })
  formOpen.value = true
}
function openEdit(c: CannedResponse) {
  editing.value = c
  Object.assign(form, { shortcut: c.shortcut, title: c.title, body: c.body })
  formOpen.value = true
}

async function save() {
  saving.value = true
  try {
    if (editing.value) {
      await $fetch(`/api/canned-responses/${editing.value.id}`, { method: 'PATCH', body: { ...form } })
      toast.add({ title: 'Template diperbarui', color: 'success' })
    } else {
      await $fetch('/api/canned-responses', { method: 'POST', body: { ...form } })
      toast.add({ title: 'Template ditambahkan', color: 'success' })
    }
    formOpen.value = false
    await refresh()
  } catch (err) {
    toast.add({ title: 'Gagal menyimpan', description: errorOf(err), color: 'error' })
  } finally {
    saving.value = false
  }
}

async function remove(c: CannedResponse) {
  if (!confirm(`Hapus template /${c.shortcut}?`)) return
  try {
    await $fetch(`/api/canned-responses/${c.id}`, { method: 'DELETE' })
    toast.add({ title: `Template /${c.shortcut} dihapus`, color: 'success' })
    await refresh()
  } catch (err) {
    toast.add({ title: 'Gagal menghapus', description: errorOf(err), color: 'error' })
  }
}
</script>

<template>
  <div class="space-y-4">
    <div class="flex items-center justify-between gap-4">
      <div>
        <h1 class="text-lg font-semibold">Template balasan</h1>
        <p class="text-sm text-muted">Staff memakai template dengan mengetik <code>/shortcut</code> di kolom pesan.</p>
      </div>
      <UButton icon="i-lucide-plus" @click="openCreate">Tambah template</UButton>
    </div>

    <UAlert
      v-if="me && !me.features.canned_responses"
      color="warning"
      variant="subtle"
      icon="i-lucide-info"
      title="Fitur template sedang dimatikan"
      description="Template tetap bisa disiapkan di sini. Nyalakan di Pengaturan → Fitur supaya staff bisa memakainya."
    />

    <UInput v-if="items.length > 5" v-model="search" icon="i-lucide-search" placeholder="Cari template…" class="w-full sm:w-72" />

    <UCard :ui="{ body: 'p-0 sm:p-0' }">
      <div v-if="status === 'pending' && !items.length" class="p-6 text-center text-muted text-sm">Memuat…</div>
      <div v-else-if="!items.length" class="p-6 text-center text-muted text-sm">
        Belum ada template. Contoh: <code>/salam</code> untuk sapaan pembuka.
      </div>
      <ul v-else class="divide-y divide-default">
        <li v-for="c in filtered" :key="c.id" class="flex items-start gap-3 px-4 py-3">
          <code class="text-primary text-sm shrink-0 pt-0.5">/{{ c.shortcut }}</code>
          <div class="min-w-0 flex-1">
            <div class="font-medium text-sm">{{ c.title }}</div>
            <p class="text-sm text-muted whitespace-pre-wrap line-clamp-3 break-words">{{ c.body }}</p>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-pencil" aria-label="Ubah" @click="openEdit(c)" />
            <UButton size="sm" color="error" variant="ghost" icon="i-lucide-trash-2" aria-label="Hapus" @click="remove(c)" />
          </div>
        </li>
      </ul>
    </UCard>

    <UModal v-model:open="formOpen" :title="editing ? `Ubah /${editing.shortcut}` : 'Tambah template'">
      <template #body>
        <form id="canned-form" class="space-y-4" @submit.prevent="save">
          <UFormField label="Shortcut" required help="Huruf kecil, angka, _ atau -. Dipanggil dengan /shortcut.">
            <UInput v-model="form.shortcut" class="w-full" autocomplete="off" autofocus>
              <template #leading><span class="text-muted">/</span></template>
            </UInput>
          </UFormField>
          <UFormField label="Judul" required>
            <UInput v-model="form.title" class="w-full" :maxlength="100" />
          </UFormField>
          <UFormField label="Isi pesan" required help="Placeholder {nama} diganti nama pelanggan saat dipakai.">
            <UTextarea v-model="form.body" :rows="5" autoresize class="w-full" :maxlength="4096" />
          </UFormField>
        </form>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton color="neutral" variant="ghost" @click="formOpen = false">Batal</UButton>
          <UButton type="submit" form="canned-form" :loading="saving">Simpan</UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
