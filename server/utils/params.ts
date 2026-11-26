import type { H3Event } from 'h3'

export function getIdParam(event: H3Event, name = 'id'): number {
  const id = Number(getRouterParam(event, name))
  if (!Number.isInteger(id) || id <= 0) throw createError({ statusCode: 400, message: `Parameter ${name} tidak valid` })
  return id
}
