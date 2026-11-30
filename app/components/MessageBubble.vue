<script setup lang="ts">
import type { ChatMessage } from '#shared/types/api'

const props = defineProps<{
  message: ChatMessage
  isGroup: boolean
  showResolution?: boolean
  /** Mode pilih banyak aktif di ChatView. */
  selecting?: boolean
  selected?: boolean
}>()
const emit = defineEmits<{
  reply: [message: ChatMessage]
  resolve: [message: ChatMessage, scope: 'single' | 'until_here']
  unresolve: [message: ChatMessage]
  /** Masuk mode pilih dengan pesan ini terpilih. */
  startSelect: [message: ChatMessage]
  toggleSelect: [message: ChatMessage]
}>()
const m = computed(() => props.message)
const out = computed(() => m.value.direction === 'out')
const { user } = useUserSession()

// --- resolve per pesan ------------------------------------------------------------------------------
const resolvable = computed(() => !out.value && !m.value.isRevoked)
const unresolved = computed(() => resolvable.value && !m.value.resolvedAt)
const resolveItems = computed(() => [
  {
    label: props.isGroup ? 'Selesaikan sampai sini (pengirim ini)' : 'Selesaikan sampai sini',
    icon: 'i-lucide-check-check',
    onSelect: () => emit('resolve', m.value, 'until_here'),
  },
  { label: 'Selesaikan pesan ini saja', icon: 'i-lucide-check', onSelect: () => emit('resolve', m.value, 'single') },
])
const resolutionLabel = computed(() => {
  const r = m.value
  if (!r.resolvedAt || out.value || r.isRevoked) return null
  if (r.resolution === 'auto_import') return 'Riwayat'
  if (r.resolution === 'staff' && r.resolvedBy) return `Diselesaikan oleh ${r.resolvedBy.name} · ${formatTime(r.resolvedAt)}`
  return 'Selesai'
})
const canUndo = computed(
  () => !m.value.resolvedBy || m.value.resolvedBy.id === user.value?.id || user.value?.role === 'admin',
)
/** Menu klik kanan (PC) / tekan lama (HP) di bubble. */
const toast = useToast()
const menuItems = computed(() => {
  const groups: { label: string; icon: string; color?: 'success'; onSelect: () => void }[][] = []
  if (unresolved.value) groups.push(resolveItems.value.map((i) => ({ ...i, color: 'success' as const })))
  else if (resolutionLabel.value && canUndo.value)
    groups.push([{ label: 'Batalkan selesai', icon: 'i-lucide-undo-2', onSelect: () => emit('unresolve', m.value) }])
  const misc: { label: string; icon: string; onSelect: () => void }[] = []
  if (m.value.waMessageId && !m.value.isRevoked)
    misc.push({ label: 'Balas', icon: 'i-lucide-reply', onSelect: () => emit('reply', m.value) })
  if (m.value.body && !m.value.isRevoked)
    misc.push({ label: 'Salin teks', icon: 'i-lucide-copy', onSelect: copyText })
  if (!m.value.isRevoked)
    misc.push({ label: 'Pilih beberapa pesan', icon: 'i-lucide-list-checks', onSelect: () => emit('startSelect', m.value) })
  if (misc.length) groups.push(misc)
  return groups
})

/**
 * Tekan lama dengan mouse/pen juga membuka menu (di layar sentuh sudah ditangani UContextMenu).
 * Caranya: setelah 500 ms kirim event `contextmenu` di titik kursor ke bubble.
 */
const LONG_PRESS_MS = 500
let pressTimer: ReturnType<typeof setTimeout> | undefined
let pressStart: { x: number; y: number } | null = null
function cancelPress() {
  clearTimeout(pressTimer)
  pressStart = null
}
function onPointerDown(e: PointerEvent) {
  if (props.selecting || e.pointerType === 'touch' || e.button !== 0) return
  pressStart = { x: e.clientX, y: e.clientY }
  const target = e.currentTarget as HTMLElement
  pressTimer = setTimeout(() => {
    if (!pressStart) return
    const { x, y } = pressStart
    pressStart = null
    // Lepas tombol mouse setelah menu terbuka jangan sampai memilih item menu / mengklik bubble.
    const swallow = (ev: Event) => {
      ev.stopPropagation()
      ev.preventDefault()
    }
    window.addEventListener('pointerup', swallow, { capture: true, once: true })
    window.addEventListener('click', swallow, { capture: true, once: true })
    setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 600)
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }))
  }, LONG_PRESS_MS)
}
function onPointerMove(e: PointerEvent) {
  if (pressStart && Math.hypot(e.clientX - pressStart.x, e.clientY - pressStart.y) > 6) cancelPress()
}
onBeforeUnmount(cancelPress)

