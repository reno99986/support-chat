import { describe, expect, it } from 'vitest'
import { hashPassword, verifyPassword } from '../server/lib/password'

describe('password', () => {
  it('verifies the correct password and rejects a wrong one', async () => {
    const hash = await hashPassword('rahasia-123')
    expect(hash.startsWith('scrypt$16384$8$1$')).toBe(true)
    expect(await verifyPassword(hash, 'rahasia-123')).toBe(true)
    expect(await verifyPassword(hash, 'rahasia-124')).toBe(false)
  })

  it('salts every hash', async () => {
    expect(await hashPassword('sama')).not.toBe(await hashPassword('sama'))
  })

  it('rejects malformed stored hashes', async () => {
    expect(await verifyPassword('', 'x')).toBe(false)
    expect(await verifyPassword('bcrypt$abc', 'x')).toBe(false)
  })
})
