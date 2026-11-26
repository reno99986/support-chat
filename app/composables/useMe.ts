import type { Features } from '#shared/types/api'

interface Me {
  user: { id: number; name: string; username: string; role: 'admin' | 'staff' }
  features: Features
  uploadMaxMb: number
}

/** Data user + pengaturan publik (feature flags, batas upload), dimuat sekali lalu diperbarui realtime. */
export function useMe() {
  const me = useState<Me | null>('me', () => null)
  const load = async (force = false) => {
    if (me.value && !force) return me.value
    me.value = await $fetch<Me>('/api/auth/me')
    return me.value
  }
  useRealtime().on('settings.updated', (d: { features: Features; uploadMaxMb: number }) => {
    if (me.value) me.value = { ...me.value, features: d.features, uploadMaxMb: d.uploadMaxMb }
  })
  return { me, load }
}
