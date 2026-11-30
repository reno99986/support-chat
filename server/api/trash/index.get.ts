import { z } from 'zod'
import { listTrash } from '../../services/trash'

const querySchema = z.object({
  type: z.enum(['conversation', 'message']).default('conversation'),
  cursor: z.string().max(200).optional(),
  conversationId: z.coerce.number().int().positive().optional(),
})

/** Isi Sampah. Semua user boleh melihat; aksi dibatasi per endpoint. */
export default defineEventHandler(async (event) => {
  await requireUser(event)
  return listTrash(useDb(), getQueryAs(event, querySchema))
})
