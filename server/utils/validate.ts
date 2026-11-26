import type { H3Event } from 'h3'
import type { z } from 'zod'

function fail(error: z.ZodError): never {
  const issue = error.issues[0]
  const path = issue?.path.length ? `${issue.path.join('.')}: ` : ''
  throw createError({ statusCode: 400, message: issue ? `${path}${issue.message}` : 'Input tidak valid', data: { issues: error.issues } })
}

/** Validasi body dengan zod; pesan error pertama dikirim sebagai `message` supaya bisa ditampilkan UI. */
export async function readBodyAs<T extends z.ZodType>(event: H3Event, schema: T): Promise<z.output<T>> {
  const result = schema.safeParse(await readBody(event))
  return result.success ? result.data : fail(result.error)
}

export function getQueryAs<T extends z.ZodType>(event: H3Event, schema: T): z.output<T> {
  const result = schema.safeParse(getQuery(event))
  return result.success ? result.data : fail(result.error)
}
