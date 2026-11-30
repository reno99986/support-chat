import { z } from 'zod'
import { createTicket } from '../../services/tickets'

const bodySchema = z.object({
  conversationId: z.number().int().positive(),
  messageIds: z.array(z.number().int().positive()).min(1).max(200),
  title: z.string().trim().min(1, 'Judul wajib diisi').max(191),
  description: z.string().max(5000).nullish(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  assigneeUserId: z.number().int().positive().nullable().optional(),
  status: z.enum(['open', 'in_progress', 'testing', 'resolved']).optional(),
})

/** Buat tiket dari pesan-pesan pilihan (SPEC-UPDATE-02 §E.2). */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const body = await readBodyAs(event, bodySchema)
  const res = await createTicket(useDb(), { ...body, user }).catch(toResolveHttpError)
  setResponseStatus(event, 201)
  return respondTicketMutation(res)
})
