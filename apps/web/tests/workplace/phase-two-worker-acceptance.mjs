/** Reconcile a completed Docker job to the private group report and its durable worker row. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { keys } from '../../../cli/tests/profiles/workplace/profile-fixture.mjs'
import { mobileWorkplace } from './mobile-fixture.mjs'
process.env.DSH_WORKPLACE_GOVERNANCE = '1'
const site = await mobileWorkplace({
  metering: {
    priceVersion: 'pilot-units',
    unitsPerJob: 2,
    organizationLimits: { north: 8, south: 8 },
    acceptNewJobs: true,
  },
})
try {
  const post = async (action, token, fields, expected = 200) => {
    const response = await fetch(site.app.identity + '/api/' + action, {
      method: 'POST',
      headers: token ? { authorization: 'Bearer ' + token } : {},
      body: new URLSearchParams(fields),
    })
    assert.equal(response.status, expected, action)
    return response.json()
  }
  const login = async user => (await post('login', null, { user, key: keys[user] })).session
  const admin = await login('ada'),
    employee = await login('sam'),
    other = await login('lee'),
    org = 'north',
    id = randomUUID()
  await post('group-change', admin, { org, revision: '0', action: 'department', name: 'Operations' })
  const department = (await post('group-directory', admin, { org })).departments[0].id
  await post('group-change', admin, { org, revision: '1', action: 'assign', department, user: 'sam' })
  const submit = () =>
    fetch(site.app.jobs + '/jobs/' + id, {
      method: 'PUT',
      headers: { authorization: 'Bearer ' + employee, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'A private test document', delaySeconds: 1 }),
    })
  for (const response of await Promise.all([submit(), submit()])) {
    assert.ok(response.ok)
    await response.text()
  }
  const deadline = Date.now() + 40000
  let report
  do {
    report = await post('usage-statement', admin, { org })
    if (report.workers.some(row => row.state === 'succeeded')) break
    await delay(150)
  } while (Date.now() < deadline)
  assert.equal(report.workers.length, 1)
  const [row] = report.workers,
    raw = site.jobs().find(job => job.id === id)
  assert.equal(row.state, 'succeeded')
  assert.equal(row.units, raw.meter.units)
  assert.equal(row.rate, raw.meter.version)
  assert.equal(row.department, department)
  assert.equal(row.reserved, 0)
  assert.equal(report.summary.units, 2)
  assert.equal(report.summary.tokens, null)
  await post('group-change', admin, { org, revision: '2', action: 'assign', department: '', user: 'sam' })
  assert.equal((await post('usage-statement', admin, { org })).workers[0].department, department)
  await post('usage-statement', other, { org }, 403)
  assert.equal((await post('usage-statement', other, { org: 'south' })).workers.length, 0)
  console.log(
    'PASS one Docker settlement for two same-ID submissions, SQLite reference, pinned department, 2 settled and 0 reserved units, company isolation',
  )
} finally {
  await site.close()
}
