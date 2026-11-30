import type { MessageStatus, TicketStatus } from '#shared/types/api'

type StatusColor = 'warning' | 'info' | 'secondary' | 'success' | 'neutral'

/** Tampilan tiap status pesan: label, ikon, warna (Nuxt UI), dan kelas garis kiri bubble. */
export const MESSAGE_STATUS: Record<MessageStatus, { label: string; icon: string; color: StatusColor; border: string; text: string }> = {
  open: { label: 'Belum selesai', icon: 'i-lucide-circle-dot', color: 'warning', border: 'border-warning', text: 'text-warning' },
  in_progress: { label: 'Sedang dikerjakan', icon: 'i-lucide-loader-circle', color: 'info', border: 'border-info', text: 'text-info' },
  testing: { label: 'Sedang dites', icon: 'i-lucide-flask-conical', color: 'secondary', border: 'border-secondary', text: 'text-secondary' },
  resolved: { label: 'Selesai', icon: 'i-lucide-circle-check', color: 'success', border: '', text: 'text-success' },
}

export const MESSAGE_STATUS_ORDER: MessageStatus[] = ['open', 'in_progress', 'testing', 'resolved']

/** Status tiket = status pesan + Dibatalkan. */
export const TICKET_STATUS: Record<TicketStatus, (typeof MESSAGE_STATUS)[MessageStatus]> = {
  ...MESSAGE_STATUS,
  cancelled: { label: 'Dibatalkan', icon: 'i-lucide-circle-slash', color: 'neutral', border: '', text: 'text-muted' },
}
export const TICKET_STATUS_ORDER: TicketStatus[] = [...MESSAGE_STATUS_ORDER, 'cancelled']

/** Tiket aktif: dihitung 1 "belum selesai" dan mengunci status pesannya. */
export const isActiveTicket = (s: TicketStatus | null | undefined) => s === 'open' || s === 'in_progress' || s === 'testing'
