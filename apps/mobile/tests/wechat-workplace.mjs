/** Exercise the mini app's worker paths without a WeChat identity or a public deployment. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { request } from 'node:https'
import { setTimeout as delay } from 'node:timers/promises'
import { keys } from '../../cli/tests/profiles/workplace/profile-fixture.mjs'
import { mobileWorkplace, seedLibrary } from '../../web/tests/workplace/mobile-fixture.mjs'
import { startMobileProxy } from '../../web/tests/workplace/mobile-proxy.mjs'

process.env.DSH_TEST_COLLAB = '1'
const workplace = await mobileWorkplace({ pollMs: 2000 })
let edge
try {
  edge = await startMobileProxy({ root: workplace.root, jobs: workplace.app.jobs })
  function call(method, path, token, body) {
    return new Promise((resolve, reject) => {
      const binary = Buffer.isBuffer(body)
      const req = request(edge.origin + path, {
        method, ca: edge.ca, headers: {
          ...(body ? { 'content-type': binary ? 'application/octet-stream' : 'application/json' } : {}),
          ...(token ? { authorization: 'Bearer ' + token } : {}),
        }, signal: AbortSignal.timeout(8000),
      }, res => {
        const chunks = []
        res.on('data', chunk => chunks.push(chunk))
        res.on('error', reject)
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()) }))
      })
      req.on('error', reject)
      req.end(binary ? body : JSON.stringify(body))
    })
  }
  // No application binding or provider credentials are installed in this profile.
  const unavailable = await call('POST', '/mobile/wechat/login', null, { user: 'sam', key: keys.sam, code: 'not-a-live-code' })
  assert.equal(unavailable.status, 503)
  assert.equal(unavailable.body.error, 'wechat-unavailable')
  const member = await seedLibrary(workplace.app)
  const list = await call('GET', '/mobile/library', member.editor)
  assert.equal(list.status, 200)
  assert.ok(list.body.items.some(item => item.id === member.id))
  const doc = await call('GET', '/mobile/library?owner=ada&id=' + member.id, member.editor)
  assert.equal(doc.status, 200)
  assert.equal(doc.body.versions.at(-1).text, 'Review the release checklist.\n')
  const id = randomUUID()
  const taskPath = '/mobile/jobs/' + id
  const accepted = await call('PUT', taskPath + '?filename=notes.txt&title=Review', member.editor, Buffer.from('Test note\n'))
  assert.equal(accepted.status, 200)
  assert.equal((await call('POST', taskPath + '/cancel', member.owner, {})).status, 404)
  assert.equal((await call('POST', taskPath + '/cancel', null, {})).status, 401)
  assert.equal((await call('POST', taskPath + '/cancel', member.editor, {})).status, 200)
  const until = Date.now() + 15000
  while (Date.now() < until && workplace.jobs().find(j => j.id === id)?.state !== 'cancelled') await delay(60)
  assert.equal(workplace.jobs().find(j => j.id === id)?.state, 'cancelled')
  console.log('PASS missing WeChat binding returns 503; a separately authenticated member reads the real shared document')
  console.log('PASS owner stops their remote task through HTTPS; the ledger settles as cancelled; another member and anonymous access are denied')
} finally {
  try { await edge?.close() } finally { await workplace.close() }
}