/** Di mode pilih, klik di mana saja pada baris memilih/membatalkan pilihan (bukan membuka lampiran). */
function onRowClickCapture(e: MouseEvent) {
  if (!props.selecting) return
  e.preventDefault()
  e.stopPropagation()
  if (!m.value.isRevoked) emit('toggleSelect', m.value)
}
async function copyText() {
  try {
    await navigator.clipboard.writeText(m.value.body ?? '')
    toast.add({ title: 'Teks disalin', color: 'success', duration: 1500 })
  } catch {
    toast.add({ title: 'Gagal menyalin', color: 'error' })
  }
}
const resolvedTitle = computed(() =>
  m.value.resolvedAt
    ? new Date(m.value.resolvedAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
    : '',
)

const sourceLabel = computed(() => {
  if (!out.value) return null
  if (m.value.source === 'staff') return m.value.user?.name ?? 'Staff'
  if (m.value.source === 'auto_reply') return 'Auto-reply'
  return 'dari HP'
})

const ack = computed(() => {
  switch (m.value.ackStatus) {
    case 'pending':
      return { icon: 'i-lucide-clock', class: 'text-muted', label: 'Menunggu' }
    case 'sent':
      return { icon: 'i-lucide-check', class: 'text-muted', label: 'Terkirim' }
    case 'delivered':
      return { icon: 'i-lucide-check-check', class: 'text-muted', label: 'Diterima' }
    case 'read':
      return { icon: 'i-lucide-check-check', class: 'text-info', label: 'Dibaca' }
    case 'failed':
      return { icon: 'i-lucide-circle-alert', class: 'text-error', label: 'Gagal' }
    default:
      return null
  }
})

const reactionList = computed(() => {
  const counts = new Map<string, number>()
  for (const emoji of Object.values(m.value.reactions ?? {})) counts.set(emoji, (counts.get(emoji) ?? 0) + 1)
  return [...counts.entries()]
})

const placeholder = computed(() => (m.value.body ? null : previewFor(m.value.type)))

function previewFor(type: string) {
  const labels: Record<string, string> = {
    image: '📷 Foto',
    video: '🎬 Video',
    audio: '🎵 Audio',
    voice: '🎤 Pesan suara',
    ptt: '🎤 Pesan suara',
    document: '📄 Dokumen',
    sticker: '🏷️ Stiker',
    location: '📍 Lokasi',
    contact: '👤 Kontak',
    poll: '📊 Polling',
    call: '📞 Panggilan',
  }
  return labels[type] ?? null
}
</script>

<template>
  <div
    class="group relative flex items-center gap-1 rounded-lg transition-colors"
    :class="[
      out ? 'justify-end' : 'justify-start',
      selecting ? 'cursor-pointer select-none -mx-2 px-2 py-0.5' : '',
      selecting && selected ? 'bg-primary/10' : '',
    ]"
    :aria-selected="selecting ? !!selected : undefined"
    @click.capture="onRowClickCapture"
  >
    <span
      v-if="selecting && !m.isRevoked"
      class="shrink-0 flex items-center justify-center size-5 rounded-full border-2"
      :class="[selected ? 'bg-primary border-primary text-inverted' : 'border-accented bg-default', out ? 'order-first mr-auto' : '']"
      aria-hidden="true"
    >
      <UIcon v-if="selected" name="i-lucide-check" class="size-3.5" />
    </span>
    <UButton
      v-if="!selecting && out && m.waMessageId && !m.isRevoked"
      class="opacity-0 group-hover:opacity-100 focus:opacity-100"
      icon="i-lucide-reply"
      size="xs"
      color="neutral"
      variant="ghost"
      aria-label="Balas pesan ini"
      @click="emit('reply', m)"
    />
    <div class="flex flex-col max-w-[80%] sm:max-w-[65%]" :class="out ? 'items-end' : 'items-start'">
    <UContextMenu :items="menuItems" :disabled="selecting || !menuItems.length">
    <div
      class="relative max-w-full rounded-lg px-3 py-1.5 shadow-xs bubble-touch"
      :class="[out ? 'bg-primary/15' : 'bg-elevated', unresolved ? 'border-l-3 border-warning' : '']"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="cancelPress"
      @pointerleave="cancelPress"
      @pointercancel="cancelPress"
    >
      <div v-if="isGroup && !out" class="text-xs font-medium text-primary mb-0.5 truncate">
        {{ m.senderName ?? m.senderWaId }}
      </div>

      <div
        v-if="m.quoted"
        class="mb-1 border-l-2 border-primary/60 bg-default/50 rounded px-2 py-1 text-xs text-muted line-clamp-2"
      >
        <span class="font-medium">{{ m.quoted.direction === 'out' ? 'Kita' : (m.quoted.senderName ?? 'Pelanggan') }}:</span>
        {{ m.quoted.body ?? previewFor(m.quoted.type) ?? '(pesan)' }}
      </div>

      <div v-if="m.isRevoked" class="italic text-muted text-sm flex items-center gap-1">
        <UIcon name="i-lucide-ban" class="size-3.5" /> Pesan ini dihapus
      </div>
      <template v-else>
        <AttachmentView v-for="a in m.attachments" :key="a.id" :attachment="a" :type="m.type" />
        <div v-if="placeholder && !m.attachments.length" class="text-sm text-muted">{{ placeholder }}</div>
        <div v-if="m.body" class="text-sm whitespace-pre-wrap break-words">{{ m.body }}</div>
      </template>

      <div class="flex items-center justify-end gap-1 mt-0.5 text-[11px] text-muted">
        <span v-if="sourceLabel" class="truncate max-w-40">{{ sourceLabel }} ·</span>
        <span v-if="m.editedAt && !m.isRevoked">diedit ·</span>
        <span>{{ formatTime(m.at) }}</span>
        <UTooltip v-if="out && ack" :text="ack.label">
          <UIcon :name="ack.icon" class="size-3.5" :class="ack.class" />
        </UTooltip>
      </div>

      <div v-if="reactionList.length" class="absolute -bottom-3 flex gap-0.5" :class="out ? 'right-2' : 'left-2'">
        <span
          v-for="[emoji, count] in reactionList"
          :key="emoji"
          class="rounded-full bg-default border border-default px-1.5 text-xs leading-5"
        >
          {{ emoji }}<span v-if="count > 1" class="text-muted"> {{ count }}</span>
        </span>
      </div>
    </div>
    </UContextMenu>
    <div v-if="showResolution && resolutionLabel" :class="reactionList.length ? 'mt-3.5' : 'mt-0.5'">
      <UDropdownMenu
        v-if="canUndo"
        :items="[{ label: 'Batalkan selesai', icon: 'i-lucide-undo-2', onSelect: () => emit('unresolve', m) }]"
      >
        <button
          type="button"
          class="flex items-center gap-1 text-[11px] hover:underline"
          :class="m.resolution === 'staff' ? 'text-success' : 'text-muted'"
          :title="resolvedTitle"
        >
          <UIcon :name="m.resolution === 'auto_import' ? 'i-lucide-history' : 'i-lucide-circle-check'" class="size-3" />
          {{ resolutionLabel }}
        </button>
      </UDropdownMenu>
      <span
        v-else
        class="flex items-center gap-1 text-[11px]"
        :class="m.resolution === 'staff' ? 'text-success' : 'text-muted'"
        :title="resolvedTitle"
      >
        <UIcon name="i-lucide-circle-check" class="size-3" /> {{ resolutionLabel }}
      </span>
    </div>
    </div>
    <UButton
      v-if="!selecting && !out && m.waMessageId && !m.isRevoked"
      class="opacity-0 group-hover:opacity-100 focus:opacity-100"
      icon="i-lucide-reply"
      size="xs"
      color="neutral"
      variant="ghost"
      aria-label="Balas pesan ini"
      @click="emit('reply', m)"
    />
    <UDropdownMenu v-if="!selecting && unresolved" :items="resolveItems">
      <UButton
        class="opacity-0 group-hover:opacity-100 focus:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100"
        icon="i-lucide-circle-check"
        size="xs"
        color="success"
        variant="ghost"
        aria-label="Selesaikan"
        title="Selesaikan"
      />
    </UDropdownMenu>
  </div>
</template>

<style scoped>
/* Di layar sentuh, tekan lama membuka menu, bukan seleksi teks / callout iOS. */
@media (hover: none) {
  .bubble-touch {
    -webkit-user-select: none;
    user-select: none;
    -webkit-touch-callout: none;
  }
}
</style>