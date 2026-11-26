import { z } from 'zod'
import { listConversations } from '../../services/conversations'

const querySchema = z.object({
  filter: z.enum(['all', 'waiting', 'open', 'resolved', 'group']).default('all'),
  q: z.string().max(100).optional(),
  cursor: z.string().max(200).optional(),
})

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const query = await getValidatedQuery(event, querySchema.parse)
  return listConversations(useDb(), query)
})
