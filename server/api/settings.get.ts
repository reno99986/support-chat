import { getAdminSettings } from '../services/settings'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  return getAdminSettings(useDb())
})
