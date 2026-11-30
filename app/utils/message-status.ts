import type { MessageStatus } from '#shared/types/api'

type StatusColor = 'warning' | 'info' | 'secondary' | 'success'

/** Tampilan tiap status pesan: label, ikon, warna (Nuxt UI), dan kelas garis kiri bubble. */
export const MESSAGE_STATUS: Record<MessageStatus, { label: string; icon: string; color: StatusColor; border: string; text: string }> = {
  open: { label: 'Belum selesai', icon: 'i-lucide-circle-dot', color: 'warning', border: 'border-warning', text: 'text-warning' },
  in_progress: { label: 'Sedang dikerjakan', icon: 'i-lucide-loader-circle', color: 'info', border: 'border-info', text: 'text-info' },
  testing: { label: 'Sedang dites', icon: 'i-lucide-flask-conical', color: 'secondary', border: 'border-secondary', text: 'text-secondary' },
  resolved: { label: 'Selesai', icon: 'i-lucide-circle-check', color: 'success', border: '', text: 'text-success' },
}

export const MESSAGE_STATUS_ORDER: MessageStatus[] = ['open', 'in_progress', 'testing', 'resolved']
