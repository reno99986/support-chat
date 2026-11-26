import { z } from 'zod'
import { bus } from '../../../services/bus'
import { presence } from '../../../services/presence'

const bodySchema = z.object({ state: z.enum(['viewing', 'typing', 'idle']) })

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const id = getIdParam(event)
  const { state } = await readValidatedBody(event, bodySchema.parse)
  for (const conversationId of presence.set(id, user, state)) {
    bus.publish({ type: 'presence', conversationId, users: presence.list(conversationId) })
  }
  return { ok: true }
})
