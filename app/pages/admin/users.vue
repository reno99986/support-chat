<script setup lang="ts">
import type { UserRow } from '#shared/types/api'

const { user: me } = useUserSession()
const toast = useToast()
const { data: users, refresh, status } = await useFetch<UserRow[]>('/api/users', { default: () => [] })

const errorOf = (err: unknown) => (err as { data?: { message?: string } }).data?.message ?? 'Terjadi kesalahan'

// --- buat / ubah --------------------------------------------------------------------------------------
const formOpen = ref(false)
const editing = ref<UserRow | null>(null)
const form = reactive({ name: '', username: '', password: '', role: 'staff' as 'admin' | 'staff' })
const saving = ref(false)

function openCreate() {
  editing.value = null
  Object.assign(form, { name: '', username: '', password: '', role: 'staff' })
  formOpen.value = true
}
function openEdit(u: UserRow) {
  editing.value = u
  Object.assign(form, { name: u.name, username: u.username, password: '', role: u.role })
  formOpen.value = true
}

async function save() {
  saving.value = true
  try {
    if (editing.value) {
      await $fetch(`/api/users/${editing.value.id}`, { method: 'PATCH', body: { name: form.name, role: form.role } })
      toast.add({ title: 'Akun diperbarui', color: 'success' })
    } else {
      await $fetch('/api/users', { method: 'POST', body: { ...form } })
      toast.add({ title: `Akun ${form.username} dibuat`, color: 'success' })
    }
    formOpen.value = false
    await refresh()
  } catch (err) {
    toast.add({ title: 'Gagal menyimpan', description: errorOf(err), color: 'error' })
  } finally {
    saving.value = false
  }
}

async function toggleActive(u: UserRow) {
  try {
    await $fetch(`/api/users/${u.id}`, { method: 'PATCH', body: { isActive: !u.isActive } })
    toast.add({ title: u.isActive ? `${u.name} dinonaktifkan` : `${u.name} diaktifkan`, color: 'success' })
    await refresh()
  } catch (err) {
    toast.add({ title: 'Gagal mengubah status', description: errorOf(err), color: 'error' })
  }
}

// --- reset password -----------------------------------------------------------------------------------
const resetOpen = ref(false)
const resetTarget = ref<UserRow | null>(null)
const newPassword = ref('')
function openReset(u: UserRow) {
  resetTarget.value = u
  newPassword.value = ''
  resetOpen.value = true
}
async function resetPassword() {
  if (!resetTarget.value) return
  saving.value = true
  try {
    await $fetch(`/api/users/${resetTarget.value.id}/reset-password`, {
      method: 'POST',
      body: { password: newPassword.value },
    })
    toast.add({ title: `Password ${resetTarget.value.username} direset`, color: 'success' })
    resetOpen.value = false
  } catch (err) {
    toast.add({ title: 'Gagal reset password', description: errorOf(err), color: 'error' })
  } finally {
    saving.value = false
  }
}

const roleItems = [
  { label: 'Staff', value: 'staff' },
  { label: 'Admin', value: 'admin' },
]
</script>

<template>
  <div class="space-y-4">
    <div class="flex items-center justify-between gap-4">
      <div>
        <h1 class="text-lg font-semibold">Akun</h1>
        <p class="text-sm text-muted">Staff membaca dan membalas chat. Admin juga mengelola akun dan pengaturan.</p>
      </div>
      <UButton icon="i-lucide-user-plus" @click="openCreate">Tambah akun</UButton>
    </div>

    <UCard :ui="{ body: 'p-0 sm:p-0' }">
      <div v-if="status === 'pending' && !users.length" class="p-6 text-center text-muted text-sm">Memuat…</div>
      <ul v-else class="divide-y divide-default">
        <li v-for="u in users" :key="u.id" class="flex flex-wrap items-center gap-3 px-4 py-3">
          <UAvatar :text="initials(u.name)" :class="u.isActive ? '' : 'opacity-50'" />
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <span class="font-medium truncate" :class="u.isActive ? '' : 'text-muted line-through'">{{ u.name }}</span>
              <UBadge :color="u.role === 'admin' ? 'primary' : 'neutral'" variant="subtle" size="sm">
                {{ u.role === 'admin' ? 'Admin' : 'Staff' }}
              </UBadge>
              <UBadge v-if="!u.isActive" color="error" variant="subtle" size="sm">Nonaktif</UBadge>
              <UBadge v-if="u.id === me?.id" color="neutral" variant="outline" size="sm">Anda</UBadge>
            </div>
            <div class="text-xs text-muted">
              @{{ u.username }} · login terakhir
              {{ u.lastSeenAt ? new Date(u.lastSeenAt).toLocaleString('id-ID') : 'belum pernah' }}
            </div>
          </div>
          <div class="flex items-center gap-1">
            <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-pencil" @click="openEdit(u)">Ubah</UButton>
            <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-key-round" @click="openReset(u)">Password</UButton>
            <UButton
              v-if="u.id !== me?.id"
              size="sm"
              :color="u.isActive ? 'error' : 'primary'"
              variant="ghost"
              :icon="u.isActive ? 'i-lucide-user-x' : 'i-lucide-user-check'"
              @click="toggleActive(u)"
            >
              {{ u.isActive ? 'Nonaktifkan' : 'Aktifkan' }}
            </UButton>
          </div>
        </li>
      </ul>
    </UCard>

    <UModal v-model:open="formOpen" :title="editing ? `Ubah ${editing.username}` : 'Tambah akun'">
      <template #body>
        <form id="user-form" class="space-y-4" @submit.prevent="save">
          <UFormField label="Nama" required>
            <UInput v-model="form.name" class="w-full" autofocus />
          </UFormField>
          <UFormField v-if="!editing" label="Username" required help="Huruf kecil, angka, titik, garis bawah, atau strip.">
            <UInput v-model="form.username" class="w-full" autocomplete="off" />
          </UFormField>
          <UFormField v-if="!editing" label="Password awal" required help="Minimal 8 karakter. Minta staff menggantinya ke admin bila perlu.">
            <UInput v-model="form.password" type="password" class="w-full" autocomplete="new-password" />
          </UFormField>
          <UFormField label="Peran">
            <USelect v-model="form.role" :items="roleItems" class="w-full" :disabled="editing?.id === me?.id" />
          </UFormField>
        </form>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton color="neutral" variant="ghost" @click="formOpen = false">Batal</UButton>
          <UButton type="submit" form="user-form" :loading="saving">Simpan</UButton>
        </div>
      </template>
    </UModal>

    <UModal v-model:open="resetOpen" :title="`Reset password ${resetTarget?.username ?? ''}`">
      <template #body>
        <form id="reset-form" @submit.prevent="resetPassword">
          <UFormField label="Password baru" help="Minimal 8 karakter.">
            <UInput v-model="newPassword" type="password" class="w-full" autocomplete="new-password" autofocus />
          </UFormField>
        </form>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton color="neutral" variant="ghost" @click="resetOpen = false">Batal</UButton>
          <UButton type="submit" form="reset-form" :loading="saving">Reset</UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
