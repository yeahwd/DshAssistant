/** Run the authored or replayed two-step roster turn in an isolated profile. */
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, writeFile, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchProfile } from './profile.mjs'

const root = await mkdtemp(join(tmpdir(), 'workplace-session-'))
let app
try {
  const key = randomBytes(32).toString('hex'),
    keyDigest = createHash('sha256').update(key).digest('hex')
  await writeFile(
    join(root, 'accounts.json'),
    JSON.stringify([
      { user: 'rita', org: 'north', role: 'admin', keyDigest },
      {
        user: 'sam',
        org: 'north',
        role: 'member',
        keyDigest: createHash('sha256').update(randomBytes(32)).digest('hex'),
      },
    ]),
    { mode: 0o600 },
  )
  const fixture = process.argv[2] || undefined
  app = await launchProfile(root, { fixture })
  const response = await fetch(app.origin + '/api/login', {
    method: 'POST',
    body: new URLSearchParams({ user: 'rita', key }),
  })
  if (!response.ok) throw new Error('Sign-in failed: ' + response.status)
  const { session } = await response.json(),
    { log } = await app.call('bind', { token: session, prompt: process.argv[3] })
  if (log.includes(session) || log.includes(key)) throw new Error('Sensitive session output')
  process.stdout.write(JSON.stringify({ log, cwd: app.cwd, home: app.home, files: await readdir(app.cwd) }))
} finally {
  try {
    await app?.close()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
