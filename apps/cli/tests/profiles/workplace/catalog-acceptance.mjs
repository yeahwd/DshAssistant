/** Real workplace registry and a second, independently installed DSH consumer profile. */
import assert from 'node:assert/strict'
import { execFile, fork } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { boot, digest, keys, objectServer, prepare, query } from './profile-fixture.mjs'

const run = promisify(execFile)
const root = await mkdtemp(join(tmpdir(), 'dsh-catalog-'))
const repo = fileURLToPath(new URL('../../../../../', import.meta.url))
const cli = join(repo, 'apps/cli/lib/bin.js')
const scope = '@workplace',
  kinds = ['expert', 'skill', 'template', 'connector']
const settings = { organization: 'north', scope, maxFiles: 20, maxExpandedBytes: 65536, maxVersions: 8 }
const consumer = join(root, 'consumer'),
  home = join(consumer, 'home')
const env = {
  ...process.env,
  DSH_HOME: home,
  DSH_AGENTS_HOME: join(consumer, 'agents'),
  DSH_TELEMETRY_DISABLED: '1',
  CI: '1',
  NO_PROXY: '127.0.0.1,localhost',
  no_proxy: '127.0.0.1,localhost',
  pnpm_config_minimum_release_age: '0',
  npm_config_minimum_release_age: '0',
  pnpm_config_fetch_retries: '0',
  XDG_CACHE_HOME: join(consumer, 'cache'),
  XDG_DATA_HOME: join(consumer, 'data'),
  PATH: join(repo, 'node_modules/.bin') + ':' + process.env.PATH,
}
const profile = join(home, 'profiles', 'catalog-consumer')
const observer = join(consumer, 'observe.yml')
const outcomes = [],
  pass = (text) => {
    outcomes.push(text)
    console.log('PASS ' + text)
  }
let store, app, tokens
const start = async () => {
  app = await boot(root, store.endpoint, undefined, 'workplace-server', undefined, settings)
  if (process.env.DSH_TEST_PUBLICATION_ENTRY) await app.checkObjectEntry()
  tokens = Object.fromEntries(
    await Promise.all(
      Object.entries(keys).map(async ([user, key]) => {
        const response = await fetch(app.identity + '/api/login', {
          method: 'POST',
          body: new URLSearchParams({ user, key }),
        })
        assert.equal(response.status, 200)
        return [user, (await response.json()).session]
      }),
    ),
  )
}
async function request(path, user, method = 'GET', body, expected = 200) {
  const binary = Buffer.isBuffer(body)
  const res = await fetch(app.origin + path, {
    method,
    headers: {
      ...(user ? { authorization: 'Bearer ' + tokens[user] } : {}),
      ...(body ? { 'content-type': binary ? 'application/octet-stream' : 'application/json' } : {}),
    },
    body: binary ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  })
  assert.equal(res.status, expected, method + ' ' + path)
  return res
}
const decide = (row, action, expected = 200, user = 'ada') =>
  request(
    '/catalog/decide',
    user,
    'POST',
    { name: row.name, version: row.version, sha256: row.sha256, action },
    expected,
  )
