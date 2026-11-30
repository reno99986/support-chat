import { getTicket } from '../../../services/tickets'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const ticket = await getTicket(useDb(), getIdParam(event))
  if (!ticket) throw createError({ statusCode: 404, message: 'Tiket tidak ditemukan' })
  return ticket
})
