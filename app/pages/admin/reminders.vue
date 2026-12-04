<script setup lang="ts">
import type { ForwardAdminResponse, ForwardSettings } from '#shared/types/api'

/** Pengingat "belum dibalas" ke grup internal (SPEC-UPDATE-04). */
const toast = useToast()
const { data, error, refresh } = await useFetch<ForwardAdminResponse>('/api/forward')
const form = ref<ForwardSettings | null>(null)
watch(
  () => data.value?.settings,
  (v) => (form.value = v ? { ...v } : null),
  { immediate: true },
)
const dirty = computed(() => JSON.stringify(form.value) !== JSON.stringify(data.value?.settings))
const saving = ref(false)
const testing = ref(false)
const errorOf = (err: unknown) => (err as { data?: { message?: string } }).data?.message ?? 'Coba lagi.'

const targetItems = computed(() => [
  { label: 'Belum dipilih', value: 'none' },
  ...(data.value?.targets ?? []).map((t) => ({ label: t.isInternal ? `${t.title} (internal)` : t.title, value: t.chatId })),
])
const targetModel = computed({
  get: () => form.value?.targetChatId ?? 'none',
  set: (v: string) => form.value && (form.value.targetChatId = v === 'none' ? null : v),
})

// Percakapan asal: kosong = semua percakapan.
const sourceItems = computed(() =>
  (data.value?.sources ?? [])
    .filter((s) => s.chatId !== form.value?.targetChatId)
    .map((s) => ({
      label: s.title,
      value: s.chatId,
      icon: s.type === 'group' ? 'i-lucide-users' : 'i-lucide-user',
    })),
)
const sourceModel = computed({
  get: () => form.value?.sourceChatIds ?? [],
  set: (v: string[]) => form.value && (form.value.sourceChatIds = v),
})

async function save() {
  if (!form.value) return
  saving.value = true
  try {
    await $fetch('/api/forward', { method: 'PUT', body: form.value })
    await refresh()
    toast.add({ title: 'Pengaturan pengingat disimpan', color: 'success', duration: 2000 })
  } catch (err) {
    toast.add({ title: 'Gagal menyimpan', description: errorOf(err), color: 'error' })
  } finally {
    saving.value = false
  }
}
async function sendTest() {
  testing.value = true
  try {
    await $fetch('/api/forward/test', { method: 'POST' })
    toast.add({ title: 'Pesan tes terkirim', description: 'Cek grup tujuan di WhatsApp.', color: 'success' })
  } catch (err) {
    toast.add({ title: 'Tes gagal', description: errorOf(err), color: 'error' })
  } finally {
    testing.value = false
  }
}

const STATUS = {
  sent: { label: 'Terkirim', color: 'success' },
  failed: { label: 'Gagal', color: 'error' },
  skipped: { label: 'Dilewati', color: 'neutral' },
} as const
const fmt = (iso: string) => new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
</script>

