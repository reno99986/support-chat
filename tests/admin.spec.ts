import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../server/db/client'
import { users } from '../server/db/schema'
import {
  DEFAULT_AUTO_REPLY,
  DEFAULT_BUSINESS_HOURS,
  DEFAULT_FEATURES,
  getAdminSettings,
  getPublicSettings,
  saveAdminSettings,
} from '../server/services/settings'
import { countOtherActiveAdmins, listUsers } from '../server/services/users'
import { hasTestDb, setupTestDb, truncateAll } from './helpers/db'

describe.skipIf(!hasTestDb)('admin services', () => {
  let db: Db
  let close: () => Promise<void>
  beforeAll(async () => {
    ;({ db, close } = await setupTestDb())
  })
  afterAll(async () => close?.())
  beforeEach(async () => truncateAll(db))

  it('returns defaults when nothing is stored', async () => {
    const s = await getAdminSettings(db)
    expect(s).toEqual({
      features: DEFAULT_FEATURES,
      uploadMaxMb: 16,
      businessHours: DEFAULT_BUSINESS_HOURS,
      autoReply: DEFAULT_AUTO_REPLY,
    })
  })

  it('round-trips saved settings and exposes the public subset', async () => {
    const value = await getAdminSettings(db)
    value.features.notes = false
    value.uploadMaxMb = 10
    value.businessHours.days.sun = [{ start: '09:00', end: '12:00' }]
    value.autoReply.cooldownHours = 6
    await saveAdminSettings(db, value)
    await saveAdminSettings(db, value) // upsert, bukan duplikat

    expect(await getAdminSettings(db)).toEqual(value)
    expect(await getPublicSettings(db)).toEqual({ features: value.features, uploadMaxMb: 10 })
  })

  it('counts other active admins for the last-admin guard', async () => {
    const [a] = await db.insert(users).values({ name: 'A', username: 'a', passwordHash: 'x', role: 'admin' }).$returningId()
    await db.insert(users).values({ name: 'B', username: 'b', passwordHash: 'x', role: 'admin', isActive: false })
    await db.insert(users).values({ name: 'C', username: 'c', passwordHash: 'x', role: 'staff' })
    expect(await countOtherActiveAdmins(db, a!.id)).toBe(0)
    const [d] = await db.insert(users).values({ name: 'D', username: 'd', passwordHash: 'x', role: 'admin' }).$returningId()
    expect(await countOtherActiveAdmins(db, a!.id)).toBe(1)
    expect(await countOtherActiveAdmins(db, d!.id)).toBe(1)

    const list = await listUsers(db)
    expect(list.map((u) => u.username)).toEqual(['a', 'c', 'd', 'b'])
    expect(list[0]).not.toHaveProperty('passwordHash')
  })
})
