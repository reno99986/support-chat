<script setup lang="ts">
import type { AdminSettings, Features, Weekday } from '#shared/types/api'

const toast = useToast()
const { data, error } = await useFetch<AdminSettings>('/api/settings')
const form = ref<AdminSettings | null>(null)
watch(data, (v) => (form.value = v ? structuredClone(toRaw(v)) : null), { immediate: true })

function resetForm() {
  form.value = data.value ? structuredClone(toRaw(data.value)) : null
}
const dirty = computed(() => JSON.stringify(form.value) !== JSON.stringify(data.value))
const saving = ref(false)

const FEATURES: { key: keyof Features; label: string; description: string }[] = [
  { key: 'groups', label: 'Chat grup', description: 'Pesan dari grup WhatsApp masuk ke inbox.' },
  { key: 'notes', label: 'Catatan internal', description: 'Staff bisa menulis catatan di percakapan, tidak terkirim ke pelanggan.' },
  { key: 'canned_responses', label: 'Template balasan', description: 'Balasan cepat dengan mengetik /shortcut di kolom pesan.' },
  { key: 'notifications', label: 'Notifikasi', description: 'Notifikasi desktop dan suara saat ada pesan masuk.' },
  { key: 'auto_reply', label: 'Auto-reply luar jam kerja', description: 'Balasan otomatis saat pelanggan menghubungi di luar jam kerja.' },
]

const DAYS: { key: Weekday; label: string }[] = [
  { key: 'mon', label: 'Senin' },
  { key: 'tue', label: 'Selasa' },
  { key: 'wed', label: 'Rabu' },
  { key: 'thu', label: 'Kamis' },
  { key: 'fri', label: 'Jumat' },
  { key: 'sat', label: 'Sabtu' },
  { key: 'sun', label: 'Minggu' },
]

function toggleDay(day: Weekday, open: boolean) {
  if (!form.value) return
  form.value.businessHours.days[day] = open ? [{ start: '08:00', end: '17:00' }] : []
}
function addRange(day: Weekday) {
  form.value?.businessHours.days[day].push({ start: '13:00', end: '17:00' })
}
function removeRange(day: Weekday, i: number) {
  form.value?.businessHours.days[day].splice(i, 1)
}

async function save() {
  if (!form.value) return
  saving.value = true
  try {
    data.value = await $fetch<AdminSettings>('/api/settings', { method: 'PUT', body: form.value })
    toast.add({ title: 'Pengaturan disimpan', description: 'Langsung berlaku untuk semua user.', color: 'success' })
  } catch (err) {
    const e = err as { data?: { message?: string } }
    toast.add({ title: 'Gagal menyimpan', description: e.data?.message ?? 'Coba lagi.', color: 'error' })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div v-if="error" class="text-error text-sm">Gagal memuat pengaturan.</div>
  <form v-else-if="form" class="space-y-6 pb-20" @submit.prevent="save">
    <div>
      <h1 class="text-lg font-semibold">Pengaturan</h1>
      <p class="text-sm text-muted">Perubahan berlaku langsung untuk semua user setelah disimpan.</p>
    </div>

    <UCard>
      <template #header><h2 class="font-medium">Fitur</h2></template>
      <div class="divide-y divide-default -my-2">
        <div v-for="f in FEATURES" :key="f.key" class="flex items-start justify-between gap-4 py-3">
          <div>
            <div class="text-sm font-medium">{{ f.label }}</div>
            <div class="text-sm text-muted">{{ f.description }}</div>
          </div>
          <USwitch v-model="form.features[f.key]" :aria-label="f.label" />
        </div>
      </div>
    </UCard>

    <UCard>
      <template #header><h2 class="font-medium">Lampiran</h2></template>
      <UFormField
        label="Ukuran maksimal upload (MB)"
        help="Lebih dari 16 MB butuh BODY_SIZE_LIMIT OpenWA dinaikkan juga (base64 menambah ukuran ±33%)."
      >
        <UInput v-model.number="form.uploadMaxMb" type="number" :min="1" :max="64" class="w-32" />
      </UFormField>
    </UCard>

    <UCard>
      <template #header>
        <h2 class="font-medium">Jam kerja</h2>
        <p class="text-sm text-muted">Dipakai auto-reply untuk menentukan di luar jam kerja.</p>
      </template>
      <div class="space-y-3">
        <UFormField label="Zona waktu">
          <UInput v-model="form.businessHours.timezone" class="w-56" />
        </UFormField>
        <div v-for="d in DAYS" :key="d.key" class="flex flex-wrap items-center gap-3 py-1">
          <div class="w-24 flex items-center gap-2">
            <USwitch
              :model-value="form.businessHours.days[d.key].length > 0"
              :aria-label="`${d.label} buka`"
              @update:model-value="toggleDay(d.key, $event)"
            />
            <span class="text-sm">{{ d.label }}</span>
          </div>
          <span v-if="!form.businessHours.days[d.key].length" class="text-sm text-muted">Tutup</span>
          <div v-for="(r, i) in form.businessHours.days[d.key]" :key="i" class="flex items-center gap-1">
            <UInput v-model="r.start" type="time" size="sm" class="w-28" />
            <span class="text-muted">–</span>
            <UInput v-model="r.end" type="time" size="sm" class="w-28" />
            <UButton
              v-if="form.businessHours.days[d.key].length > 1"
              size="xs"
              color="neutral"
              variant="ghost"
              icon="i-lucide-x"
              aria-label="Hapus rentang"
              @click="removeRange(d.key, i)"
            />
          </div>
          <UButton
            v-if="form.businessHours.days[d.key].length && form.businessHours.days[d.key].length < 4"
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-lucide-plus"
            @click="addRange(d.key)"
          >
            Rentang
          </UButton>
        </div>
      </div>
    </UCard>

    <UCard>
      <template #header>
        <h2 class="font-medium">Auto-reply</h2>
        <p class="text-sm text-muted">Aktif hanya kalau fitur "Auto-reply luar jam kerja" dinyalakan di atas.</p>
      </template>
      <div class="space-y-4">
        <UFormField label="Pesan" help="Placeholder: {nama} = nama pelanggan, {jam_buka} = jam buka berikutnya.">
          <UTextarea v-model="form.autoReply.message" :rows="3" autoresize class="w-full" />
        </UFormField>
        <UFormField label="Jeda per percakapan (jam)" help="Auto-reply tidak dikirim ulang ke percakapan yang sama selama jeda ini.">
          <UInput v-model.number="form.autoReply.cooldownHours" type="number" :min="1" :max="168" class="w-32" />
        </UFormField>
        <div class="flex items-center gap-3">
          <USwitch v-model="form.autoReply.includeGroups" aria-label="Kirim ke grup" />
          <span class="text-sm">Kirim juga ke chat grup</span>
        </div>
      </div>
    </UCard>

    <div class="fixed bottom-0 inset-x-0 border-t border-default bg-default/95 backdrop-blur px-4 py-3">
      <div class="max-w-4xl mx-auto flex items-center justify-end gap-3">
        <span v-if="dirty" class="text-sm text-muted">Ada perubahan yang belum disimpan</span>
        <UButton color="neutral" variant="ghost" :disabled="!dirty || saving" @click="resetForm">
          Batalkan
        </UButton>
        <UButton type="submit" :loading="saving" :disabled="!dirty">Simpan</UButton>
      </div>
    </div>
  </form>
</template>
