/** Verify private objects on a disposable workplace profile and an independent S3 server. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { objectServer, prepare, boot, keys, bucket, query, digest } from './profile-fixture.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'dsh-workplace-object-'))
const live = join(scratch, 'live'), restored = join(scratch, 'restored')
let s3, app
function stored(root, id, org = 'north') {
  const [record] = query(root, 'SELECT value FROM u_workplace_objects_objects WHERE key=?', org + '/' + id)
  return record && JSON.parse(record.value)
}
async function login(user) {
  const res = await fetch(app.identity + '/api/login', {
    method: 'POST',
    body: new URLSearchParams({ user, key: keys[user] }),
  })
  assert.equal(res.status, 200)
  return (await res.json()).session
}
async function call(path, token, method = 'GET', body) {
  try {
    return await fetch(app.origin + path, {
      method,
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/octet-stream' },
      body,
      signal: AbortSignal.timeout(15000),
    })
  } catch (cause) {
    throw new Error(method + ' ' + path.split('?')[0] + ' transport failed', { cause })
  }
}
const bytes = Buffer.from('S25 independent object bytes\n'),
  id = randomUUID(),
  path = '/objects/' + id
async function download(token) {
  const link = await call(path + '/link', token, 'POST')
  assert.equal(link.status, 200)
  const signed = await link.json(),
    res = await call(signed.path, token)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('cache-control'), 'private, no-store')
  assert.equal(digest(Buffer.from(await res.arrayBuffer())), digest(bytes))
  return signed
}
try {
  await prepare(live)
  s3 = await objectServer(live)
  app = await boot(live, s3.endpoint)
  const sam = await login('sam'),
    lee = await login('lee'),
    ada = await login('ada')
  const put = await call(path, sam, 'PUT', bytes)
  assert.equal(put.status, 200, await put.clone().text())
  assert.equal((await put.json()).sha256, digest(bytes))
  assert.equal((await call(path, sam, 'PUT', bytes)).status, 200)
  assert.equal((await call(path, sam, 'PUT', Buffer.from('changed'))).status, 409)
  assert.equal((await call('/objects/' + randomUUID(), sam, 'PUT', Buffer.alloc(1025))).status, 413)
  for (const actor of [lee, ada]) {
    for (const [suffix, method] of [
      ['', 'GET'],
      ['/link', 'POST'],
      ['', 'DELETE'],
    ])
      assert.equal((await call(path + suffix, actor, method)).status, 404)
    assert.deepEqual((await (await call('/objects', actor)).json()).items, [])
  }
  assert.equal((await call(path, ada, 'PUT', bytes)).status, 404)
  const southernBytes = Buffer.from('separate tenant')
  assert.equal((await call(path, lee, 'PUT', southernBytes)).status, 200)
  const southernGrant = await (await call(path + '/link', lee, 'POST')).json()
  assert.equal(await (await call(southernGrant.path, lee)).text(), southernBytes.toString())
  assert.equal((await call(path, lee, 'DELETE')).status, 204)
  const signed = await download(sam)
  assert.equal((await call(signed.path, lee)).status, 403)
  const otherSession = await login('sam')
  assert.equal((await call(signed.path, otherSession)).status, 403)
  await delay(Math.max(0, signed.expiresAt - Date.now()) + 10)
  assert.equal((await call(signed.path, sam)).status, 403)
  const grant = await (await call(path + '/link', sam, 'POST')).json()
  const revoke = await fetch(app.identity + '/api/revoke', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + ada },
    body: new URLSearchParams({ org: 'north', target: 'sam' }),
  })
  assert.equal(revoke.status, 200)
  assert.equal((await call(grant.path, sam)).status, 401)
  assert.equal(
    (
      await fetch(app.identity + '/api/restore', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + ada },
        body: new URLSearchParams({ org: 'north', target: 'sam' }),
      })
    ).status,
    200,
  )
  const active = await login('sam')
  const prefix = JSON.parse(query(live, 'SELECT value FROM unit_globals WHERE unit=?', 'workplace_objects')[0].value)
    .location.prefix
  const external = join('objects', bucket, prefix, 'north', id)
  assert.equal(digest(await readFile(join(live, external))), digest(bytes))
  assert.equal((await fetch(s3.endpoint + '/' + bucket + '/' + prefix + '/north/' + id)).ok, false)
  const partial = randomUUID()
  const req = httpRequest(app.origin + '/objects/' + partial, {
    method: 'PUT',
    headers: { authorization: 'Bearer ' + active, 'content-length': 100, 'content-type': 'application/octet-stream' },
  })
  req.on('error', () => {})
  await new Promise((resolve) => req.write(Buffer.from('partial'), resolve))
  const reach = async (expected) => {
    const deadline = Date.now() + 5000
    do {
      if ((await call(path, active)).status === expected) return
      await delay(15)
    } while (Date.now() < deadline)
    assert.fail('Incomplete upload did not enter or release its admission slot')
  }
  try {
    await reach(503)
  } finally {
    req.destroy()
  }
  await reach(200)
  assert.equal(stored(live, partial), undefined)
  console.log('PASS tenant ownership, upload limits, link expiry and live revocation, SHA-256 on both media')
  const second = randomUUID(),
    other = '/objects/' + second
  await s3.close()
  s3 = undefined
  assert.equal((await call(other, active, 'PUT', bytes)).status, 503)
  assert.equal(stored(live, second).state, 'uploading')
  assert.equal(stored(live, partial), undefined)
  await app.close()
  app = undefined
  s3 = await objectServer(live)
  app = await boot(live, s3.endpoint)
  const current = await login('sam')
  assert.equal((await call(path, active)).status, 401)
  assert.equal(stored(live, second).state, 'ready')
  assert.equal(stored(live, partial), undefined)
  assert.equal(digest(await readFile(join(live, 'objects', bucket, prefix, 'north', second))), digest(bytes))
  const firstPage = await (await call('/objects', current)).json()
  assert.equal(firstPage.items.length, 1)
  assert.ok(firstPage.next)
  const lastPage = await (await call('/objects?after=' + firstPage.next, current)).json()
  assert.equal(lastPage.items.length, 1)
  assert.equal(lastPage.next, null)
  await s3.close()
  s3 = undefined
  assert.equal((await call(other, current, 'DELETE')).status, 503)
  assert.equal(stored(live, second).state, 'deleting')
  assert.equal((await call(other, current)).status, 404)
  await app.close()
  app = undefined
  s3 = await objectServer(live)
  app = await boot(live, s3.endpoint)
  assert.equal(stored(live, second).state, 'deleted')
  await assert.rejects(readFile(join(live, 'objects', bucket, prefix, 'north', second)), { code: 'ENOENT' })
  assert.equal((await call(other, await login('sam'), 'PUT', bytes)).status, 409)
  await app.unload()
  await assert.rejects(call(path, current))
  await app.close()
  app = undefined
  await s3.close()
  s3 = undefined
  console.log('PASS interrupted client body, durable pending PUT/DELETE, cold reconciliation and unload')
  await cp(live, restored, { recursive: true, verbatimSymlinks: true })
  s3 = await objectServer(restored)
  app = await boot(restored, s3.endpoint)
  assert.equal((await call(path, active)).status, 401)
  await download(await login('sam'))
  assert.equal(stored(restored, second).state, 'deleted')
  await app.close()
  app = undefined
  await s3.close()
  s3 = undefined
  const dbfile = join(restored, 'home/workplace.sqlite'),
    good = await readFile(dbfile)
  const db = new DatabaseSync(dbfile)
  try {
    db.prepare('UPDATE units SET version=99 WHERE name=?').run('workplace_objects')
  } finally {
    db.close()
  }
  s3 = await objectServer(restored)
  app = await boot(restored, s3.endpoint, /workplace_objects.*version 99/u)
  await app.close()
  app = undefined
  assert.equal(query(restored, 'SELECT version FROM units WHERE name=?', 'workplace_objects')[0].version, 99)
  await s3.close()
  s3 = undefined
  await writeFile(dbfile, good)
  await writeFile(join(restored, external), 'wrong bytes')
  s3 = await objectServer(restored)
  app = await boot(restored, s3.endpoint, /Workplace object integrity mismatch/u)
  await app.close()
  app = undefined
  await s3.close()
  s3 = undefined
  await writeFile(join(restored, external), await readFile(join(live, external)))
  s3 = await objectServer(restored)
  app = await boot(restored, s3.endpoint)
  await download(await login('sam'))
  console.log('PASS restored paired media, rejected unsupported schema and damaged object, recovered verified bytes')
} finally {
  try {
    await app?.close()
  } finally {
    try {
      await s3?.close()
    } finally {
      await rm(scratch, { recursive: true, force: true })
    }
  }
}
