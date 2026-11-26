import { z } from 'zod'
import { bus } from '../services/bus'
import { getAdminSettings, saveAdminSettings } from '../services/settings'

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Format jam HH:mm')
const ranges = z
  .array(z.object({ start: hhmm, end: hhmm }).refine((r) => r.start < r.end, 'Jam selesai harus setelah jam mulai'))
  .max(4)

const bodySchema = z.object({
  features: z.object({
    groups: z.boolean(),
    notes: z.boolean(),
    canned_responses: z.boolean(),
    notifications: z.boolean(),
    auto_reply: z.boolean(),
  }),
  uploadMaxMb: z.number().int().min(1).max(64),
  businessHours: z.object({
    timezone: z.string().refine((tz) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz })
        return true
      } catch {
        return false
      }
    }, 'Zona waktu tidak dikenal'),
    days: z.object({ mon: ranges, tue: ranges, wed: ranges, thu: ranges, fri: ranges, sat: ranges, sun: ranges }),
  }),
  autoReply: z.object({
    message: z.string().trim().min(1, 'Teks auto-reply wajib diisi').max(1000),
    cooldownHours: z.number().int().min(1).max(168),
    includeGroups: z.boolean(),
  }),
})

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const body = await readBodyAs(event, bodySchema)
  const db = useDb()
  await saveAdminSettings(db, body)
  const saved = await getAdminSettings(db)
  bus.publish({ type: 'settings.updated', features: saved.features, uploadMaxMb: saved.uploadMaxMb })
  return saved
})
