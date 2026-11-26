import { listNotes } from '../../../services/notes'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  await requireFeature(event, 'notes')
  return listNotes(useDb(), getIdParam(event))
})
