import { z } from 'zod'
import { listTickets } from '../../services/tickets'

const querySchema = z.object({
  status: z.enum(['active', 'all', 'open', 'in_progress', 'testing', 'resolved', 'cancelled']).default('active'),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  assignee: z.union([z.literal('me'), z.literal('none'), z.coerce.number().int().positive()]).optional(),
  conversationId: z.coerce.number().int().positive().optional(),
  q: z.string().max(100).optional(),
  cursor: z.coerce.number().int().positive().optional(),
})

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const q = getQueryAs(event, querySchema)
  return listTickets(useDb(), {
    status: q.status,
    priority: q.priority,
    assigneeUserId: q.assignee === 'me' ? user.id : q.assignee,
    conversationId: q.conversationId,
    q: q.q,
    cursor: q.cursor,
  })
})
