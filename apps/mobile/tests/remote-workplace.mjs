/** Run the mobile client's production network layer against the installed workplace profile. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { bucket, digest, keys } from '../../cli/tests/profiles/workplace/profile-fixture.mjs'
import { mobileWorkplace } from '../../web/tests/workplace/mobile-fixture.mjs'
import { startMobileProxy } from '../../web/tests/workplace/mobile-proxy.mjs'

const target = process.argv[2]
assert.ok(['ios', 'android'].includes(target), 'Select ios or android')
const driver = fileURLToPath(new URL(
  target === 'ios' ? '../ios/Tests/run-live.sh' : '../android/check-transport.sh', import.meta.url,
))
const service = await mobileWorkplace()
let edge
try {
  edge = await startMobileProxy({ root: service.root, jobs: service.app.jobs })
  const ca = join(service.root, 'test-ca.pem')
  await writeFile(ca, edge.ca)
  const revokeDir = join(service.root, 'revoke')
  await mkdir(revokeDir, { mode: 0o700 })
  const controller = new AbortController()
  async function revokeMember() {
    while (!controller.signal.aborted) {
      if (await stat(join(revokeDir, 'request'), { throwIfNoEntry: false })) break
      await delay(50)
    }
    if (controller.signal.aborted) return
    const admin = await fetch(service.app.jobs + '/mobile/login', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'ada', key: keys.ada }),
    })
    assert.equal(admin.status, 200)
    const { token } = await admin.json()
    const revoked = await fetch(service.app.identity + '/api/revoke', {
      method: 'POST', headers: { authorization: 'Bearer ' + token }, body: new URLSearchParams({ org: 'north', target: 'sam' }),
    })
    assert.equal(revoked.status, 200)
    await writeFile(join(revokeDir, 'ack'), '')
  }
  const revocation = revokeMember()
  const run = promisify(execFile)('/bin/sh', [driver], {
    env: { ...process.env, S33_REVOKE_DIR: revokeDir, S33_ORIGIN: edge.origin, S33_CA_PEM: ca, S33_USER: 'sam', S33_KEY: keys.sam },
    timeout: 100000,
  })
  const [{ stdout }] = await Promise.all([run.finally(() => controller.abort()), revocation])
  const receipt = JSON.parse(stdout.trim().split('\n').at(-1))
  assert.equal(receipt.adminRevoked, true)
  const task = service.jobs().find((row) => row.id === receipt.taskId)
  assert.equal(service.jobs().length, 1)
  assert.equal(task?.state, 'succeeded')
  assert.equal(task.owner, 'sam')
  assert.equal(task.org, 'north')
  const object = service.objects().find((row) => row.id === task.id)
  assert.equal(object?.sha256, receipt.inputSha256)
  const [prefix] = await readdir(join(service.root, 'objects', bucket))
  const bytes = await readFile(join(service.root, 'objects', bucket, prefix, 'north', task.id))
  assert.equal(digest(bytes), receipt.inputSha256)
  assert.equal(task.textHash, receipt.inputSha256)
  assert.equal(task.report.trim().split(/\s+/u).at(-1), receipt.inputSha256)
  console.log(JSON.stringify({ target, ...receipt, bytes: bytes.length, verifiedJobs: 1, dockerReport: task.report.trim() }))
} finally {
  try { await edge?.close() } finally { await service.close() }
}
