import { eq, inArray } from 'drizzle-orm'
import type { WaStatus } from '../../shared/types/api'
import { settings } from '../db/schema'
import type { Db } from '../db/client'

export interface Features {
  groups: boolean
  notes: boolean
  canned_responses: boolean
  notifications: boolean
  auto_reply: boolean
}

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
