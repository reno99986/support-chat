import { eq, inArray } from 'drizzle-orm'
import type { AdminSettings, AutoReplySettings, BusinessHours, Features, WaStatus } from '../../shared/types/api'

export type { Features }
import { settings } from '../db/schema'
import type { Db } from '../db/client'

export type FeatureName = keyof Features

export const DEFAULT_FEATURES: Features = {
  groups: true,
  notes: true,
  canned_responses: true,
  notifications: true,
  auto_reply: false,
}

export const DEFAULT_UPLOAD_MAX_MB = 16

export interface PublicSettings {
  features: Features
  uploadMaxMb: number
}

/** Pengaturan yang boleh dilihat semua user (dipakai /api/auth/me dan UI). */
export async function getPublicSettings(db: Db): Promise<PublicSettings> {
  const rows = await db
    .select()
    .from(settings)
    .where(inArray(settings.key, ['features', 'upload_max_mb']))
  const byKey = new Map(rows.map((r) => [r.key, r.value]))
  const stored = (byKey.get('features') ?? {}) as Partial<Features>
  const uploadMaxMb = Number(byKey.get('upload_max_mb'))
  return {
    features: { ...DEFAULT_FEATURES, ...stored },
    uploadMaxMb: Number.isFinite(uploadMaxMb) && uploadMaxMb > 0 ? uploadMaxMb : DEFAULT_UPLOAD_MAX_MB,
  }
}

export async function getWaStatus(db: Db): Promise<WaStatus> {
  const [row] = await db.select().from(settings).where(eq(settings.key, 'wa_status')).limit(1)
  const v = (row?.value ?? {}) as Partial<WaStatus>
  return { status: v.status ?? 'unknown', reason: v.reason ?? null, updatedAt: v.updatedAt ?? null }
}

export const DEFAULT_BUSINESS_HOURS: BusinessHours = {
  timezone: 'Asia/Jakarta',
  days: {
    mon: [{ start: '08:00', end: '17:00' }],
    tue: [{ start: '08:00', end: '17:00' }],
    wed: [{ start: '08:00', end: '17:00' }],
    thu: [{ start: '08:00', end: '17:00' }],
    fri: [{ start: '08:00', end: '17:00' }],
    sat: [{ start: '08:00', end: '12:00' }],
    sun: [],
  },
}

export const DEFAULT_AUTO_REPLY: AutoReplySettings = {
  message:
    'Halo {nama}, terima kasih sudah menghubungi kami. Saat ini di luar jam operasional. Pesan Anda akan kami balas mulai {jam_buka}.',
  cooldownHours: 12,
  includeGroups: false,
}

export async function getAdminSettings(db: Db): Promise<AdminSettings> {
  const rows = await db
    .select()
    .from(settings)
    .where(inArray(settings.key, ['features', 'upload_max_mb', 'business_hours', 'auto_reply']))
  const byKey = new Map(rows.map((r) => [r.key, r.value]))
  const pub = await getPublicSettings(db)
  const hours = byKey.get('business_hours') as Partial<BusinessHours> | undefined
  return {
    ...pub,
    businessHours: {
      timezone: hours?.timezone ?? DEFAULT_BUSINESS_HOURS.timezone,
      days: { ...DEFAULT_BUSINESS_HOURS.days, ...(hours?.days ?? {}) },
    },
    autoReply: { ...DEFAULT_AUTO_REPLY, ...((byKey.get('auto_reply') ?? {}) as Partial<AutoReplySettings>) },
  }
}

export async function saveAdminSettings(db: Db, value: AdminSettings): Promise<void> {
  const entries: [string, unknown][] = [
    ['features', value.features],
    ['upload_max_mb', value.uploadMaxMb],
    ['business_hours', value.businessHours],
    ['auto_reply', value.autoReply],
  ]
  await db.transaction(async (tx) => {
    for (const [key, v] of entries) {
      await tx.insert(settings).values({ key, value: v }).onDuplicateKeyUpdate({ set: { value: v } })
    }
  })
}