const index = async () => (await (await request('/catalog/index.json')).json()).plugins
async function publish(type, version, range = '*', user = 'sam', reject = false) {
  const name = scope + '/' + (user === 'ada' ? 'own-' : '') + type,
    dir = join(root, user + '-' + type + '-' + version)
  await mkdir(dir)
  const manifest = {
    name,
    version,
    type: 'module',
    ...(type === 'template' ? { dependencies: { '@workplace/expert': '1.0.0' } } : {}),
    exports: './index.js',
    engines: { dsh: range },
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  }
  const value = { type, version }
  await writeFile(join(dir, 'package.json'), JSON.stringify(manifest))
  await writeFile(
    join(dir, 'index.js'),
    (type === 'template' ? "import { version as expertVersion } from '@workplace/expert'\n" : '') +
      'export const version = ' +
      JSON.stringify(version) +
      '\n' +
      'export function apply(ctx){ ctx.provide(' +
      JSON.stringify('catalogFixture' + type) +
      ',' +
      (type === 'template' ? '{...' + JSON.stringify(value) + ',expertVersion}' : JSON.stringify(value)) +
      ') }\n',
  )
  await writeFile(join(dir, 'cordis.patch.yml'), JSON.stringify([{ insert: [{ id: 'sample-' + type, name }] }]))
  const { stdout } = await run('npm', ['pack', '--ignore-scripts', '--offline', '--json'], { cwd: dir, env })
  const bytes = await readFile(join(dir, JSON.parse(stdout)[0].filename))
  const object = randomUUID(),
    row = { name, version, sha256: digest(bytes) }
  const submit = { object, title: 'Catalog ' + type, category: type }
  await request('/objects/' + object, user, 'PUT', bytes)
  await request('/catalog/submit', user, 'POST', submit)
  await request('/catalog/submit', user, 'POST', submit)
  const review = (await (await request('/catalog/reviews', 'ada')).json()).find(
    (r) => r.manifest.name === name && r.manifest.version === version,
  )
  assert.equal(review.state, 'submitted')
  assert.equal(review.sha256, row.sha256)
  const archive = '/catalog/review-archive?' + new URLSearchParams({ name, version })
  await request(archive,undefined,'GET',undefined,401)
  await request(archive,'lee','GET',undefined,403)
  if (user === 'ada') await request(archive,'sam','GET',undefined,404)
  const reviewed = Buffer.from(await (await request(archive, 'ada')).arrayBuffer())
  assert.deepEqual(reviewed, bytes)
  const path = '/catalog/archives/' + encodeURIComponent(name) + '/' + version + '.tgz'
  await request(path, undefined, 'GET', undefined, 404)
  await decide(row, 'publish', user === 'ada' ? 403 : 409)
  await decide({ ...row, sha256: '0'.repeat(64) }, 'approve', 409)
  await decide(row, 'approve', 403, 'lee')
  if (user === 'ada') {
    await decide(row, 'approve', 403)
    return row
  }
  await decide(row, 'approve', 403, user)
  if (reject) {
    await decide(row, 'reject')
    await decide(row, 'publish', 409)
    return row
  }
  await decide(row, 'approve')
  await decide(row, 'publish')
  const meta = await (await request('/catalog/registry/' + encodeURIComponent(name))).json()
  assert.deepEqual(meta.versions[version].dependencies, manifest.dependencies)
  assert.equal(meta.versions[version].dist.integrity, 'sha512-' + createHash('sha512').update(bytes).digest('base64'))
  assert.equal(meta.versions[version].dist.tarball, app.origin + path)
  assert.deepEqual(Buffer.from(await (await request(path)).arrayBuffer()), bytes)
  return row
}
const plugin = (args) =>
  run(process.execPath, [cli, 'plugin', '--profile', 'catalog-consumer', ...args], {
    cwd: consumer,
    env,
    timeout: 45000,
  })
