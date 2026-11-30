<script setup lang="ts">
const { user, clear } = useUserSession()
const route = useRoute()
const { load: loadMe } = useMe()
onMounted(() => loadMe().catch(() => {}))

async function logout() {
  await $fetch('/api/auth/logout', { method: 'POST' })
  disconnectRealtime()
  await clear()
  await navigateTo('/login')
}
</script>

<template>
  <header class="flex items-center justify-between gap-2 sm:gap-4 border-b border-default px-4 h-14 shrink-0">
    <div class="flex items-center gap-2 sm:gap-4 min-w-0">
      <NuxtLink to="/" class="flex items-center gap-2">
        <UIcon name="i-lucide-messages-square" class="size-5 text-primary" />
        <span class="font-semibold hidden min-[420px]:inline">SupportChat</span>
      </NuxtLink>
      <nav class="flex items-center gap-0.5 sm:gap-1">
        <UButton to="/" size="sm" :variant="route.path === '/' ? 'soft' : 'ghost'" color="neutral" icon="i-lucide-inbox">
          <span class="hidden sm:inline">Inbox</span>
        </UButton>
        <UButton to="/tickets" size="sm" :variant="route.path.startsWith('/tickets') ? 'soft' : 'ghost'" color="neutral" icon="i-lucide-ticket">
          <span class="hidden sm:inline">Tiket</span>
        </UButton>
        <UButton
          to="/trash"
          size="sm"
          :variant="route.path.startsWith('/trash') ? 'soft' : 'ghost'"
          color="neutral"
          icon="i-lucide-trash-2"
          aria-label="Sampah"
          title="Sampah"
        />
        <UButton v-if="user?.role === 'admin'" to="/admin" size="sm" :variant="route.path.startsWith('/admin') ? 'soft' : 'ghost'" color="neutral" icon="i-lucide-settings">
          <span class="hidden sm:inline">Admin</span>
        </UButton>
      </nav>
    </div>
    <div class="flex items-center gap-1 sm:gap-3 shrink-0">
      <NotificationMenu />
      <span class="text-sm hidden sm:inline">{{ user?.name }}</span>
      <UBadge class="hidden sm:inline-flex" :color="user?.role === 'admin' ? 'primary' : 'neutral'" variant="subtle">
        {{ user?.role === 'admin' ? 'Admin' : 'Staff' }}
      </UBadge>
      <UButton icon="i-lucide-log-out" color="neutral" variant="ghost" aria-label="Keluar" @click="logout" />
    </div>
  </header>
</template>
