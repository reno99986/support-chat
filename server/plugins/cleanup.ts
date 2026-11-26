import { lt } from 'drizzle-orm'
import { webhookEvents } from '../db/schema'

const DAY = 24 * 60 * 60 * 1000

/** Hapus catatan dedup webhook yang lebih tua dari 7 hari (dicek tiap 6 jam). */
export default defineNitroPlugin((nitro) => {
  const run = async () => {
    try {
      await useDb()
        .delete(webhookEvents)
        .where(lt(webhookEvents.receivedAt, new Date(Date.now() - 7 * DAY)))
    } catch (err) {
      console.warn('[cleanup] gagal membersihkan webhook_events:', (err as Error).message)
    }
  }
  const timer = setInterval(run, 6 * 60 * 60 * 1000)
  timer.unref()
  setTimeout(run, 60_000).unref()
  nitro.hooks.hook('close', () => clearInterval(timer))
})
