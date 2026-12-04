import { getWaStatus } from '../services/settings'
import { describeDbError } from '../lib/db-errors'
import { runForward } from '../services/forward'

/** Worker pengingat "belum dibalas" ke grup internal (SPEC-UPDATE-04), tiap 60 detik. */
export default defineNitroPlugin((nitro) => {
  const { openwa: cfg, public: pub } = useRuntimeConfig()
  if (!cfg.baseUrl || !cfg.apiKey || !cfg.session) return
  let running = false
  const run = async () => {
    if (running) return
    running = true
    try {
      const db = useDb()
      const openwa = useOpenwa()
      await runForward({
        db,
        openwa,
        appUrl: pub.appUrl,
        waReady: async () => {
          if ((await getWaStatus(db)).status === 'ready') return true
          try {
            return (await openwa.getSession()).status === 'ready'
          } catch {
            return false
          }
        },
      })
    } catch (err) {
      console.warn('[forward] putaran gagal:', describeDbError(err))
    } finally {
      running = false
    }
  }
  const timer = setInterval(run, 60_000)
  timer.unref()
  const first = setTimeout(run, 30_000)
  first.unref()
  nitro.hooks.hook('close', () => {
    clearInterval(timer)
    clearTimeout(first)
  })
})
