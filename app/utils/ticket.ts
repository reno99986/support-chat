import type { TicketPriority } from '#shared/types/api'

export const TICKET_PRIORITY: Record<TicketPriority, { label: string; color: 'neutral' | 'info' | 'warning' | 'error'; icon: string }> = {
  low: { label: 'Rendah', color: 'neutral', icon: 'i-lucide-chevron-down' },
  normal: { label: 'Normal', color: 'info', icon: 'i-lucide-minus' },
  high: { label: 'Tinggi', color: 'warning', icon: 'i-lucide-chevron-up' },
  urgent: { label: 'Mendesak', color: 'error', icon: 'i-lucide-chevrons-up' },
}
export const TICKET_PRIORITY_ORDER: TicketPriority[] = ['low', 'normal', 'high', 'urgent']

/** Umur singkat: "5 mnt", "3 jam", "2 hr". */
export function shortAge(iso: string, now = Date.now()): string {
  const min = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000))
  if (min < 60) return `${min} mnt`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h} jam`
  return `${Math.floor(h / 24)} hr`
}
