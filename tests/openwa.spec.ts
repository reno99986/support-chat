import { describe, expect, it } from 'vitest'
import { describeOpenwaError } from '../server/services/openwa'

describe('describeOpenwaError', () => {
  it('maps network failures and auth errors to friendly messages', () => {
    expect(describeOpenwaError(new Error('ECONNREFUSED'))).toEqual({ statusCode: 502, message: 'Tidak bisa menghubungi OpenWA' })
    expect(describeOpenwaError({ status: 401 }).message).toMatch(/API key/)
  })

  it('treats a not-ready session as WhatsApp disconnected', () => {
    expect(describeOpenwaError({ status: 503 }).statusCode).toBe(503)
    expect(describeOpenwaError({ status: 400, data: { message: 'Session is not started' } }).statusCode).toBe(503)
  })

  it('passes through other validation detail', () => {
    expect(describeOpenwaError({ status: 400, data: { message: ['text must be shorter'] } })).toEqual({
      statusCode: 502,
      message: 'OpenWA: text must be shorter',
    })
  })
})
