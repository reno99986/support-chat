import { z } from 'zod'
import { addTicketMessages } from '../../../services/tickets'

const bodySchema = z.object({ messageIds: z.array(z.number().int().positive()).min(1).max(200) })

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const { messageIds } = await readBodyAs(event, bodySchema)
  const res = await addTicketMessages(useDb(), { ticketId: getIdParam(event), messageIds, user }).catch(toResolveHttpError)
  return respondTicketMutation(res)
})
