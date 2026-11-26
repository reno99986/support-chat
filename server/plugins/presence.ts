import { bus } from '../services/bus'
import { presence } from '../services/presence'

/** Bersihkan presence yang kedaluwarsa dan kabari browser. */
export default defineNitroPlugin((nitro) => {
  const timer = setInterval(() => {
    for (const conversationId of presence.sweep()) {
      bus.publish({ type: 'presence', conversationId, users: presence.list(conversationId) })
    }
  }, 3_000)
  timer.unref()
  nitro.hooks.hook('close', () => clearInterval(timer))
})
