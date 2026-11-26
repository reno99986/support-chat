<script setup lang="ts">
import type { AttachmentInfo } from '#shared/types/api'

const props = defineProps<{ attachment: AttachmentInfo; type: string }>()
const a = computed(() => props.attachment)
const url = computed(() => `/api/attachments/${a.value.id}`)
const mime = computed(() => a.value.mimetype.split(';')[0]!.toLowerCase())
const isImage = computed(() => /^image\/(jpeg|png|webp|gif)$/.test(mime.value))
const isVideo = computed(() => /^video\/(mp4|webm|3gpp)$/.test(mime.value))
const isAudio = computed(() => mime.value.startsWith('audio/'))
const retrying = ref(false)
const toast = useToast()

const docIcon = computed(() => {
  if (mime.value === 'application/pdf') return 'i-lucide-file-text'
  if (mime.value.includes('sheet') || mime.value.includes('excel')) return 'i-lucide-file-spreadsheet'
  if (mime.value.startsWith('image/')) return 'i-lucide-file-image'
  if (mime.value.startsWith('video/')) return 'i-lucide-file-video'
  if (mime.value.includes('zip')) return 'i-lucide-file-archive'
  return 'i-lucide-file'
})

async function retry() {
  retrying.value = true
  try {
    const res = await $fetch<{ status: string }>(`${url.value}/retry`, { method: 'POST' })
    if (res.status !== 'stored') toast.add({ title: 'Lampiran masih belum bisa diunduh', color: 'warning' })
  } catch {
    toast.add({ title: 'Gagal mengulang download', color: 'error' })
  } finally {
    retrying.value = false
  }
}
</script>

<template>
  <div class="mb-1">
    <template v-if="a.status === 'stored'">
      <a v-if="isImage" :href="url" target="_blank" rel="noopener" class="block">
        <img
          :src="url"
          :alt="a.filename ?? 'Gambar'"
          loading="lazy"
          class="rounded max-h-72 w-auto max-w-full object-contain"
          :class="type === 'sticker' ? 'max-h-32' : ''"
        />
      </a>
      <video v-else-if="isVideo" :src="url" controls preload="metadata" class="rounded max-h-72 max-w-full" />
      <div v-else-if="isAudio" class="space-y-1">
        <audio :src="url" controls preload="none" class="max-w-full w-72" />
        <a :href="`${url}?download`" class="text-xs text-muted hover:underline">Unduh audio</a>
      </div>
      <a
        v-else
        :href="`${url}?download`"
        class="flex items-center gap-2 rounded bg-default/60 px-2 py-2 text-sm hover:bg-default"
      >
        <UIcon :name="docIcon" class="size-6 shrink-0 text-primary" />
        <span class="min-w-0">
          <span class="block truncate font-medium">{{ a.filename ?? 'Dokumen' }}</span>
          <span class="block text-xs text-muted">{{ formatBytes(a.sizeBytes) }}</span>
        </span>
        <UIcon name="i-lucide-download" class="size-4 shrink-0 ml-auto" />
      </a>
    </template>

    <div v-else-if="a.status === 'pending'" class="flex items-center gap-2 rounded bg-default/60 px-2 py-2 text-sm text-muted">
      <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin" />
      <span class="truncate">Mengunduh {{ a.filename ?? 'lampiran' }}…</span>
    </div>

    <div v-else class="flex items-center gap-2 rounded bg-default/60 px-2 py-2 text-sm">
      <UIcon name="i-lucide-file-x" class="size-5 shrink-0 text-error" />
      <span class="min-w-0 flex-1">
        <span class="block truncate">{{ a.filename ?? 'Lampiran' }}</span>
        <span class="block text-xs text-muted">
          {{ a.status === 'too_large' ? 'Tidak tersedia (terlalu besar atau tidak tersimpan di OpenWA)' : 'Gagal diunduh' }}
        </span>
      </span>
      <UButton size="xs" variant="soft" icon="i-lucide-refresh-cw" :loading="retrying" @click="retry">Coba lagi</UButton>
    </div>
  </div>
</template>
