<script setup lang="ts">
import type { WaSessionStatus } from '#shared/types/api'

const { data: status, refresh, status: fetchState } = await useFetch<WaSessionStatus>('/api/wa/status')
const qr = ref<string | null>(null)
const qrMessage = ref('')

const STATUS: Record<string, { label: string; color: 'success' | 'warning' | 'error' | 'neutral' }> = {
  ready: { label: 'Tersambung', color: 'success' },
  qr_ready: { label: 'Perlu scan QR', color: 'warning' },
  initializing: { label: 'Menyambung…', color: 'warning' },
  authenticating: { label: 'Menyambung…', color: 'warning' },
  created: { label: 'Belum di-start', color: 'neutral' },
  disconnected: { label: 'Terputus', color: 'error' },
  action_required: { label: 'Butuh tindakan', color: 'error' },
  failed: { label: 'Gagal', color: 'error' },
}
const badge = computed(() => {
  const s = status.value?.status
  if (!status.value?.reachable || !s) return { label: 'Tidak terhubung ke OpenWA', color: 'error' as const }
  return STATUS[s] ?? { label: s, color: 'neutral' as const }
})

async function loadQr() {
  const res = await $fetch<{ qrCode: string | null; message?: string }>('/api/wa/qr').catch(() => null)
  qr.value = res?.qrCode ?? null
  qrMessage.value = res?.message ?? (res ? '' : 'Gagal mengambil QR')
}

watch(
  () => status.value?.status,
  (s) => {
    if (s === 'qr_ready') loadQr()
    else qr.value = null
  },
  { immediate: true },
)

// QR WhatsApp berganti sekitar tiap 20 detik; perbarui selama menunggu scan.
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  timer = setInterval(() => {
    if (status.value?.status === 'qr_ready' || status.value?.status === 'initializing') refresh()
    if (status.value?.status === 'qr_ready') loadQr()
  }, 15_000)
})
onBeforeUnmount(() => clearInterval(timer))

const realtime = useRealtime()
realtime.on('wa.status', () => refresh())
</script>

<template>
  <div class="space-y-4">
    <div class="flex items-center justify-between gap-4">
      <div>
        <h1 class="text-lg font-semibold">WhatsApp</h1>
        <p class="text-sm text-muted">Status session OpenWA yang dipakai SupportChat.</p>
      </div>
      <UButton icon="i-lucide-refresh-cw" color="neutral" variant="soft" :loading="fetchState === 'pending'" @click="refresh()">
        Tes koneksi
      </UButton>
    </div>

    <UCard v-if="status">
      <div class="flex flex-wrap items-start gap-6">
        <div class="space-y-3 flex-1 min-w-60">
          <div class="flex items-center gap-2">
            <span class="text-sm text-muted w-28">Status</span>
            <UBadge :color="badge.color" variant="subtle">{{ badge.label }}</UBadge>
          </div>
          <div class="flex items-center gap-2">
            <span class="text-sm text-muted w-28">Nomor</span>
            <span class="text-sm">{{ status.phone ? `+${status.phone}` : '–' }}</span>
          </div>
          <div class="flex items-center gap-2">
            <span class="text-sm text-muted w-28">Nama profil</span>
            <span class="text-sm">{{ status.pushName ?? '–' }}</span>
          </div>
          <UAlert
            v-if="status.error"
            color="error"
            variant="subtle"
            icon="i-lucide-circle-alert"
            :title="status.error"
            :description="status.configured ? undefined : 'Isi variabel env tersebut di server lalu restart aplikasi.'"
          />
          <UAlert
            v-else-if="status.lastError && status.status !== 'ready'"
            color="warning"
            variant="subtle"
            title="Error terakhir dari OpenWA"
            :description="status.lastError"
          />
        </div>

        <div v-if="status.status === 'qr_ready'" class="text-center space-y-2">
          <img v-if="qr" :src="qr" alt="QR WhatsApp" class="size-56 rounded bg-white p-2" />
          <div v-else class="size-56 flex items-center justify-center text-sm text-muted border border-default rounded">
            {{ qrMessage || 'Memuat QR…' }}
          </div>
          <p class="text-xs text-muted max-w-56">
            Buka WhatsApp di HP nomor support → Perangkat tertaut → Tautkan perangkat, lalu scan.
          </p>
        </div>
      </div>
    </UCard>

    <UCard>
      <template #header><h2 class="font-medium">Catatan</h2></template>
      <ul class="text-sm text-muted list-disc pl-5 space-y-1">
        <li>Session dibuat, di-start, dan di-logout dari dashboard OpenWA. SupportChat hanya memantau.</li>
        <li>Kalau status "Terputus" atau "Belum di-start", start ulang session di dashboard OpenWA, lalu scan QR di sini atau di sana.</li>
        <li>Langkah setup lengkap (API key dan webhook) ada di docs/SPEC.md §4.1.</li>
      </ul>
    </UCard>
  </div>
</template>
