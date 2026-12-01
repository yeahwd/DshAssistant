/** Real Docker worker lifecycle through the normal workplace profile and private object service. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { boot, bucket, digest, keys, objectServer, prepare, query } from './profile-fixture.mjs'

const root = await mkdtemp(join(tmpdir(), 'dsh-worker-'))
const socket = process.env.DSH_TEST_WORKER_SOCKET,
  image = process.env.DSH_TEST_WORKER_IMAGE
assert.ok(socket && image, 'Provide a dedicated Docker socket and an immutable local image ID')
const docker = async (...args) =>
  (await promisify(execFile)('docker', ['--host', 'unix://' + socket, ...args], { timeout: 15000 })).stdout.trim()
const owned = new Set()
let app, s3
const bootWorker = () => boot(root, s3.endpoint, undefined, 'workplace-worker')
async function login(user) {
  const r = await fetch(app.identity + '/api/login', {
    method: 'POST',
    body: new URLSearchParams({ user, key: keys[user] }),
  })
  assert.equal(r.status, 200)
  return (await r.json()).session
}
function route(id, token, method = 'GET', input, suffix = '') {
  return fetch(app.jobs + '/jobs/' + id + suffix, {
    method,
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: input && JSON.stringify(input),
    signal: AbortSignal.timeout(10000),
  })
}
async function until(fn) {
  const deadline = Date.now() + 20000
  do {
    const result = await fn()
    if (result) return result
    await delay(80)
  } while (Date.now() < deadline)
  throw new Error('Timed out waiting for worker state')
}
async function state(id, token, expected) {
  return until(async () => {
    const r = await route(id, token)
    assert.equal(r.status, 200)
    const x = await r.json()
    assert.ok(!['secret', 'lease', 'owner', 'text'].some((k) => k in x))
    if (x.state === expected && (expected !== 'running' || x.heartbeatAt)) return x
    if (['review', 'cancelled', 'succeeded'].includes(x.state)) throw new Error('Unexpected terminal state: ' + x.state)
  })
}
function record(id, org = 'north', user = 'sam') {
  return JSON.parse(
    query(root, 'SELECT value FROM u_workplace_jobs_jobs WHERE key=?', JSON.stringify([org, user, id]))[0].value,
  )
}
async function container(id, org, user) {
  const lease = record(id, org, user).lease
  const raw = await docker('inspect', 'dsh-job-' + lease)
  const [info] = JSON.parse(raw)
  assert.equal(info.Config.Labels['ai.deepseek.dsh.workplace.lease'], lease)
  owned.add(info.Id)
  return info
}
async function removed(id) {
  assert.equal(await docker('ps', '-aq', '--no-trunc', '--filter', 'id=' + id), '')
}
const doc = 'S26 document\nprivate synthetic data\n',
  input = { text: doc, delaySeconds: 7 }
try {
  await prepare(
    root,
    process.env.DSH_TEST_WORKER_BUNDLE ??
      fileURLToPath(new URL('../../../../../packages/bundle/workplace-worker', import.meta.url)),
  )
  await writeFile(
    join(root, 'worker.json'),
    JSON.stringify({
      provider: 'docker',
      socketPath: socket,
      image,
      port: 0,
      pollMs: 100,
      leaseMs: 30000,
      timeoutMs: 8000,
      maxPending: 12,
      maxBodyBytes: 8192,
      maxDelaySeconds: 60,
      memoryBytes: 33554432,
      nanoCpus: 250000000,
      pidsLimit: 24,
      workspaceBytes: 1048576,
    }),
    { mode: 0o600 },
  )
  s3 = await objectServer(root)
  app = await bootWorker()
  assert.ok(app.jobs, 'worker origin')
  if (process.env.DSH_TEST_WORKER_ENTRY) {
    await app.checkWorkerEntry()
    console.log('PASS Loader executed the specified package entry')
  }
  let sam = await login('sam'),
    lee = await login('lee')
  const id = randomUUID()
  assert.equal((await route(id, sam)).status, 404)
  console.log('PASS absent job returns 404 to its authenticated owner')
  if (process.env.DSH_TEST_WORKER_DESKTOP) {
    const { submitAndQuit } = await import('../../../../web/tests/workplace-desktop-job.mjs')
    await submitAndQuit(process.env.DSH_TEST_WORKER_DESKTOP, root, app.jobs + '/jobs/' + id, sam, input)
    console.log('PASS native Desktop acknowledged via its process API and quit before settlement')
  } else {
    assert.equal((await route(id, sam, 'PUT', input)).status, 200)
    console.log('INFO HTTP admission; native Desktop was not requested')
  }
  await state(id, sam, 'running')
  const first = await container(id)
  assert.equal(first.HostConfig.NetworkMode, 'none')
  assert.equal(first.HostConfig.ReadonlyRootfs, true)
  assert.equal(first.Config.User, '65534:65534')
  assert.deepEqual(first.HostConfig.CapDrop, ['ALL'])
  assert.equal(
    first.Mounts.some((m) => m.Type === 'bind' || m.Type === 'volume'),
    false,
  )
  assert.equal(
    first.Config.Env.some((v) => v.includes(sam) || v.includes(lee)),
    false,
  )
  const other = randomUUID()
  assert.equal((await route(other, lee, 'PUT', { text: 'OTHER TENANT PRIVATE WORK', delaySeconds: 12 })).status, 200)
  await state(other, lee, 'running')
  const second = await container(other, 'south', 'lee')
  assert.notEqual(record(id).secret, record(other, 'south', 'lee').secret)
  assert.equal(await docker('exec', second.Id, 'cat', '/work/input'), 'OTHER TENANT PRIVATE WORK')
  for (const [owner, foreignId] of [
    [sam, other],
    [lee, id],
  ]) {
    for (const [method, suffix] of [
      ['GET', ''],
      ['GET', '/result'],
      ['DELETE', ''],
      ['POST', '/publish'],
      ['GET', '/credentials'],
      ['GET', '/files'],
    ])
      assert.equal((await route(foreignId, owner, method, undefined, suffix)).status, 404)
  }
  console.log('PASS two live tenant workspaces, credentials, read-only root and network isolation')
  assert.equal((await route(other, lee, 'DELETE')).status, 200)
  await state(other, lee, 'cancelled')
  await removed(second.Id)
  assert.equal(record(other, 'south', 'lee').secret, '')
  console.log('PASS cancellation released the container, workspace and task credential')
  const success = await state(id, sam, 'succeeded')
  await removed(first.Id)
  const text = await (await route(id, sam, 'GET', undefined, '/result')).text()
  assert.equal(text, Buffer.byteLength(doc) + ' 2 5 ' + digest(doc) + '\n')
  // The client discards the publication response. Inspect the separate medium before retrying.
  await new Promise((resolve, reject) => {
    const req = request(
      app.jobs + '/jobs/' + id + '/publish',
      { method: 'POST', headers: { authorization: 'Bearer ' + sam } },
      (res) => {
        res.destroy()
        resolve()
      },
    )
    req.once('error', reject)
    req.end()
  })
  const prefix = JSON.parse(query(root, 'SELECT value FROM unit_globals WHERE unit=?', 'workplace_objects')[0].value)
    .location.prefix
  const artifactPath = join(root, 'objects', bucket, prefix, 'north', success.artifactId)
  const before = await stat(artifactPath, { bigint: true })
  const published = await route(id, sam, 'POST', undefined, '/publish')
  assert.equal(published.status, 200)
  assert.deepEqual(await published.json(), { id: success.artifactId, sha256: digest(text) })
  assert.equal((await stat(artifactPath, { bigint: true })).mtimeNs, before.mtimeNs)
  assert.equal(await readFile(artifactPath, 'utf8'), text)
  console.log('PASS reconciled discarded publication response, external digest and unchanged object modification time')
  console.log('PASS worker result retrieved after client exit and verified in independent S3 media:', text.trim())
  const loss = randomUUID(),
    job = { text: 'forced stop', delaySeconds: 30 }
  await route(loss, sam, 'PUT', job)
  await state(loss, sam, 'running')
  const node = await container(loss)
  await app.close()
  app = undefined
  await docker('kill', '--signal', 'KILL', node.Id)
  app = await bootWorker()
  sam = await login('sam')
  await state(loss, sam, 'review')
  await removed(node.Id)
  assert.equal((await (await route(loss, sam, 'PUT', job)).json()).state, 'review')
  assert.equal((await route(loss, sam, 'POST', undefined, '/publish')).status, 409)
  assert.equal(query(root, 'SELECT COUNT(*) AS n FROM u_workplace_objects_objects')[0].n, 1)
  console.log('PASS forced worker death during coordinator downtime, durable review and no duplicate publication')
  const restart = randomUUID()
  await route(restart, sam, 'PUT', job)
  await state(restart, sam, 'running')
  const restarted = await container(restart)
  await app.close()
  app = undefined
  await docker('restart', '-t', '0', restarted.Id)
  app = await bootWorker()
  sam = await login('sam')
  await state(restart, sam, 'review')
  await removed(restarted.Id)
  assert.equal((await route(restart, sam, 'GET', undefined, '/result')).status, 409)
  console.log('PASS actual container restart fenced and cleaned up without repeat dispatch')
  const retained = randomUUID()
  await route(retained, sam, 'PUT', { text: 'recover', delaySeconds: 2 })
  await state(retained, sam, 'running')
  const running = await container(retained)
  await app.unload('workplace-jobs')
  await assert.rejects(route(retained, sam))
  await app.close()
  app = undefined
  await until(async () => (await docker('inspect', '--format', '{{.State.Status}}', running.Id)) === 'exited')
  app = await bootWorker()
  sam = await login('sam')
  assert.equal((await state(retained, sam, 'succeeded')).state, 'succeeded')
  await removed(running.Id)
  console.log('PASS unload closed admission; independent node completed and settled after service restart')
} finally {
  try {
    await app?.close()
  } finally {
    try {
      await s3?.close()
    } finally {
      for (const id of owned) {
        if (await docker('ps', '-aq', '--no-trunc', '--filter', 'id=' + id)) await docker('rm', '-fv', id)
      }
      await rm(root, { recursive: true, force: true })
    }
  }
}
