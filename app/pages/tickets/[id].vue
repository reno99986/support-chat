<script setup lang="ts">
const route = useRoute()
const ticketId = computed(() => Number(route.params.id))

function openMessage(conversationId: number, messageId: number) {
  navigateTo({ path: '/', query: { c: conversationId, ...(messageId ? { m: messageId } : {}) } })
}
</script>

<template>
  <div class="min-h-dvh flex flex-col">
    <AppHeader />
    <WaStatusBanner />
    <main class="flex-1 px-3 sm:px-4 py-4 sm:py-6">
      <div class="max-w-3xl mx-auto space-y-4">
        <UButton to="/tickets" icon="i-lucide-arrow-left" color="neutral" variant="ghost" size="sm">Semua tiket</UButton>
        <div class="rounded-lg border border-default bg-default p-4 sm:p-6">
          <TicketDetailView
            v-if="Number.isInteger(ticketId) && ticketId > 0"
            :ticket-id="ticketId"
            @open-message="openMessage"
            @deleted="navigateTo('/tickets')"
          />
        </div>
      </div>
    </main>
  </div>
</template>
