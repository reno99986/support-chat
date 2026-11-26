import { listCanned } from '../../services/canned'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  // Admin tetap bisa menyiapkan template walau fitur belum dinyalakan.
  if (user.role !== 'admin') await requireFeature(event, 'canned_responses')
  return listCanned(useDb())
})
