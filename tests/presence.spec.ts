import { describe, expect, it } from 'vitest'
import { createPresenceStore } from '../server/services/presence'

describe('presence store', () => {
  const budi = { id: 1, name: 'Budi' }
  const sari = { id: 2, name: 'Sari' }

  it('reports changes only when state actually changes', () => {
    const p = createPresenceStore(15_000, () => 0)
    expect(p.set(10, budi, 'viewing')).toEqual([10])
    expect(p.set(10, budi, 'viewing')).toEqual([])
    expect(p.set(10, budi, 'typing')).toEqual([10])
    expect(p.list(10)).toEqual([{ userId: 1, name: 'Budi', state: 'typing' }])
  })

  it('moves a user to the conversation they opened last', () => {
    const p = createPresenceStore(15_000, () => 0)
    p.set(10, budi, 'viewing')
    p.set(10, sari, 'viewing')
    expect(p.set(11, budi, 'viewing').sort()).toEqual([10, 11])
    expect(p.list(10).map((u) => u.name)).toEqual(['Sari'])
    expect(p.snapshot()).toEqual({
      10: [{ userId: 2, name: 'Sari', state: 'viewing' }],
      11: [{ userId: 1, name: 'Budi', state: 'viewing' }],
    })
  })

  it('removes on idle and on expiry', () => {
    let t = 0
    const p = createPresenceStore(15_000, () => t)
    p.set(10, budi, 'viewing')
    p.set(10, sari, 'viewing')
    expect(p.set(10, budi, 'idle')).toEqual([10])
    t = 14_999
    expect(p.sweep()).toEqual([])
    t = 15_000
    expect(p.sweep()).toEqual([10])
    expect(p.list(10)).toEqual([])
  })
})
