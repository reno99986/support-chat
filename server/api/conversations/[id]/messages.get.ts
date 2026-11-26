import { z } from 'zod'
import { getConversation, listMessages } from '../../../services/conversations'

const querySchema = z.object({
  before: z.coerce.number().int().positive().optional(),
  // Ambil pesan tertentu (dipakai klien saat menerima event realtime), mis. ?ids=12,13
  ids: z
    .string()
    .regex(/^\d+(,\d+){0,49}$/)
    .transform((v) => v.split(',').map(Number))
    .optional(),
})

export default defineEventHandler(async (event) => {
  await requireUser(event)
  const id = getIdParam(event)
  const { before, ids } = await getValidatedQuery(event, querySchema.parse)
  const db = useDb()
  if (!(await getConversation(db, id))) throw createError({ statusCode: 404, message: 'Percakapan tidak ditemukan' })
  return listMessages(db, id, { before, ids })
})
