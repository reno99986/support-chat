<script setup lang="ts">
import type { ChatMessage, MessageStatus } from '#shared/types/api'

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
  setStatus: [message: ChatMessage, status: MessageStatus]
  /** Masuk mode pilih dengan pesan ini terpilih. */
  startSelect: [message: ChatMessage]
  openTicket: [ticketId: number]
  createTicket: [message: ChatMessage]
  removeFromTicket: [message: ChatMessage]
  toggleSelect: [message: ChatMessage]
  /** Buang pesan ke Sampah. */
  trash: [message: ChatMessage]
}>()
const m = computed(() => props.message)
const out = computed(() => m.value.direction === 'out')
const { user } = useUserSession()

// --- status per pesan (belum selesai / sedang dikerjakan / sedang dites / selesai) -------------------
const resolvable = computed(() => !out.value && !m.value.isRevoked)
const status = computed<MessageStatus | null>(() =>
  !resolvable.value ? null : m.value.resolvedAt ? 'resolved' : (m.value.workStatus ?? 'open'),
)
const unresolved = computed(() => status.value !== null && status.value !== 'resolved')
const meta = computed(() => (status.value ? MESSAGE_STATUS[status.value] : null))
/** Pesan di tiket aktif: status dikunci mengikuti tiket (diubah lewat tiket). */
const locked = computed(() => isActiveTicket(m.value.ticket?.status))

/** Pesan yang diselesaikan staff lain hanya bisa dibuka lagi oleh penyelesainya atau admin. */
const canReopen = computed(
  () => !m.value.resolvedBy || m.value.resolvedBy.id === user.value?.id || user.value?.role === 'admin',
)
const statusItems = computed(() =>
  MESSAGE_STATUS_ORDER.map((s) => ({
    label: MESSAGE_STATUS[s].label,
    icon: MESSAGE_STATUS[s].icon,
    color: MESSAGE_STATUS[s].color,
    type: 'checkbox' as const,
    checked: status.value === s,
    disabled: status.value === 'resolved' && s !== 'resolved' && !canReopen.value,
    onSelect: () => {
      if (status.value !== s || (s !== 'open' && s !== 'resolved' && m.value.workStatusBy?.id !== user.value?.id))
        emit('setStatus', m.value, s)
    },
  })),
)
const statusMenu = computed(() => [[{ label: 'Status pesan', type: 'label' as const }, ...statusItems.value]])

