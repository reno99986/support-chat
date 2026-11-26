import { describe, expect, it } from 'vitest'
import { createFailureLimiter } from '../server/utils/rate-limit'

describe('createFailureLimiter', () => {
  it('blocks after max failures and unblocks after the window', () => {
    let now = 0
    const limiter = createFailureLimiter(3, 1000, () => now)
    limiter.fail('k')
    limiter.fail('k')
    expect(limiter.isBlocked('k')).toBe(false)
    limiter.fail('k')
    expect(limiter.isBlocked('k')).toBe(true)
    expect(limiter.retryAfterSeconds('k')).toBe(1)
    now = 1000
    expect(limiter.isBlocked('k')).toBe(false)
  })

  it('reset clears failures', () => {
    const limiter = createFailureLimiter(1, 1000)
    limiter.fail('k')
    limiter.reset('k')
    expect(limiter.isBlocked('k')).toBe(false)
  })
})