const install = (...specs) => plugin(['add', ...specs, '--registry=' + app.origin + '/catalog/registry/'])
async function probe(toggle) {
  const child = fork(cli, ['--profile', 'catalog-consumer', '--patch', observer], {
    cwd: consumer,
    env: { ...env, DSH_TEST_CATALOG_TOGGLE: toggle },
    silent: true,
    execArgv: [],
    timeout: 25000,
  })
  const exit = once(child, 'exit'),
    messages = []
  let diagnostic = ''
  child.stderr.on('data', (data) => {
    diagnostic = (diagnostic + data).slice(-3000)
  })
  child.stdout.resume()
  child.on('message', (v) => messages.push(v))
  const [code] = await exit
  assert.equal(code, 0, diagnostic + JSON.stringify(messages))
  assert.equal(messages.length, 1, diagnostic)
  return messages[0].active
}
try {
  await mkdir(consumer)
  await writeFile(
    observer,
    JSON.stringify([
      { insert: [{ id: 'catalog-observer', name: new URL('./catalog-probe.mjs', import.meta.url).href }] },
    ]),
  )
  await prepare(root)
  store = await objectServer(root)
  await start()
  assert.deepEqual(await index(), [])
  await request('/catalog/reviews', undefined, 'GET', undefined, 401)
  await request('/catalog/reviews', 'lee', 'GET', undefined, 403)
  pass('empty catalog and organization access')
  await request('/catalog/review-archive?name=missing&version=1.0.0',undefined,'GET',undefined,401)
  await publish('expert', '1.0.0', '*', 'ada')
  const rows = {}
  for (const type of kinds) rows[type] = await publish(type, '1.0.0')
  await publish('skill', '1.1.0')
  await publish('template', '2.0.0', '>=999.0.0')
  await publish('connector', '1.2.0', '*', 'sam', true)
  await publish('expert', '1.2.0', '*', 'sam', true)
  assert.deepEqual((await index()).map((p) => p.metadata.category).sort(), [...kinds].sort())
  pass('four categories, review bytes, segregation of duties, digest, rejected and published versions')
  await plugin(['list', '--depth', '0'])
  const before = await probe()
  assert.deepEqual(before, {})
  const specs = kinds.map((k) => scope + '/' + k + '@1.0.0')
  await install(...specs)
  const active = await probe()
  for (const kind of kinds)
    assert.deepEqual(active[kind], {
      type: kind,
      version: '1.0.0',
      ...(kind === 'template' ? { expertVersion: '1.0.0' } : {}),
    })
  pass(
    'four published packages install from the private registry and activate in a clean product profile; the template loads its declared dependency',
  )
  await install(scope + '/skill@1.1.0')
  assert.equal((await probe()).skill.version, '1.1.0')
  await install(scope + '/skill@1.0.0')
  assert.equal((await probe()).skill.version, '1.0.0')
  await probe('off')
  assert.equal((await probe()).skill, undefined)
  assert.equal(JSON.parse(await readFile(join(profile, 'node_modules/@workplace/skill/package.json'))).version, '1.0.0')
  await probe('on')
  assert.equal((await probe()).skill.version, '1.0.0')
  await assert.rejects(install(scope + '/template@2.0.0'), (e) =>
    /incompatible|requires DSH|outside|does not satisfy/iu.test(e.stderr + ' ' + e.stdout),
  )
  assert.equal((await probe()).template.version, '1.0.0')
  pass('upgrade, rollback, disable, re-enable and incompatible version rejection with installed version retained')
  if (process.env.DSH_TEST_CATALOG_BROWSER === '1') {
    const { stdout } = await run(
      process.execPath,
      [
        join(repo, 'node_modules/vitest/vitest.mjs'),
        'run',
        '--config',
        'vitest.web.config.ts',
        'apps/web/tests/workplace-catalog.e2e.ts',
      ],
      {
        cwd: repo,
        env: {
          ...process.env,
          pnpm_config_minimum_release_age: '0',
          npm_config_minimum_release_age: '0',
          pnpm_config_fetch_retries: '0',
          DSH_TEST_CATALOG_URL: app.origin,
        },
        timeout: 105000,
      },
    )
    assert.match(stdout, /1 passed/u)
    pass('Chromium confirms, cancels and installs from the private registry and shows version incompatibility')
  }
  await decide(rows.skill, 'withdraw')
  assert.deepEqual(
    (await index()).find((p) => p.name === rows.skill.name).versions.map((v) => v.version),
    ['1.1.0'],
  )
  await request('/catalog/archives/%40workplace%2Fskill/1.0.0.tgz', undefined, 'GET', undefined, 410)
  assert.equal((await probe()).skill.version, '1.0.0')
  await plugin(['remove', ...kinds.map((k) => scope + '/' + k)])
  assert.deepEqual(await probe(), {})
  await assert.rejects(install(scope + '/skill@1.0.0'), (e) =>
    /matching version|not found|withdrawn|no_matching_version/iu.test(e.stderr + ' ' + e.stdout),
  )
  assert.deepEqual(await probe(), {})
  pass('withdrawal removes the version and returns HTTP 410; explicit uninstall removes every active extension')
  await app.close()
  app = undefined
  await start()
  assert.ok(
    (await index()).every((p) => p.versions.every((v) => v.source.registry === app.origin + '/catalog/registry/')),
  )
  await request('/catalog/archives/%40workplace%2Fskill/1.0.0.tgz', undefined, 'GET', undefined, 410)
  const persisted = query(root, 'SELECT value FROM u_workplace_catalog_releases').map((r) => JSON.parse(r.value))
  assert.equal(persisted.filter((r) => r.state === 'withdrawn').length, 1)
  assert.equal(persisted.filter((r) => r.state === 'rejected').length, 2)
  await app.unload()
  await assert.rejects(fetch(app.origin + '/catalog/index.json'))
  pass('restart preserves decisions and uninstalling the server closes distribution')
  if (process.env.DSH_TEST_CATALOG_EVIDENCE)
    await writeFile(
      join(process.env.DSH_TEST_CATALOG_EVIDENCE, 'receipts.json'),
      JSON.stringify(
        {
          outcomes,
          releases: persisted.map((r) => ({
            name: r.manifest.name,
            version: r.manifest.version,
            state: r.state,
            sha256: r.sha256,
            integrity: r.integrity,
          })),
        },
        null,
        2,
      ) + '\n',
    )
} finally {
  try {
    await app?.close()
  } finally {
    try {
      await store?.close()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
}
