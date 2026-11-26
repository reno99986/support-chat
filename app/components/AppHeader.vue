<script setup lang="ts">
const { user, clear } = useUserSession()

async function logout() {
  await $fetch('/api/auth/logout', { method: 'POST' })
  disconnectRealtime()
  await clear()
  await navigateTo('/login')
}
</script>

<template>
  <header class="flex items-center justify-between gap-4 border-b border-default px-4 h-14 shrink-0">
    <NuxtLink to="/" class="flex items-center gap-2">
      <UIcon name="i-lucide-messages-square" class="size-5 text-primary" />
      <span class="font-semibold">SupportChat</span>
    </NuxtLink>
    <div class="flex items-center gap-3">
      <span class="text-sm hidden sm:inline">{{ user?.name }}</span>
      <UBadge :color="user?.role === 'admin' ? 'primary' : 'neutral'" variant="subtle">
        {{ user?.role === 'admin' ? 'Admin' : 'Staff' }}
      </UBadge>
      <UButton icon="i-lucide-log-out" color="neutral" variant="ghost" aria-label="Keluar" @click="logout" />
    </div>
  </header>
</template>
