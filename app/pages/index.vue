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
function back() {
  const { c: _c, ...rest } = route.query
  router.replace({ query: rest })
}

const list = ref<{ refresh: () => Promise<void> } | null>(null)
const chat = ref<{ refresh: () => Promise<void> } | null>(null)

// Sementara: polling setiap 10 detik. Diganti SSE realtime di milestone 3.
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  timer = setInterval(() => {
    if (document.hidden) return
    list.value?.refresh()
    chat.value?.refresh()
  }, 10_000)
})
onBeforeUnmount(() => clearInterval(timer))
</script>

<template>
  <div class="h-dvh flex flex-col">
    <AppHeader />
    <div class="flex-1 flex min-h-0">
      <aside
        class="w-full md:w-80 lg:w-96 md:border-r border-default min-h-0"
        :class="selectedId ? 'hidden md:block' : 'block'"
      >
        <ConversationList ref="list" :selected-id="selectedId" @select="select" />
      </aside>
      <main class="flex-1 min-w-0 min-h-0" :class="selectedId ? 'block' : 'hidden md:block'">
        <ChatView
          v-if="selectedId"
          ref="chat"
          :key="selectedId"
          :conversation-id="selectedId"
          @back="back"
          @read="list?.refresh()"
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
