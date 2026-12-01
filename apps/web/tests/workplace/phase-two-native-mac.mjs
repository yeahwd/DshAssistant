/** Install the privately downloaded Mac image into an isolated directory and observe packaged client receipts. */
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { chromium } from 'playwright'
const run = promisify(execFile)
async function until(read, name, timeout = 100000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const value = await read()
    if (value) return value
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  throw new Error(name + ' timed out')
}
export async function installAndCheck({ root, response, offer, origin, password, state, capture }) {
  const dmg = join(root, 'downloaded.dmg'),
    mount = join(root, 'mount'),
    app = join(root, 'Installed Office.app')
  await pipeline(response.body, createWriteStream(dmg))
  const sha = createHash('sha256')
  for await (const block of createReadStream(dmg)) sha.update(block)
  assert.equal(sha.digest('hex'), offer.sha256)
  await mkdir(mount)
  await run('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, dmg])
  try {
    await run('ditto', [join(mount, 'DSH Office.app'), app])
  } finally {
    await run('hdiutil', ['detach', mount])
  }
  await run('codesign', ['--verify', '--deep', '--strict', app])
  const signature = await run('codesign', ['-dv', '--verbose=4', app])
  console.log(
    'Mac code signature',
    signature.stderr
      .split('\n')
      .filter(line => line.startsWith('Signature=') || line.startsWith('TeamIdentifier='))
      .join(' '),
  )
  const data = join(root, 'electron-data'),
    office = join(root, 'office-data')
  await mkdir(data)
  await mkdir(office)
  await writeFile(join(office, 'workplace.json'), JSON.stringify({ origin }), { mode: 0o600 })
  const child = spawn(
    join(app, 'Contents', 'MacOS', 'DSH Office'),
    ['--user-data-dir=' + data, '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0'],
    {
      env: { ...process.env, DSH_OFFICE_HOME: office, DSH_TELEMETRY_DISABLED: '1' },
      stdio: ['ignore', 'ignore', 'pipe'],
    },
  )
  const exited = new Promise(resolve => child.once('exit', resolve))
  let addr, client
  child.stderr.on('data', chunk => {
    addr ??= chunk.toString().match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/)?.[1]
  })
  try {
    client = await chromium.connectOverCDP(await until(() => addr, 'Desktop start'))
    const pages = () => client.contexts().flatMap(ctx => ctx.pages())
    const login = await until(() => pages().find(p => p.url().endsWith('/welcome.html')), 'Private login')
    await login.locator('[name=user]').fill('sam')
    await login.locator('[name=password]').fill(password)
    await login.locator('form button').click()
    const ui = await until(() => pages().find(p => p.url().startsWith('dsh-app://app/')), 'Native workspace')
    await ui.locator('[data-office-member]').waitFor({ timeout: 60000 })
    await until(
      async () => (await state()).receipts.some(row => row.kind === 'applied' && row.policy === offer.id && row.device),
      'Applied receipt',
    )
    await capture(ui, 'phase-mac')
    console.log(
      'PASS downloaded Apple silicon DMG, isolated installation, packaged login, installation and zoom receipts',
      offer.version,
      offer.sha256,
    )
  } finally {
    await client?.close()
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
    await exited
  }
}
