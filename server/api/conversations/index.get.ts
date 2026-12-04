import { z } from 'zod'
import { listConversations } from '../../services/conversations'

const querySchema = z.object({
  // 'open' = nama lama untuk 'unresolved' (sebelum resolve per pesan).
  filter: z
    .enum(['all', 'waiting', 'unresolved', 'open', 'resolved', 'group', 'internal'])
    .default('all')
    .transform((f) => (f === 'open' ? 'unresolved' : f)),
  q: z.string().max(100).optional(),
  cursor: z.string().max(200).optional(),
})

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const query = getQueryAs(event, querySchema)
  return listConversations(useDb(), query)
})
