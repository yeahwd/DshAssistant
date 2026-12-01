/** Disposable public workplace profile, account fixtures and independent S3 server. */
import assert from 'node:assert/strict'
import { execFile, fork, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('../../../../../', import.meta.url))
export const bucket = 'tenant-data'
const key = () => randomBytes(32).toString('hex')
export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const keys = { sam: key(), lee: key(), ada: key() }
const accessKeyId = 'dsh' + randomBytes(8).toString('hex'),
  secretAccessKey = key()
export async function objectServer(root) {
  const dir = join(root, 'objects')
  await mkdir(join(dir, bucket), { recursive: true })
  const child = spawn(
    process.env.DSH_TEST_RCLONE,
    [
      'serve',
      's3',
      dir,
      '--config',
      '/dev/null',
      '--addr',
      '127.0.0.1:0',
      '--auth-key',
      accessKeyId + ',' + secretAccessKey,
      '--vfs-cache-mode',
      'off',
      '--log-level',
      'INFO',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  const exit = once(child, 'exit')
  let log = ''
  const ready = new Promise((resolve) =>
    child.stderr.on('data', (chunk) => {
      log = (log + chunk).slice(-2048)
      const match = log.match(/http:\/\/127\.0\.0\.1:\d+/u)
      if (match) resolve(match[0])
    }),
  )
  const timer = setTimeout(() => child.kill('SIGKILL'), 20000)
  try {
    const endpoint = await Promise.race([
      ready,
      exit.then(() => {
        throw new Error('S3 did not become ready: ' + log.replaceAll(secretAccessKey, '[private]'))
      }),
    ])
    return {
      endpoint,
      async close() {
        child.kill('SIGTERM')
        await exit
      },
    }
  } finally {
    clearTimeout(timer)
  }
}
export async function prepare(root, workerBundle) {
  await mkdir(root, { recursive: true })
  const bundle = process.env.DSH_TEST_WORKPLACE_BUNDLE ?? join(repo, 'packages/bundle/workplace-server')
  const profile = workerBundle ? 'workplace-worker' : 'workplace-server'
  for (const layer of workerBundle ? [bundle, workerBundle] : [bundle]) {
    await promisify(execFile)(
      process.execPath,
      [join(repo, 'apps/cli/lib/bin.js'), 'plugin', '--profile', profile, 'add', 'link:' + layer],
      {
        cwd: root,
        env: { ...process.env, NODE_PATH: undefined, DSH_HOME: join(root, 'home'), CI: '1', pnpm_config_offline: 'true' },
        timeout: 60000,
      },
    )
  }
  await writeFile(
    join(root, 'observer.yml'),
    JSON.stringify([
      ...(process.env.DSH_TEST_COLLAB ? [{ id: 'session-title-llm', disabled: true }] : []),
      { insert: [{ id: 'test-probe', name: new URL('./storage-observer.mjs', import.meta.url).href }] },
    ]),
  )
  await writeFile(
    join(root, 'accounts.json'),
    JSON.stringify(
      Object.entries(keys).map(([user, k]) => ({
        user,
        org: user === 'lee' ? 'south' : 'north',
        role: user === 'sam' ? 'member' : 'admin',
        keyDigest: digest(k),
      })),
    ),
    { mode: 0o600 },
  )
}
export async function addGovernanceConnector(root) {
  const path = join(root, 'observer.yml')
  const overlay = JSON.parse(await readFile(path, 'utf8'))
  overlay.push({ insert: [
    { id: 'test-connector-provider', required: true, name: new URL('./governance-connector.mjs', import.meta.url).href,
      config: { receipt: join(root, 'connector-dispatch') } },
  ] })
  await writeFile(path, JSON.stringify(overlay))
}
export async function boot(root, endpoint, expectedFailure, profile = 'workplace-server', publication, catalog, retentionSweepMs) {
  const settings = join(root, 's3.json')
  await writeFile(
    settings,
    JSON.stringify({
      endpoint,
      bucket,
      region: 'us-east-1',
      accessKeyId,
      secretAccessKey,
      port: 0,
      maxUploadBytes: catalog ? 65536 : 1024,
      ...(process.env.DSH_TEST_COLLAB ? {collaboration:{maxTextBytes:8192,maxLines:500,pollMs:300}} : {}),
      ...(catalog ? { catalog } : {}),
      ...(retentionSweepMs ? { retentionSweepMs } : {}),
      ...(publication ? { publication } : {}),
      maxConcurrent: process.env.DSH_TEST_COLLAB || publication || catalog ? 8 : 1,
      pageSize: 1,
      linkTtlMs: publication ? 30000 : 1000,
      timeoutMs: 8000,
    }),
    { mode: 0o600 },
  )
  const source = process.env.DSH_EXAMPLE_MODE === 'src'
  const child = fork(
    join(repo, source ? 'apps/cli/src/bin.ts' : 'apps/cli/lib/bin.js'),
    ['--profile', profile, '--patch', join(root, 'observer.yml')],
    {
      cwd: root,
      silent: true,
      execArgv: source ? ['--import', import.meta.resolve('tsx/esm')] : [],
      env: {
        ...process.env,
        NODE_PATH: undefined,
        DSH_HOME: join(root, 'home'),
        DSH_AGENTS_HOME: join(root, 'agents'),
        DSH_BUNDLED_SKILL_DIR: join(root, 'skills'),
        DSH_WORKPLACE_ACCOUNTS_FILE: join(root, 'accounts.json'),
        DSH_WORKPLACE_OBJECTS_FILE: settings,
        DSH_WORKPLACE_WORKER_FILE: join(root, 'worker.json'),
        DSH_WORKPLACE_PORT: '0',
        DSH_TELEMETRY_DISABLED: '1',
        TSX_TSCONFIG_PATH: join(repo, 'tsconfig.json'),
        DEEPSEEK_API_KEY: '',
      },
    },
  )
  const exit = once(child, 'exit'),
    timer = setTimeout(() => child.kill('SIGKILL'), 120000)
  exit.finally(() => clearTimeout(timer))
  let diagnostics = ''
  for (const pipe of [child.stdout, child.stderr])
    pipe.on('data', (chunk) => {
      diagnostics = (diagnostics + chunk).slice(-4000)
    })
  const next = () =>
    Promise.race([once(child, 'message').then(([msg]) => msg), exit.then(([code]) => ({ exited: code }))])
  const state = await next()
  const close = async () => {
    if (child.connected) child.send({ action: 'stop' })
    const [code] = await exit
    if (expectedFailure) assert.match(diagnostics, expectedFailure)
    else assert.equal(code, 0, 'clean profile shutdown')
  }
  try {
    if (!expectedFailure) assert.ok(state.origin && state.identity, diagnostics)
    else
      assert.ok(
        !state.origin && (state.identity || state.exited !== 0),
        'inconsistent media must close storage admission',
      )
  } catch (error) {
    child.kill('SIGKILL')
    await exit
    throw error
  }
  return {
    ...state,
    close,
    async teamAgent(input) {
      const result=next()
      child.send({...input,action:'team-agent'})
      const state=await result
      assert.ok(!state.error,state.error)
      return state
    },
    async localPlan(id) {
      const result = next()
      child.send({action:'local-plan', id})
      const state = await result
      assert.ok(!state.error, state.error)
      return state
    },
    async checkObjectEntry() {
      const result = next()
      child.send({ action: 'check-object-entry' })
      assert.equal((await result).matched, true, 'Loader must execute the specified object entry')
    },
    async checkWorkerEntry() {
      const result = next()
      child.send({ action: 'check-worker-entry' })
      const checked = await result
      assert.equal(checked.matched, true, 'Loader must execute the expected worker entry: '+ JSON.stringify(checked))
    },
    async unload(id = 'workplace-objects') {
      const result = next()
      child.send({ action: 'unload', id })
      assert.equal((await result).removed, true)
    },
  }
}
export function query(root, sql, ...params) {
  const db = new DatabaseSync(join(root, 'home/workplace.sqlite'), { readOnly: true })
  try {
    return db.prepare(sql).all(...params)
  } finally {
    db.close()
  }
}
