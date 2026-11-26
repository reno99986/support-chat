import { bus, type BusEvent } from '../services/bus'
import { presence } from '../services/presence'
import { getWaStatus } from '../services/settings'

/** Stream realtime (SSE) untuk semua user yang login (SPEC §6). */
export default defineEventHandler(async (event) => {
  await requireUser(event)
  const waStatus = await getWaStatus(useDb())

  setResponseHeader(event, 'X-Accel-Buffering', 'no')
  const stream = createEventStream(event)

  const send = (name: string, data: unknown) =>
    stream.push({ event: name, data: JSON.stringify(data) }).catch(() => {})

  const unsubscribe = bus.subscribe((e: BusEvent) => {
    const { type, ...data } = e
    send(type, data)
  })
  const ping = setInterval(() => send('ping', {}), 25_000)

  stream.onClosed(async () => {
    clearInterval(ping)
    unsubscribe()
    await stream.close()
  })

  send('hello', { presence: presence.snapshot(), waStatus })
  return stream.send()
})
