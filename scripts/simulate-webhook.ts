/**
 * Mengirim contoh event webhook OpenWA (bertanda tangan HMAC) ke SupportChat lokal, untuk development
 * tanpa nomor WhatsApp sungguhan.
 *
 *   npm run simulate:webhook                 # ke http://localhost:3000
 *   npm run simulate:webhook -- --url http://localhost:3999
 *
 * Memakai NUXT_OPENWA_SESSION dan NUXT_OPENWA_WEBHOOK_SECRET dari .env.
 */
import { randomUUID } from 'node:crypto'
import { parseArgs } from 'node:util'
import { signOpenwaBody } from '../server/lib/hmac'

const { values } = parseArgs({ options: { url: { type: 'string', default: 'http://localhost:3000' } } })
const session = process.env.NUXT_OPENWA_SESSION
const secret = process.env.NUXT_OPENWA_WEBHOOK_SECRET
if (!session || !secret) {
  console.error('Isi NUXT_OPENWA_SESSION dan NUXT_OPENWA_WEBHOOK_SECRET di .env dulu.')
  process.exit(1)
}

const now = Math.floor(Date.now() / 1000)
const run = randomUUID().slice(0, 6)
const CUSTOMER = '6281234500001@c.us'
const GROUP = '120363999000000001@g.us'
const ME = '6289900000000@c.us'

const events: [string, Record<string, unknown>][] = [
  ['message.received', {
    id: `false_${CUSTOMER}_${run}A`, from: CUSTOMER, to: ME, chatId: CUSTOMER, fromMe: false, isGroup: false,
    kind: 'individual', type: 'text', body: 'Halo kak, aplikasi kasir saya tidak bisa login sejak pagi 🙏',
    timestamp: now - 300, hasMedia: false, contact: { pushName: 'Rina Toko Maju' },
  }],
  ['message.received', {
    id: `false_${CUSTOMER}_${run}B`, from: CUSTOMER, to: ME, chatId: CUSTOMER, fromMe: false, isGroup: false,
    kind: 'individual', type: 'image', body: 'ini screenshot errornya', timestamp: now - 280, hasMedia: true,
    media: { mimetype: 'image/jpeg', filename: 'error.jpg', omitted: true, sizeBytes: 1_450_000 },
    contact: { pushName: 'Rina Toko Maju' },
  }],
  ['message.sent', {
    id: `true_${CUSTOMER}_${run}C`, from: ME, to: CUSTOMER, chatId: CUSTOMER, fromMe: true, isGroup: false,
    kind: 'individual', type: 'text', body: 'Baik kak, kami cek dulu ya.', timestamp: now - 200, hasMedia: false,
    quotedMessage: { id: `false_${CUSTOMER}_${run}A` },
  }],
  ['message.ack', { id: `true_${CUSTOMER}_${run}C`, messageId: `true_${CUSTOMER}_${run}C`, status: 'read', ack: 3 }],
  ['message.reaction', { messageId: `true_${CUSTOMER}_${run}C`, chatId: CUSTOMER, senderId: CUSTOMER, reaction: '🙏' }],
  ['message.received', {
    id: `false_${GROUP}_${run}D`, from: GROUP, to: ME, chatId: GROUP, fromMe: false, isGroup: true, kind: 'group',
    author: '6281234500002@c.us', type: 'text', body: 'Admin, printer struk di cabang 2 mati total', timestamp: now - 60,
    hasMedia: false, contact: { pushName: 'Dedi Cabang 2' },
  }],
  ['message.received', {
    id: `false_${GROUP}_${run}E`, from: GROUP, to: ME, chatId: GROUP, fromMe: false, isGroup: true, kind: 'group',
    author: '6281234500003@c.us', type: 'text', body: 'Di cabang 3 juga sama', timestamp: now - 30,
    hasMedia: false, contact: { pushName: 'Maya Cabang 3' },
  }],
]

for (const [event, data] of events) {
  const id = String(data.id ?? data.messageId)
  const body = JSON.stringify({ event, timestamp: new Date().toISOString(), sessionId: session, data })
  const res = await fetch(new URL('/webhook/openwa', values.url), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-openwa-event': event,
      'x-openwa-idempotency-key': `${event}_${id}_${run}`,
      'x-openwa-signature': signOpenwaBody(body, secret),
    },
    body,
  })
  console.log(`${event.padEnd(18)} → ${res.status} ${await res.text()}`)
}
