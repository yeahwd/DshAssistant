/** Exercise private assistant releases and desktop distribution on the running workplace profile. */
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID, verify } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { officeSignIn } from '../../../desktop/src/office-login.ts'

const run = promisify(execFile)
export const catalogSettings = {
  organization: 'north',
  scope: '@office',
  maxFiles: 20,
  maxExpandedBytes: 65536,
  maxVersions: 4,
}
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
export async function catalogFiles(root) {
  const directory = join(root, 'packages')
  await mkdir(directory)
  const archive = process.env.DSH_PHASE_MAC_DMG
  const artifacts = []
  for (const [id, version] of [
    ['baseline', '1.0.0'],
    ['pilot', archive ? process.env.DSH_PHASE_MAC_VERSION : '2.0.0'],
  ]) {
    const file = id + '.dmg'
    if (id === 'pilot' && archive) await copyFile(archive, join(directory, file))
    else await writeFile(join(directory, file), id + ' test bytes')
    const digest = createHash('sha256')
    for await (const chunk of createReadStream(join(directory, file))) digest.update(chunk)
    artifacts.push({ id, version, file, sha256: digest.digest('hex'), platform: 'darwin-arm64' })
  }
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const bytes = Buffer.from(JSON.stringify(artifacts))
  const key = join(root, 'publisher.pem')
  await writeFile(key, publicKey.export({ type: 'spki', format: 'pem' }))
  await writeFile(join(directory, 'index.json'), bytes)
  const publisher = join(root, 'publisher-private.pem')
  await writeFile(publisher, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
  const signer = new URL('../../../desktop/scripts/sign-workplace-catalog.mjs', import.meta.url)
  const { fileURLToPath } = await import('node:url')
  await run(process.execPath, [fileURLToPath(signer), join(directory, 'index.json'), publisher])
  const signature = await readFile(join(directory, 'index.sig'))
  assert.ok(verify(null, bytes, publicKey, signature))
  assert.equal(verify(null, Buffer.concat([bytes, Buffer.of(32)]), publicKey, signature), false)
  return { directory, publicKey: key, heartbeatSeconds: 3 }
}
async function skill(root, app, member, admin) {
  const dir = join(root, 'reviewed-skill')
  await mkdir(dir)
  const name = '@office/procurement',
    version = '1.0.0'
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify({
      name,
      version,
      type: 'module',
      exports: './index.js',
      engines: { dsh: '*' },
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    }),
  )
  await writeFile(join(dir, 'index.js'), 'export function apply() {}\n')
  await writeFile(join(dir, 'cordis.patch.yml'), JSON.stringify([{ insert: [{ id: 'procurement', name }] }]))
  const pack = await run('npm', ['pack', '--offline', '--ignore-scripts', '--json'], { cwd: dir })
  const bytes = await readFile(join(dir, JSON.parse(pack.stdout)[0].filename)),
    id = randomUUID()
  const call = async (path, token, method, body) => {
    const response = await fetch(app.origin + path, {
      method,
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json',
      },
      body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
    })
    assert.equal(response.status, 200, path)
  }
  await call('/objects/' + id, member, 'PUT', bytes)
  await call('/catalog/submit', member, 'POST', { object: id, category: 'skill', title: 'Procurement' })
  const decide = action => call('/catalog/decide', admin, 'POST', { name, version, sha256: hash(bytes), action })
  await decide('approve')
  await decide('publish')
  return { id: name + '@' + version, withdraw: () => decide('withdraw') }
}
export async function verifyPhase({
  root,
  app,
  post,
  ada,
  hq,
  member,
  parent,
  child,
  document,
  page,
  nav,
  capture,
  password,
}) {
  const org = 'north',
    platform = 'darwin-arm64'
  const directory = () => post('group-directory', ada, { org })
  const change = async (token, cmd, status) =>
    post('group-change', token, { org, revision: String((await directory()).revision), ...cmd }, status)
  const reviewed = await skill(root, app, member, ada)
  const pilot = await post('assistant-pilot', ada, { org, department: parent })
  assert.ok(pilot.additional > 0)
  const common = { action: 'submit', department: parent, owner: 'ada', document, title: '采购试点', descendants: 'yes' }
  await change(ada, { ...common, version: '1' }, 409)
  const first = randomUUID(),
    second = randomUUID()
  await change(ada, { ...common, version: '1', requestId: first, preview: pilot.preview })
  await change(ada, { action: 'approve', id: first }, 403)
  await change(hq, { action: 'approve', id: first })
  assert.equal((await post('assistant-source', member, { id: first })).name, '采购制度.md')
  const preview = (await post('assistant-pilot', ada, { org, department: parent })).preview
  await change(ada, { ...common, version: '2', requestId: second, preview, skill: reviewed.id })
  await change(hq, { action: 'approve', id: second })
  await post('assistant-source', member, { id: first }, 403)
  await post('assistant-source', member, { id: second })
  await reviewed.withdraw()
  assert.equal((await post('assistant-listings', member)).find(row => row.id === second).reason, 'skill')
  await post('assistant-source', member, { id: second }, 403)
  await change(ada, {
    action: 'rollback',
    id: first,
    preview: (await post('assistant-pilot', ada, { org, department: parent })).preview,
  })
  const rollback = (await directory()).releases.find(row => row.rollbackOf === first)
  await change(ada, { action: 'approve', id: rollback.id }, 403)
  await change(hq, { action: 'approve', id: rollback.id })
  assert.equal((await post('assistant-source', member, { id: rollback.id })).name, '采购制度.md')
  const connector = randomUUID()
  await change(ada, {
    ...common,
    version: '3',
    requestId: connector,
    connector: 'private-read',
    preview: (await post('assistant-pilot', ada, { org, department: parent })).preview,
  })
  await change(hq, { action: 'approve', id: connector })
  assert.equal((await post('assistant-listings', member)).find(row => row.id === connector).reason, 'connector')
  await post('assistant-source', member, { id: connector }, 403)
  await nav(page, '助手与授权')
  await page.locator('[name=pilotDepartment]').selectOption(parent)
  await page.getByRole('button', { name: '预览部门试点' }).click()
  await page.getByText(/纳入下级后新增人数/).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  const initial = page.viewportSize()
  await page.setViewportSize({ width: 1440, height: 960 })
  await page.emulateMedia({ colorScheme: 'light' })
  await capture(page, 'phase-assistant')
  const state = () => post('desktop-releases', ada, { org })
  const deploy = async (cmd, expected) =>
    post('desktop-change', ada, { org, revision: (await state()).revision, ...cmd }, expected)
  const publish = { operation: 'publish', department: child, channel: 'pilot', zoom: '1.25' }
  await deploy({ ...publish, artifact: 'baseline' })
  const baseline = await post('desktop-offer', member, { platform })
  await deploy({ ...publish, artifact: 'pilot' })
  const offer = await post('desktop-offer', member, { platform })
  assert.ok(offer && offer.id !== baseline.id)
  assert.equal(await post('desktop-offer', hq, { platform }), null)
  assert.equal(await post('desktop-offer', member, { platform: 'win32-x64' }), null)
  const download = () =>
    fetch(app.identity + '/api/desktop-download', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + member },
      body: new URLSearchParams({ platform, id: offer.id }),
    })
  await post(
    'desktop-receipt',
    member,
    { platform, id: offer.id, version: offer.version, device: randomUUID(), kind: 'applied', zoom: '1.25' },
    409,
  )
  const downloadResponse = await download()
  assert.equal(downloadResponse.status, 200)
  if (process.env.DSH_PHASE_MAC_DMG) {
    const { installAndCheck } = await import('./phase-two-native-mac.mjs')
    await installAndCheck({ root, response: downloadResponse, offer, origin: app.identity, password, state, capture })
  } else {
    assert.equal(hash(Buffer.from(await downloadResponse.arrayBuffer())), offer.sha256)
    const session = await officeSignIn(app.identity, 'sam', password, async (url, options) => {
      const res = await fetch(url, options)
      assert.equal(res.status, 200, new URL(url).pathname)
      return res
    })
    const device = randomUUID()
    await session.syncDelivery(device, platform, offer.version, () => undefined)
    assert.deepEqual((await state()).receipts.map(row => row.kind).sort(), ['download', 'installed'])
    await session.syncDelivery(device, platform, offer.version, zoom => zoom)
    await session.logout()
  }
  assert.deepEqual((await state()).receipts.map(row => row.kind).sort(), ['applied', 'download', 'installed'])
  await nav(page, '客户端与交付')
  await page.getByText('策略已应用', { exact: true }).waitFor()
  await capture(page, 'phase-delivery')
  await deploy({ operation: 'pause', id: offer.id })
  assert.equal(await post('desktop-offer', member, { platform }), null)
  assert.equal((await download()).status, 403)
  await post(
    'desktop-receipt',
    member,
    { platform, id: offer.id, kind: 'installed', version: offer.version, device: randomUUID() },
    409,
  )
  await deploy({ operation: 'rollback', id: baseline.id })
  const restored = await post('desktop-offer', member, { platform })
  assert.equal(restored.sha256, baseline.sha256)
  await writeFile(join(root, 'packages', 'baseline.dmg'), 'modified')
  await post('desktop-download', member, { platform, id: restored.id }, 409)
  const deadline=Date.now()+7000
  let receipts
  do {
    receipts=(await state()).receipts
    if (receipts.filter(row=>row.kind!=='download').every(row=>row.stale)) break
    await new Promise(resolve=>setTimeout(resolve,100))
  } while (Date.now()<deadline)
  assert.ok(receipts.filter(row=>row.kind!=='download').every(row=>row.stale))
  assert.ok(receipts.filter(row=>row.kind==='download').every(row=>!row.stale))
  await post('desktop-releases', member, { org }, 403)
  await post('usage-statement', ada, { org: 'south' }, 403)
  await page.setViewportSize(initial)
  return rollback.id
}
