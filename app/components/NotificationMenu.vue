<script setup lang="ts">
const { me } = useMe()
const { supported, permission, soundOn, desktopOn, requestPermission, ding } = useNotifyPrefs()
const enabled = computed(() => !!me.value?.features.notifications)
const active = computed(() => soundOn.value || (desktopOn.value && permission.value === 'granted'))
</script>

<template>
  <UPopover v-if="enabled">
    <UButton
      :icon="active ? 'i-lucide-bell' : 'i-lucide-bell-off'"
      color="neutral"
      variant="ghost"
      aria-label="Pengaturan notifikasi"
    />
    <template #content>
      <div class="p-4 w-72 space-y-4">
        <div>
          <div class="text-sm font-medium">Notifikasi pesan masuk</div>
          <p class="text-xs text-muted">Berlaku untuk browser ini saja.</p>
        </div>
        <div class="flex items-center justify-between gap-3">
          <span class="text-sm">Suara</span>
          <div class="flex items-center gap-1">
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-volume-2" aria-label="Tes suara" @click="ding()" />
            <USwitch v-model="soundOn" aria-label="Suara notifikasi" />
          </div>
        </div>
        <div class="space-y-2">
          <div class="flex items-center justify-between gap-3">
            <span class="text-sm">Notifikasi desktop</span>
            <USwitch v-model="desktopOn" :disabled="permission !== 'granted'" aria-label="Notifikasi desktop" />
          </div>
          <p v-if="!supported" class="text-xs text-muted">Browser ini tidak mendukung notifikasi desktop.</p>
          <UButton v-else-if="permission === 'default'" size="xs" block @click="requestPermission">
            Izinkan notifikasi browser
          </UButton>
          <p v-else-if="permission === 'denied'" class="text-xs text-muted">
            Notifikasi diblokir. Izinkan lewat ikon gembok di address bar, lalu muat ulang halaman.
          </p>
        </div>
      </div>
    </template>
  </UPopover>
</template>
