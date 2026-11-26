import { getPublicSettings } from '../../services/settings'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const settings = await getPublicSettings(useDb())
  return { user, ...settings }
})
