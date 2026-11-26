// Pembatas percobaan gagal sederhana di memori (cukup untuk satu instance).
export function createFailureLimiter(maxFailures: number, windowMs: number, now: () => number = Date.now) {
  const entries = new Map<string, { count: number; resetAt: number }>()

  function current(key: string) {
    const entry = entries.get(key)
    if (entry && entry.resetAt <= now()) {
      entries.delete(key)
      return undefined
    }
    return entry
  }

  return {
    isBlocked(key: string): boolean {
      return (current(key)?.count ?? 0) >= maxFailures
    },
    fail(key: string): void {
      const entry = current(key)
      if (entry) entry.count++
      else entries.set(key, { count: 1, resetAt: now() + windowMs })
    },
    reset(key: string): void {
      entries.delete(key)
    },
    retryAfterSeconds(key: string): number {
      const entry = current(key)
      return entry ? Math.ceil((entry.resetAt - now()) / 1000) : 0
    },
  }
}

export const loginLimiter = createFailureLimiter(5, 15 * 60 * 1000)
