/** Restore the former packaged server with its stopped data copy after starting an upgraded candidate. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { boot, digest, keys, objectServer, prepare } from '../../../cli/tests/profiles/workplace/profile-fixture.mjs'
const archived = process.env.DSH_TEST_PRIOR_WORKPLACE
if (!archived) throw new Error('Provide the previous isolated package installation and its archives')
const repo = fileURLToPath(new URL('../../../../', import.meta.url)),
  root = await mkdtemp(join(tmpdir(), 'phase-three-rollback-'))
const before = join(root, 'old'),
  frozen = join(root, 'stopped'),
  candidate = join(root, 'candidate'),
  restored = join(root, 'rolled-back')
const bytes = Buffer.from('private rollback control ' + randomUUID()),
  id = randomUUID(),
  org = 'north'
const old = join(archived, 'workplace-server'),
  current = join(repo, 'packages/bundle/workplace-server')
const copy = (src, dst) => cp(src, dst, { recursive: true, verbatimSymlinks: true })
let app, store
async function bootAt(dir, oldRelease) {
  process.env.DSH_WORKPLACE_GROUP_FILE = join(dir, 'group.json')
  process.env.DSH_TEST_PUBLICATION_ENTRY = join(
    oldRelease ? archived : join(repo, 'packages/storage'),
    'storage-workplace/lib/index.js',
  )
  store = await objectServer(dir)
  app = await boot(dir, store.endpoint)
  await app.checkObjectEntry()
}
async function stop() {
  await app?.close()
  app = undefined
  await store?.close()
  store = undefined
}
async function post(action, token, data, status = 200) {
  const res = await fetch(app.identity + '/api/' + action, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token },
    body: new URLSearchParams(data),
  })
  assert.equal(res.status, status, action)
  if (status === 404) return
  return res.json()
}
const login = async (user, status = 200) => (await post('login', '', { user, key: keys[user] }, status)).session
async function inspect(legacy) {
  const admin = await login('ada')
  const roster = await post('roster', admin, { org })
  assert.ok(roster.some((row) => row.user === 'sam' && row.status === 'revoked'))
  await login('sam', 401)
  await post('group-directory', admin, { org }, legacy ? 404 : 200)
  const headers = { authorization: 'Bearer ' + admin }
  const link = await fetch(app.origin + '/objects/' + id + '/link', { method: 'POST', headers })
  assert.equal(link.status, 200)
  const res = await fetch(app.origin + (await link.json()).path, { headers })
  assert.equal(res.status, 200)
  assert.equal(digest(Buffer.from(await res.arrayBuffer())), digest(bytes))
}
try {
  const archives = await readdir(join(archived, 'archives'))
  for (const name of ['workplace-identity', 'storage-workplace', 'workplace-server']) {
    const file = archives.find((f) => f.startsWith('deepseek-ai-dsh-' + name + '-') && f.endsWith('.tgz'))
    assert.ok(file)
    const module = name === 'workplace-server' ? 'cordis.patch.yml' : 'lib/index.js'
    const verified = (
      await promisify(execFile)('tar', ['-xOf', join(archived, 'archives', file), 'package/' + module], {
        encoding: 'buffer',
        maxBuffer: 33554432,
      })
    ).stdout
    const expected = join(archived, name)
    if (name !== 'workplace-server')
      assert.equal(await realpath(join(old, 'node_modules/@deepseek-ai/dsh-' + name)), await realpath(expected))
    assert.equal(digest(await readFile(join(expected, module))), digest(verified))
    console.log('Verified archived component', name, digest(verified))
  }
  process.env.DSH_WORKPLACE_GOVERNANCE = '1'
  process.env.DSH_TEST_WORKPLACE_BUNDLE = old
  await prepare(before)
  await writeFile(
    join(before, 'group.json'),
    JSON.stringify({
      name: 'Group',
      headquarters: 'south',
      administrators: ['lee'],
      companies: [
        { org, name: 'North' },
        { org: 'south', name: 'South' },
      ],
    }),
  )
  await bootAt(before, true)
  const admin = await login('ada')
  const put = await fetch(app.origin + '/objects/' + id, {
    method: 'PUT',
    headers: { authorization: 'Bearer ' + admin, 'content-type': 'application/octet-stream' },
    body: bytes,
  })
  assert.equal(put.status, 200)
  await post('revoke', admin, { org, target: 'sam' })
  await inspect(true)
  await stop()
  await copy(before, frozen)
  process.env.DSH_TEST_WORKPLACE_BUNDLE = current
  await prepare(candidate)
  for (const file of ['accounts.json', 'group.json', 'objects']) await copy(join(frozen, file), join(candidate, file))
  for (const file of await readdir(join(frozen, 'home')))
    if (file !== 'profiles') await copy(join(frozen, 'home', file), join(candidate, 'home', file))
  await bootAt(candidate, false)
  await inspect(false)
  await stop()
  await copy(frozen, restored)
  await bootAt(restored, true)
  await inspect(true)
  console.log(
    'PASS previous packaged server to candidate to previous packaged server, matching data backup, private download SHA-256, active admin and denied revoked account',
  )
} finally {
  await stop()
  await rm(root, { recursive: true, force: true })
}
