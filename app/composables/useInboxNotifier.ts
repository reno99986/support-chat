import type { ConversationDetail } from '#shared/types/api'

/**
 * Dipakai halaman inbox: judul tab menampilkan jumlah percakapan belum dibaca, dan pesan masuk baru
 * memicu suara + notifikasi desktop (kalau fitur `notifications` aktif).
 */
export function useInboxNotifier(opts: { selectedId: Ref<number | null>; select: (id: number) => void }) {
  const realtime = useRealtime()
  const { me } = useMe()
  const { permission, soundOn, desktopOn, ding } = useNotifyPrefs()

  // --- judul tab ---
  const unread = ref(0)
  const baseTitle = 'SupportChat'
  useHead({ title: computed(() => (unread.value ? `(${unread.value}) ${baseTitle}` : baseTitle)) })

  async function refreshUnread() {
    const res = await $fetch<{ conversations: number }>('/api/conversations/unread').catch(() => null)
    if (res) unread.value = res.conversations
  }
  let unreadTimer: ReturnType<typeof setTimeout> | undefined
  function scheduleUnread() {
    clearTimeout(unreadTimer)
    unreadTimer = setTimeout(refreshUnread, 400)
  }
  onMounted(refreshUnread)
  onBeforeUnmount(() => clearTimeout(unreadTimer))
  realtime.on('conversation.updated', scheduleUnread)
  realtime.on('reconnect', refreshUnread)

  // --- notifikasi pesan masuk ---
  realtime.on('message.created', async (d: { conversationId: number; direction?: 'in' | 'out'; internal?: boolean }) => {
    // Obrolan di grup internal (tujuan pengingat) tidak dibunyikan.
    if (d.direction !== 'in' || d.internal || !me.value?.features.notifications) return
    const looking = !document.hidden && opts.selectedId.value === d.conversationId
    if (looking) return

    if (soundOn.value) ding()
    if (!desktopOn.value || permission.value !== 'granted' || document.hasFocus()) return

    const conv = await $fetch<ConversationDetail>(`/api/conversations/${d.conversationId}`).catch(() => null)
    if (!conv) return
    try {
      const n = new Notification(conv.title, {
        body: conv.lastMessagePreview ?? 'Pesan baru',
        tag: `conv-${conv.id}`,
      })
      n.onclick = () => {
        window.focus()
        opts.select(conv.id)
        n.close()
      }
    } catch {
      // mis. browser mobile yang hanya mengizinkan notifikasi lewat service worker
    }
  })
}