/** Label di bawah bubble: siapa yang menyelesaikan / sedang mengerjakan / sedang mengetes. */
const statusLabel = computed(() => {
  const r = m.value
  if (status.value === 'resolved') {
    if (!props.showResolution) return null
    if (r.resolution === 'auto_import') return 'Riwayat'
    if (r.resolution === 'staff' && r.resolvedBy) return `Diselesaikan oleh ${r.resolvedBy.name} · ${formatTime(r.resolvedAt!)}`
    if (r.resolution === 'ticket') return `Selesai lewat tiket${r.resolvedBy ? ` oleh ${r.resolvedBy.name}` : ''} · ${formatTime(r.resolvedAt!)}`
    return 'Selesai'
  }
  if (status.value === 'in_progress' || status.value === 'testing') {
    const who = r.workStatusBy ? ` oleh ${r.workStatusBy.name}` : ''
    return `${MESSAGE_STATUS[status.value].label}${who}${r.workStatusAt ? ` · ${formatTime(r.workStatusAt)}` : ''}`
  }
  return null
})
const statusTitle = computed(() => {
  const at = status.value === 'resolved' ? m.value.resolvedAt : m.value.workStatusAt
  return at ? new Date(at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : ''
})

/** Menu klik kanan (PC) / tekan lama (HP & PC) di bubble. */
const toast = useToast()
const menuItems = computed(() => {
  const groups: Record<string, unknown>[][] = []
  if (status.value && !locked.value) groups.push(...statusMenu.value)
  if (m.value.ticket) {
    groups.push([
      ...(locked.value ? [{ label: `Status mengikuti tiket: ${TICKET_STATUS[m.value.ticket.status].label}`, type: 'label' as const }] : []),
      { label: `Lihat tiket #${m.value.ticket.number}`, icon: 'i-lucide-ticket', onSelect: () => emit('openTicket', m.value.ticket!.id) },
      { label: 'Keluarkan dari tiket', icon: 'i-lucide-ticket-minus', onSelect: () => emit('removeFromTicket', m.value) },
    ])
  } else if (resolvable.value) {
    groups.push([{ label: 'Buat tiket dari pesan ini', icon: 'i-lucide-ticket-plus', onSelect: () => emit('createTicket', m.value) }])
  }
  const misc: { label: string; icon: string; onSelect: () => void }[] = []
  if (m.value.waMessageId && !m.value.isRevoked)
    misc.push({ label: 'Balas', icon: 'i-lucide-reply', onSelect: () => emit('reply', m.value) })
  if (m.value.body && !m.value.isRevoked)
    misc.push({ label: 'Salin teks', icon: 'i-lucide-copy', onSelect: copyText })
  if (!m.value.isRevoked)
    misc.push({ label: 'Pilih beberapa pesan', icon: 'i-lucide-list-checks', onSelect: () => emit('startSelect', m.value) })
  if (misc.length) groups.push(misc)
  groups.push([{ label: 'Hapus pesan', icon: 'i-lucide-trash-2', color: 'error', onSelect: () => emit('trash', m.value) }])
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

const sourceLabel = computed(() => {
  if (!out.value) return null
  if (m.value.source === 'staff') return m.value.user?.name ?? 'Staff'
  if (m.value.source === 'auto_reply') return 'Auto-reply'
  if (m.value.source === 'forward') return 'Pengingat SupportChat'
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
      :class="[out ? 'bg-primary/15' : 'bg-elevated', unresolved ? `border-l-3 ${meta?.border}` : '']"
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
    <div
      v-if="(statusLabel && !locked) || m.ticket"
      class="flex flex-wrap items-center gap-x-2 gap-y-0.5"
      :class="[reactionList.length ? 'mt-3.5' : 'mt-0.5', out ? 'justify-end' : '']"
    >
      <button
        v-if="m.ticket"
        type="button"
        class="leading-none"
        :title="`Buka tiket #${m.ticket.number}`"
        :disabled="selecting"
        @click="emit('openTicket', m.ticket.id)"
      >
        <TicketBadge :number="m.ticket.number" :status="m.ticket.status" size="xs" />
      </button>
      <span v-if="locked" class="flex items-center gap-1 text-[11px]" :class="TICKET_STATUS[m.ticket!.status].text" title="Status pesan ini mengikuti tiket">
        <UIcon :name="TICKET_STATUS[m.ticket!.status].icon" class="size-3" />
        {{ TICKET_STATUS[m.ticket!.status].label }}
      </span>
      <UDropdownMenu v-else-if="statusLabel" :items="statusMenu" :disabled="selecting">
        <button
          type="button"
          class="flex items-center gap-1 text-[11px] hover:underline"
          :class="m.resolution === 'staff' || m.resolution === 'ticket' || status !== 'resolved' ? meta?.text : 'text-muted'"
          :title="statusTitle"
        >
          <UIcon :name="m.resolution === 'auto_import' ? 'i-lucide-history' : meta!.icon" class="size-3" />
          {{ statusLabel }}
        </button>
      </UDropdownMenu>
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
    <UDropdownMenu v-if="!selecting && unresolved && !locked" :items="statusMenu">
      <UButton
        class="opacity-0 group-hover:opacity-100 focus:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100"
        :icon="meta!.icon"
        size="xs"
        :color="meta!.color"
        variant="ghost"
        aria-label="Ubah status pesan"
        title="Ubah status pesan"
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