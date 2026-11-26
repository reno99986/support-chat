/**
 * Membuat (atau mereset password) akun admin.
 *
 *   npm run seed:admin -- --username admin --name "Admin"
 *
 * Password diminta secara interaktif. Untuk otomasi, isi env SEED_ADMIN_PASSWORD.
 */
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import { eq } from 'drizzle-orm'
import { createDb } from '../server/db/client'
import { users } from '../server/db/schema'
import { hashPassword, PASSWORD_MIN_LENGTH } from '../server/lib/password'

const { values } = parseArgs({
  options: {
    username: { type: 'string', default: 'admin' },
    name: { type: 'string', default: 'Admin' },
  },
})

const username = values.username!.trim().toLowerCase()
if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
  console.error('Username harus 3–32 karakter: huruf kecil, angka, titik, garis bawah, atau strip.')
  process.exit(1)
}

function askHidden(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    const output = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream }
    let prompted = false
    output._writeToOutput = (s: string) => {
      if (!prompted) {
        output.output.write(s)
        prompted = true
      }
    }
    rl.question(prompt, (answer) => {
      rl.close()
      process.stdout.write('\n')
      resolve(answer)
    })
  })
}

let password = process.env.SEED_ADMIN_PASSWORD ?? ''
if (!password) {
  password = await askHidden(`Password untuk "${username}": `)
  const confirm = await askHidden('Ulangi password: ')
  if (password !== confirm) {
    console.error('Password tidak sama.')
    process.exit(1)
  }
}
if (password.length < PASSWORD_MIN_LENGTH) {
  console.error(`Password minimal ${PASSWORD_MIN_LENGTH} karakter.`)
  process.exit(1)
}

const { db, pool } = createDb(process.env.NUXT_DATABASE_URL ?? '')
try {
  const passwordHash = await hashPassword(password)
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.username, username)).limit(1)
  if (existing) {
    await db
      .update(users)
      .set({ passwordHash, role: 'admin', isActive: true, name: values.name! })
      .where(eq(users.id, existing.id))
    console.log(`Akun "${username}" sudah ada: password direset, role admin, status aktif.`)
  } else {
    await db.insert(users).values({ username, name: values.name!, passwordHash, role: 'admin' })
    console.log(`Admin "${username}" dibuat.`)
  }
} finally {
  await pool.end()
}
