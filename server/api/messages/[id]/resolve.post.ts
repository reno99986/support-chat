import { z } from 'zod'
import { getConversation } from '../../../services/conversations'
import { resolveMessage } from '../../../services/resolve'

const bodySchema = z.object({ scope: z.enum(['single', 'until_here']).default('until_here') }).default({ scope: 'until_here' })

/** Selesaikan pesan masuk (SPEC-UPDATE-01 §B.3). */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const messageId = getIdParam(event)
  const { scope } = await readBodyAs(event, bodySchema)
  const db = useDb()
  const res = await resolveMessage(db, { messageId, userId: user.id, scope }).catch(toResolveHttpError)
  publishResolve(res, { id: user.id, name: user.name })
  return { messageIds: res.messageIds, conversation: await getConversation(db, res.conversationId) }
})
