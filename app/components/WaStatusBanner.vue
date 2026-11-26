<script setup lang="ts">
const { waStatus, connected } = useRealtime()
const { user } = useUserSession()

const STATUS_TEXT: Record<string, string> = {
  disconnected: 'WhatsApp terputus.',
  qr_ready: 'WhatsApp perlu di-scan ulang.',
  failed: 'Session WhatsApp gagal.',
  action_required: 'Session WhatsApp butuh tindakan.',
  initializing: 'WhatsApp sedang menyambung…',
  authenticating: 'WhatsApp sedang menyambung…',
}

const message = computed(() => {
  const s = waStatus.value?.status
  return s && s !== 'ready' && s !== 'unknown' ? (STATUS_TEXT[s] ?? `Status WhatsApp: ${s}`) : null
})
const connecting = computed(() => s(waStatus.value?.status))
function s(v?: string) {
  return v === 'initializing' || v === 'authenticating'
}
</script>

<template>
  <div
    v-if="message"
    class="px-4 py-2 text-sm flex items-center gap-2 shrink-0"
    :class="connecting ? 'bg-warning/15 text-warning' : 'bg-error/15 text-error'"
  >
    <UIcon :name="connecting ? 'i-lucide-loader-circle' : 'i-lucide-wifi-off'" class="size-4 shrink-0" :class="connecting ? 'animate-spin' : ''" />
    <span>
      {{ message }}
      <template v-if="!connecting">
        Pesan tidak bisa dikirim sampai tersambung lagi.
        {{ user?.role === 'admin' ? 'Pulihkan session di dashboard OpenWA.' : 'Hubungi admin.' }}
      </template>
    </span>
  </div>
  <div v-else-if="!connected" class="px-4 py-1 text-xs bg-elevated text-muted flex items-center gap-2 shrink-0">
    <UIcon name="i-lucide-loader-circle" class="size-3.5 animate-spin" /> Menyambung ulang ke server…
  </div>
</template>
