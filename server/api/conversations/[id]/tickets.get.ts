import { listConversationTickets } from '../../../services/tickets'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  return listConversationTickets(useDb(), getIdParam(event))
})
