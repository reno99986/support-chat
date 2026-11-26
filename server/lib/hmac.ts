import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

/** Verifikasi header `X-OpenWA-Signature: sha256=<hex>` atas raw body (SPEC §4.2). */
export function verifyOpenwaSignature(rawBody: Buffer | string, header: string | undefined, secret: string): boolean {
  if (!header || !secret) return false
  const expected = 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex')
  const a = Buffer.from(header.trim())
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function signOpenwaBody(rawBody: Buffer | string, secret: string): string {
  return 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex')
}

/** Idempotency key OpenWA bisa melebihi 191 karakter, jadi yang disimpan adalah hash-nya. */
export function hashIdempotencyKey(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}
