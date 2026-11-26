import type { WaSessionStatus } from '../../../shared/types/api'
import { bus } from '../../services/bus'
import { describeOpenwaError } from '../../services/openwa'
import { getWaStatus } from '../../services/settings'
import { settings } from '../../db/schema'

/** Status session langsung dari OpenWA (sekaligus "tes koneksi" untuk admin). */
export default defineEventHandler(async (event): Promise<WaSessionStatus> => {
  await requireAdmin(event)
  const { baseUrl, apiKey, session } = useRuntimeConfig().openwa
  const empty = { status: null, phone: null, pushName: null, lastError: null }
  if (!baseUrl || !apiKey || !session) {
    return { reachable: false, configured: false, ...empty, error: 'NUXT_OPENWA_BASE_URL, NUXT_OPENWA_API_KEY, atau NUXT_OPENWA_SESSION belum diisi' }
  }

  try {
    const s = await useOpenwa().getSession()
    const db = useDb()
    // Samakan status tersimpan (banner) dengan kondisi sebenarnya.
    const stored = await getWaStatus(db)
    if (s.status && s.status !== stored.status) {
      const value = { status: s.status, reason: s.lastError ?? null, updatedAt: new Date().toISOString() }
      await db.insert(settings).values({ key: 'wa_status', value }).onDuplicateKeyUpdate({ set: { value } })
      bus.publish({ type: 'wa.status', status: s.status, reason: s.lastError ?? undefined })
    }
    return {
      reachable: true,
      configured: true,
      status: s.status ?? null,
      phone: s.phone ?? null,
      pushName: s.pushName ?? null,
      lastError: s.lastError ?? null,
      error: null,
    }
  } catch (err) {
    const status = (err as { status?: number }).status
    const message =
      status === 404 ? `Session "${session}" tidak ditemukan di OpenWA` : describeOpenwaError(err).message
    return { reachable: status !== undefined, configured: true, ...empty, error: message }
  }
})
