<script setup lang="ts">
const route = useRoute()
const router = useRouter()

const selectedId = computed<number | null>(() => {
  const id = Number(route.query.c)
  return Number.isInteger(id) && id > 0 ? id : null
})

function select(id: number) {
  router.replace({ query: { ...route.query, c: id } })
}
useInboxNotifier({ selectedId, select })

function back() {
  const { c: _c, ...rest } = route.query
  router.replace({ query: rest })
}

</script>

<template>
  <div class="h-dvh flex flex-col">
    <AppHeader />
    <WaStatusBanner />
    <div class="flex-1 flex min-h-0">
      <aside
        class="w-full md:w-80 lg:w-96 md:border-r border-default min-h-0"
        :class="selectedId ? 'hidden md:block' : 'block'"
      >
        <ConversationList :selected-id="selectedId" @select="select" />
      </aside>
      <main class="flex-1 min-w-0 min-h-0" :class="selectedId ? 'block' : 'hidden md:block'">
        <ChatView
          v-if="selectedId"
          :key="selectedId"
          :conversation-id="selectedId"
          @back="back"
        />
        <div v-else class="h-full flex items-center justify-center text-muted text-sm">
          <div class="text-center">
            <UIcon name="i-lucide-inbox" class="size-10 mb-2" />
            <p>Pilih percakapan di sebelah kiri.</p>
          </div>
        </div>
      </main>
    </div>
  </div>
</template>
