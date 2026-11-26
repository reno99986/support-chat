import { describe, expect, it } from 'vitest'
import { cannedSchema } from '../server/services/canned'

describe('canned response validation', () => {
  it('normalises the shortcut', () => {
    expect(cannedSchema.parse({ shortcut: ' /Salam ', title: 'Salam', body: 'Halo {nama}' }).shortcut).toBe('salam')
  })
  it('rejects invalid shortcuts', () => {
    for (const shortcut of ['', 'ada spasi', '-awal', 'x'.repeat(51), 'é']) {
      expect(cannedSchema.safeParse({ shortcut, title: 't', body: 'b' }).success).toBe(false)
    }
  })
})
