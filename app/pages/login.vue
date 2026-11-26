<script setup lang="ts">
import { z } from 'zod'
import type { FormSubmitEvent } from '@nuxt/ui'

const schema = z.object({
  username: z.string().trim().min(1, 'Username wajib diisi'),
  password: z.string().min(1, 'Password wajib diisi'),
})
type Schema = z.output<typeof schema>

const state = reactive({ username: '', password: '' })
const loading = ref(false)
const errorMessage = ref('')
const { fetch: refreshSession } = useUserSession()

async function onSubmit(event: FormSubmitEvent<Schema>) {
  loading.value = true
  errorMessage.value = ''
  try {
    await $fetch('/api/auth/login', { method: 'POST', body: event.data })
    await refreshSession()
    await navigateTo('/')
  } catch (err: unknown) {
    const e = err as { data?: { message?: string } }
    errorMessage.value = e.data?.message ?? 'Login gagal, coba lagi.'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="min-h-dvh flex items-center justify-center bg-(--ui-bg-muted) px-4">
    <UCard class="w-full max-w-sm">
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon name="i-lucide-messages-square" class="size-6 text-primary" />
          <h1 class="text-lg font-semibold">SupportChat</h1>
        </div>
        <p class="text-sm text-muted mt-1">Masuk untuk membalas pelanggan.</p>
      </template>

      <UForm :schema="schema" :state="state" class="space-y-4" @submit="onSubmit">
        <UFormField label="Username" name="username">
          <UInput v-model="state.username" autocomplete="username" autofocus class="w-full" />
        </UFormField>
        <UFormField label="Password" name="password">
          <UInput v-model="state.password" type="password" autocomplete="current-password" class="w-full" />
        </UFormField>

        <UAlert v-if="errorMessage" color="error" variant="subtle" :title="errorMessage" />

        <UButton type="submit" block :loading="loading">Masuk</UButton>
      </UForm>
    </UCard>
  </div>
</template>
