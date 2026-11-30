<script setup lang="ts">
import type { MessageStatus } from '#shared/types/api'

/** Chip kecil "#T-0012" berwarna sesuai status tiket. */
defineProps<{ number: string; status: MessageStatus; size?: 'xs' | 'sm' | 'md' }>()
</script>

<template>
  <UBadge :size="size ?? 'sm'" :color="MESSAGE_STATUS[status].color" variant="subtle" :icon="MESSAGE_STATUS[status].icon" class="font-mono">
    #{{ number }}
  </UBadge>
</template>
