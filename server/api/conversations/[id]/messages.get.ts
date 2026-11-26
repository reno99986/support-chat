import { z } from 'zod'
import { getConversation, listMessages } from '../../../services/conversations'

const querySchema = z.object({
  before: z.coerce.number().int().positive().optional(),
})

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const id = getIdParam(event)
  const { before } = await getValidatedQuery(event, querySchema.parse)
  const db = useDb()
  if (!(await getConversation(db, id))) throw createError({ statusCode: 404, message: 'Percakapan tidak ditemukan' })
  return listMessages(db, id, { before })
})