<template>
  <div class="space-y-4">
    <div>
      <h1 class="text-lg font-semibold">Pengingat ke grup</h1>
      <p class="text-sm text-muted">
        Kalau pesan masuk belum dibuka atau dibalas siapa pun selama beberapa menit, SupportChat mengirim satu pesan pengingat
        (ringkasan + link) dari nomor support ke grup WhatsApp tim. Sekali per episode; dibuka atau dibalas menghentikannya.
      </p>
    </div>

    <UAlert v-if="error" color="error" variant="subtle" title="Gagal memuat pengaturan" />

    <template v-if="form && data">
      <UAlert
        v-if="!data.appUrlConfigured"
        color="warning"
        variant="subtle"
        icon="i-lucide-link-2-off"
        title="NUXT_PUBLIC_APP_URL belum diisi"
        description="Pengingat tetap terkirim, tapi tanpa link ke percakapan. Isi di .env server lalu restart."
      />

      <UCard>
        <div class="space-y-4">
          <div class="flex items-start justify-between gap-4">
            <div>
              <div class="font-medium">Aktifkan pengingat</div>
              <p class="text-sm text-muted">Default mati. Pilih grup tujuan dan kirim tes dulu sebelum mengaktifkan.</p>
            </div>
            <USwitch v-model="form.enabled" aria-label="Aktifkan pengingat" />
          </div>

          <UFormField
            label="Grup tujuan"
            help="Nomor support harus sudah jadi anggota grup ini dan boleh mengirim pesan. Grup ini ditandai internal: tidak memicu pengingat/auto-reply dan disembunyikan dari inbox (filter Internal)."
          >
            <USelect v-model="targetModel" :items="targetItems" class="w-full" />
          </UFormField>
          <p v-if="!data.targets.length" class="text-xs text-muted -mt-2">
            Belum ada percakapan grup. Kirim satu pesan di grup tim supaya muncul di sini.
          </p>

          <UFormField
            label="Percakapan asal"
            help="Hanya percakapan yang dipilih (grup atau chat pribadi) yang memicu pengingat. Kosongkan untuk semua percakapan."
          >
            <USelectMenu
              v-model="sourceModel"
              :items="sourceItems"
              value-key="value"
              multiple
              placeholder="Semua percakapan"
              :search-input="{ placeholder: 'Cari nama grup / kontak' }"
              class="w-full"
            />
          </UFormField>
          <div v-if="form.sourceChatIds.length" class="-mt-2 flex items-center gap-2 text-xs text-muted">
            {{ form.sourceChatIds.length }} percakapan dipilih
            <UButton size="xs" color="neutral" variant="link" @click="sourceModel = []">Kosongkan (semua)</UButton>
          </div>

          <div class="grid gap-4 sm:grid-cols-2">
            <UFormField label="Jeda (menit)" help="Pesan belum dibuka/dibalas selama ini memicu pengingat.">
              <UInputNumber v-model="form.delayMinutes" :min="1" :max="240" class="w-full" />
            </UFormField>
            <UFormField label="Maks percakapan dirinci per pesan" help="Sisanya disebut sebagai jumlah.">
              <UInputNumber v-model="form.maxPerRun" :min="1" :max="20" class="w-full" />
            </UFormField>
          </div>

          <div class="flex items-start justify-between gap-4">
            <div>
              <div class="text-sm">Hanya di jam kerja</div>
              <p class="text-xs text-muted">Memakai jam kerja di tab Pengaturan. Mati = 24 jam.</p>
            </div>
            <USwitch v-model="form.businessHoursOnly" aria-label="Hanya di jam kerja" />
          </div>

          <div class="flex flex-wrap justify-end gap-2 pt-2">
            <UButton
              color="neutral"
              variant="soft"
              icon="i-lucide-send"
              :loading="testing"
              :disabled="!data.settings.targetChatId || dirty"
              :title="dirty ? 'Simpan dulu' : 'Kirim pesan tes ke grup tujuan'"
              @click="sendTest"
            >
              Kirim tes
            </UButton>
            <UButton icon="i-lucide-save" :loading="saving" :disabled="!dirty" @click="save">Simpan</UButton>
          </div>
        </div>
      </UCard>

      <UCard>
        <template #header>
          <div class="font-medium">Riwayat terbaru</div>
        </template>
        <p v-if="!data.recent.length" class="text-sm text-muted">Belum ada pengingat.</p>
        <ul v-else class="divide-y divide-default text-sm">
          <li v-for="r in data.recent" :key="r.id" class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
            <UBadge size="sm" :color="STATUS[r.status].color" variant="subtle">{{ STATUS[r.status].label }}</UBadge>
            <NuxtLink :to="{ path: '/', query: { c: r.conversationId } }" class="font-medium hover:underline truncate">
              {{ r.conversationTitle }}
            </NuxtLink>
            <span class="text-xs text-muted">{{ fmt(r.at) }}</span>
            <span v-if="r.error" class="text-xs text-error w-full">{{ r.error }}</span>
          </li>
        </ul>
      </UCard>
    </template>
  </div>
</template>
