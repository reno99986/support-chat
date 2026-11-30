import type { TrashMutationResponse } from '#shared/types/api'

const errorOf = (err: unknown) => (err as { data?: { message?: string } }).data?.message ?? 'Coba lagi.'

/** Buang ke Sampah dengan toast "Urungkan" (memanggil restore). */
export function useTrash() {
  const toast = useToast()

  async function trashConversation(c: { id: number; title: string }, opts: { onTrashed?: () => void; onRestored?: () => void } = {}) {
    try {
      await $fetch(`/api/conversations/${c.id}`, { method: 'DELETE' })
    } catch (err) {
      toast.add({ title: 'Gagal memindahkan ke Sampah', description: errorOf(err), color: 'error' })
      return false
    }
    opts.onTrashed?.()
    toast.add({
      title: 'Percakapan dipindahkan ke Sampah',
      description: c.title,
      color: 'neutral',
      icon: 'i-lucide-trash-2',
      duration: 8000,
      actions: [
        {
          label: 'Urungkan',
          color: 'primary',
          variant: 'soft',
          onClick: async () => {
            try {
              await $fetch(`/api/conversations/${c.id}/restore`, { method: 'POST' })
              toast.add({ title: 'Percakapan dipulihkan', color: 'success', duration: 2000 })
              opts.onRestored?.()
            } catch (err) {
              toast.add({ title: 'Gagal memulihkan', description: errorOf(err), color: 'error' })
            }
          },
        },
      ],
    })
    return true
  }

  async function trashMessages(
    ids: number[],
    opts: { onTrashed?: (res: TrashMutationResponse) => void; onRestored?: (res: TrashMutationResponse) => void } = {},
  ) {
    if (!ids.length) return null
    let res: TrashMutationResponse
    try {
      res = await $fetch<TrashMutationResponse>('/api/messages/trash', { method: 'POST', body: { ids } })
    } catch (err) {
      toast.add({ title: 'Gagal menghapus pesan', description: errorOf(err), color: 'error' })
      return null
    }
    opts.onTrashed?.(res)
    toast.add({
      title: `${res.messageIds.length} pesan dipindahkan ke Sampah`,
      description: 'Pesan di WhatsApp tidak ikut terhapus.',
      color: 'neutral',
      icon: 'i-lucide-trash-2',
      duration: 8000,
      actions: [
        {
          label: 'Urungkan',
          color: 'primary',
          variant: 'soft',
          onClick: async () => {
            try {
              const back = await $fetch<TrashMutationResponse>('/api/messages/restore', { method: 'POST', body: { ids: res.messageIds } })
              toast.add({ title: 'Pesan dipulihkan', color: 'success', duration: 2000 })
              opts.onRestored?.(back)
            } catch (err) {
              toast.add({ title: 'Gagal memulihkan', description: errorOf(err), color: 'error' })
            }
          },
        },
      ],
    })
    return res
  }

  return { trashConversation, trashMessages }
}
