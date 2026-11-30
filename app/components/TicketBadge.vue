<script setup lang="ts">
import type { TicketStatus } from '#shared/types/api'

/** Chip kecil "#T-0012" berwarna sesuai status tiket. */
defineProps<{ number: string; status: TicketStatus; size?: 'xs' | 'sm' | 'md' }>()
</script>

<template>
  <UBadge :size="size ?? 'sm'" :color="TICKET_STATUS[status].color" variant="subtle" :icon="TICKET_STATUS[status].icon" class="font-mono">
    #{{ number }}
  </UBadge>
</template>
