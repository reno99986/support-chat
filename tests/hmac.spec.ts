import { describe, expect, it } from 'vitest'
import { hashIdempotencyKey, signOpenwaBody, verifyOpenwaSignature } from '../server/lib/hmac'

describe('verifyOpenwaSignature', () => {
  const body = Buffer.from('{"event":"message.received"}')

  it('accepts a signature computed over the raw body', () => {
    expect(verifyOpenwaSignature(body, signOpenwaBody(body, 'secret'), 'secret')).toBe(true)
  })

  it('rejects a wrong secret, tampered body, or missing header', () => {
    const sig = signOpenwaBody(body, 'secret')
    expect(verifyOpenwaSignature(body, sig, 'other')).toBe(false)
    expect(verifyOpenwaSignature(Buffer.from('{"event":"x"}'), sig, 'secret')).toBe(false)
    expect(verifyOpenwaSignature(body, undefined, 'secret')).toBe(false)
    expect(verifyOpenwaSignature(body, 'sha256=00', 'secret')).toBe(false)
  })

  it('hashes idempotency keys to a fixed 64-char hex', () => {
    expect(hashIdempotencyKey('x'.repeat(500))).toMatch(/^[0-9a-f]{64}$/)
  })
})
