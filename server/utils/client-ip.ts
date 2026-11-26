import type { H3Event } from 'h3'
import { pickClientIp } from '../lib/client-ip'

export function getClientIp(event: H3Event): string {
  return pickClientIp(getRequestHeader(event, 'x-forwarded-for'), getRequestHeader(event, 'x-real-ip'), getRequestIP(event))
}
