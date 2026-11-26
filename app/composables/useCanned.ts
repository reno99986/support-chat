import type { CannedResponse } from '#shared/types/api'

/** Daftar template balasan, dimuat sekali dan diperbarui lewat event `canned.changed`. */
export function useCanned() {
  const items = useState<CannedResponse[]>('canned', () => [])
  const loaded = useState('canned-loaded', () => false)
  const { me } = useMe()

  async function load(force = false) {
    if (loaded.value && !force) return
    if (!me.value?.features.canned_responses && me.value?.user.role !== 'admin') return
    items.value = await $fetch<CannedResponse[]>('/api/canned-responses').catch(() => items.value)
    loaded.value = true
  }

  useRealtime().on('canned.changed', () => {
    if (loaded.value) load(true)
  })
  return { items, load }
}

/** Isi placeholder `{nama}` di template dengan nama pelanggan. */
export function fillTemplate(body: string, vars: { nama?: string | null }) {
  return body.replace(/\{nama\}/g, vars.nama?.trim() || 'Kak')
}
