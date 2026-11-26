import { listUsers } from '../../services/users'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  return listUsers(useDb())
})
