<script setup lang="ts">
const tabs = [
  { to: '/admin/users', label: 'Akun', icon: 'i-lucide-users' },
  { to: '/admin/templates', label: 'Template', icon: 'i-lucide-zap' },
  { to: '/admin/settings', label: 'Pengaturan', icon: 'i-lucide-sliders-horizontal' },
  { to: '/admin/whatsapp', label: 'WhatsApp', icon: 'i-lucide-smartphone' },
  { to: '/admin/reminders', label: 'Pengingat', icon: 'i-lucide-bell-ring' },
]
const route = useRoute()
</script>

<template>
  <div class="min-h-dvh flex flex-col">
    <AppHeader />
    <div class="border-b border-default px-4">
      <nav class="flex flex-wrap gap-1 max-w-4xl mx-auto">
        <NuxtLink
          v-for="t in tabs"
          :key="t.to"
          :to="t.to"
          class="flex items-center gap-1.5 px-3 py-2.5 text-sm border-b-2 -mb-px whitespace-nowrap"
          :class="route.path.startsWith(t.to) ? 'border-primary text-highlighted font-medium' : 'border-transparent text-muted hover:text-default'"
        >
          <UIcon :name="t.icon" class="size-4" /> {{ t.label }}
        </NuxtLink>
      </nav>
    </div>
    <main class="flex-1 px-4 py-6">
      <div class="max-w-4xl mx-auto">
        <NuxtPage />
      </div>
    </main>
  </div>
</template>
