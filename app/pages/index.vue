<script setup lang="ts">
const { user, clear } = useUserSession()

async function logout() {
  await $fetch('/api/auth/logout', { method: 'POST' })
  await clear()
  await navigateTo('/login')
}
</script>

<template>
  <div class="min-h-dvh flex flex-col">
    <header class="flex items-center justify-between gap-4 border-b border-default px-4 h-14">
      <div class="flex items-center gap-2">
        <UIcon name="i-lucide-messages-square" class="size-5 text-primary" />
        <span class="font-semibold">SupportChat</span>
      </div>
      <div class="flex items-center gap-3">
        <span class="text-sm">{{ user?.name }}</span>
        <UBadge :color="user?.role === 'admin' ? 'primary' : 'neutral'" variant="subtle">
          {{ user?.role === 'admin' ? 'Admin' : 'Staff' }}
        </UBadge>
        <UButton icon="i-lucide-log-out" color="neutral" variant="ghost" aria-label="Keluar" @click="logout" />
      </div>
    </header>

    <main class="flex-1 flex items-center justify-center p-6 text-center text-muted">
      <div>
        <UIcon name="i-lucide-inbox" class="size-10 mb-2" />
        <p>Inbox akan tersedia di milestone 2.</p>
      </div>
    </main>
  </div>
</template>
