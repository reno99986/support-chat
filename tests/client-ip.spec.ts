import { describe, expect, it } from 'vitest'
import { pickClientIp } from '../server/lib/client-ip'

describe('pickClientIp', () => {
  it('uses the entry appended by nginx, not the spoofable leftmost one', () => {
    expect(pickClientIp('1.1.1.1, 203.0.113.7', null, '127.0.0.1')).toBe('203.0.113.7')
    expect(pickClientIp('203.0.113.7', null, '127.0.0.1')).toBe('203.0.113.7')
  })
  it('falls back to X-Real-IP, then the socket', () => {
    expect(pickClientIp(undefined, '198.51.100.2', '127.0.0.1')).toBe('198.51.100.2')
    expect(pickClientIp(' , ', null, '127.0.0.1')).toBe('127.0.0.1')
    expect(pickClientIp(null, null, null)).toBe('unknown')
  })
})
