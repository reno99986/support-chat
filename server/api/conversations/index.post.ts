import { z } from 'zod'
import { bus } from '../../services/bus'
import { NewChatError, startConversation } from '../../services/new-chat'
import { describeOpenwaError } from '../../services/openwa'

const bodySchema = z.object({
  phone: z.string().trim().min(1, 'Nomor wajib diisi').max(32),
  name: z.string().trim().max(191).nullish(),
})

/** Mulai chat baru ke sebuah nomor. Mengembalikan ID percakapan (baru atau yang sudah ada). */
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const input = await readBodyAs(event, bodySchema)
  try {
    const res = await startConversation({ db: useDb(), openwa: useOpenwa() }, input)
    if (res.created) bus.publish({ type: 'conversation.updated', conversationId: res.id })
    if (res.restored) bus.publish({ type: 'conversation.restored', conversationId: res.id })
    return res
  } catch (err) {
    if (err instanceof NewChatError) throw createError({ statusCode: err.statusCode, message: err.message })
    const { statusCode, message } = describeOpenwaError(err)
    console.warn('[new-chat] gagal cek nomor:', (err as Error).message)
    throw createError({ statusCode, message })
  }
})
