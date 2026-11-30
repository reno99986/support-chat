import { z } from 'zod'
import { updateTicket } from '../../../services/tickets'

const bodySchema = z
  .object({
    title: z.string().trim().min(1, 'Judul wajib diisi').max(191),
    description: z.string().max(5000).nullable(),
    priority: z.enum(['low', 'normal', 'high', 'urgent']),
    assigneeUserId: z.number().int().positive().nullable(),
    status: z.enum(['open', 'in_progress', 'testing', 'resolved', 'cancelled']),
  })
  .partial()

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const patch = await readBodyAs(event, bodySchema)
  const res = await updateTicket(useDb(), { ticketId: getIdParam(event), patch, user }).catch(toResolveHttpError)
  return respondTicketMutation(res)
})
