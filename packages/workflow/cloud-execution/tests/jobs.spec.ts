import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import { SqliteStorageBackend } from '@deepseek-ai/dsh-storage-sqlite'
import { expect, it, onTestFinished, vi } from 'vitest'
import {
  accountsSchema,
  Directory,
  localAuthenticator,
  workplaceDomain,
} from '@deepseek-ai/dsh-workplace-identity/src/access.ts'
import * as worker from '../src/index.ts'
import { ChannelGateway, channelDomain } from '../src/channel/gateway.ts'
import { channelSettings, type IncomingDocument } from '../src/channel/feishu.ts'
import { listen } from '../src/http.ts'
import { NativePush } from '../src/mobile/push.ts'
import type { PushSender } from '../src/mobile/push-providers.ts'
import { Ledger, mutation, syncDomain } from '../src/sync/ledger.ts'
import { Jobs, jobDomain } from '../src/jobs.ts'
import {
  digest,
  type WorkplaceWorkerSettings,
  type WorkplaceLeaseId,
  type WorkplaceDispatch,
  type WorkplaceWorkerObservation,
} from '../src/provider.ts'

type Actor = Parameters<Jobs['status']>[0]
function member(org: string, user: string): Actor {
  return { org: org as Actor['org'], user: user as Actor['user'], role: 'member', status: 'active' }
}
async function fixture(rate?: WorkplaceWorkerSettings['metering']) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-job-ledger-')),
    ctx = new Context()
  const backend = new SqliteStorageBackend({ path: join(dir, 'db'), journalMode: 'wal' })
  const storage = ctx.plugin(Storage)
  await storage
  const off = ctx.storage.backend.register('sqlite', backend)
  const facility = new DomainFacility(ctx, { backend: 'sqlite', routes: {} })
  onTestFinished(async () => {
    await facility.closeAll()
    off()
    await backend.close()
    await storage.dispose()
    await rm(dir, { recursive: true, force: true })
  })
  const provider = {
    identity: vi.fn(async () => 'worker-one'),
    resources: vi.fn(async (): Promise<ReadonlySet<WorkplaceLeaseId>> => new Set()),
    create: vi.fn(async (_job: WorkplaceDispatch) => {}),
    start: vi.fn(async (_lease: string) => {}),
    release: vi.fn(async (_lease: string) => {}),
    observe: vi.fn(async (_lease: string): Promise<WorkplaceWorkerObservation> => ({ state: 'created' })),
  }
  const open = async (metering = rate) => {
    const db = await facility.open(jobDomain)
    return { db, jobs: new Jobs(db, provider, { maxPending: 1, maxDelaySeconds: 10, leaseMs: 10000, ...(metering ? { metering } : {}) }) }
  }
  const { db, jobs } = await open()
  await jobs.bind()
  const id = randomUUID(),
    owner = () => member('north', 'sam'),
    input = { text: 'office', delaySeconds: 0 },
    failures = vi.fn()
  return { id, owner, input, db, jobs, provider, failures, open, dir, ctx, facility, tick: () => jobs.tick(failures) }
}
it('keeps one account-scoped request across duplicate delivery and checks admission at execution', async () => {
  const f = await fixture()
  await Promise.all([f.jobs.submit(f.owner, f.id, f.input), f.jobs.submit(f.owner, f.id, f.input)])
  await expect(f.jobs.submit(f.owner, f.id, { ...f.input, text: 'other' })).rejects.toMatchObject({ status: 409 })
  await expect(f.jobs.submit(f.owner, randomUUID(), f.input)).rejects.toMatchObject({ status: 429 })
  await expect(
    f.jobs.cancel(() => {
      throw new Error('revoked')
    }, f.id),
  ).rejects.toThrow('revoked')
  for (const other of [member('south', 'sam'), member('north', 'lee')])
    expect(() => f.jobs.status(other, f.id)).toThrow('job-not-found')
  await f.jobs.cancel(f.owner, f.id)
  await f.tick()
  expect(f.jobs.status(f.owner(), f.id).state).toBe('cancelled')
  expect(f.provider.create).not.toHaveBeenCalled()
})
const trial = { priceVersion: 'trial-v1', unitsPerJob: 2, organizationLimits: { north: 2 }, acceptNewJobs: true }
it('pins one reservation to admission and preserves a single administrator credit after restart', async () => {
  const f = await fixture(trial)
  const admin = () => ({ ...member('north', 'admin'), role: 'admin' as const })
  await Promise.all([f.jobs.submit(f.owner, f.id, f.input), f.jobs.submit(f.owner, f.id, f.input)])
  expect(f.jobs.entries(f.owner().org)).toMatchObject([{ id:f.id,units:0,reserved:2 }])
  expect(f.jobs.statement(f.owner())).toMatchObject({ remaining: 0, items: [{ id: f.id, units: 2, state: 'reserved' }] })
  await expect(f.jobs.refund(admin, 'sam', f.id)).rejects.toMatchObject({ status: 409 })
  await f.tick()
  await f.tick()
  const dispatch = f.provider.create.mock.calls[0]![0], report = '6 0 1 ' + digest('office')
  f.provider.observe.mockResolvedValue({ state: 'exited', startedAt: 'boot',
    receipt: digest(dispatch.secret + ':' + report) + '\n' + report + '\n' })
  await f.tick()
  f.provider.release.mockRejectedValueOnce(new Error('lost release reply'))
  await f.tick()
  expect(f.jobs.statement(f.owner()).items[0]?.state).toBe('reserved')
  await f.db.close()
  const different = await f.open({ ...trial, unitsPerJob: 3 })
  await expect(different.jobs.bind()).rejects.toThrow('new price version')
  await different.db.close()
  const { jobs } = await f.open({ ...trial, priceVersion: 'v2', unitsPerJob: 1 })
  await jobs.bind()
  await jobs.tick(f.failures)
  const view = jobs.statement(f.owner())
  expect(view).toMatchObject({ remaining: 0,
    items: [{ state: 'settled', version: 'trial-v1', units: 2, reportSha256: digest(report + '\n') }] })
  await expect(jobs.submit(admin, randomUUID(), f.input)).rejects.toMatchObject({ status: 429 })
  await expect(jobs.submit(() => member('south', 'sam'), f.id, f.input)).rejects.toMatchObject({ status: 429 })
  await expect(jobs.refund(f.owner, 'sam', f.id)).rejects.toMatchObject({ status: 403 })
  await expect(jobs.refund(() => ({ ...admin(), org: member('south', 'other').org }), 'sam', f.id)).rejects.toMatchObject({ status: 404 })
  await Promise.all([jobs.refund(admin, 'sam', f.id), jobs.refund(admin, 'sam', f.id)])
  expect(jobs.entries(f.owner().org)).toMatchObject([{ id:f.id,units:0,reserved:0,rate:view.items[0]?.version }])
  expect(jobs.entries('unrelated-company')).toEqual([])
  const refunded = jobs.statement(f.owner())
  expect(refunded).toMatchObject({ remaining: 2, items: [{ state: 'refunded', refund: { by: 'admin' }, unitsInUse: 0 }] })
  expect(refunded.items[0]?.settledAt).toBe(view.items[0]?.settledAt)
  await jobs.submit(f.owner, f.id, f.input)
  expect(jobs.statement(f.owner())).toEqual(refunded)
  await jobs.submit(admin, randomUUID(), f.input)
  expect(jobs.statement(f.owner()).remaining).toBe(1)
  expect(jobs.statement(admin()).items).toHaveLength(1)
})
it('releases failed or cancelled reservations and keeps legacy jobs unpriced when metering starts', async () => {
  const f = await fixture()
  await f.jobs.submit(f.owner, f.id, f.input)
  await f.db.close()
  const { jobs, db } = await f.open(trial)
  await jobs.bind()
  await jobs.cancel(f.owner, f.id)
  await jobs.tick(f.failures)
  expect(jobs.statement(f.owner())).toEqual({ remaining: 2, items: [] })
  const lost = randomUUID()
  await jobs.submit(f.owner, lost, f.input)
  await jobs.tick(f.failures)
  f.provider.observe.mockResolvedValue({ state: 'missing' })
  await jobs.tick(f.failures)
  await jobs.tick(f.failures)
  expect(jobs.statement(f.owner())).toMatchObject({ remaining: 2, items: [{ id: lost, jobState: 'review', state: 'released' }] })
  await db.close()
  const stopped = await f.open({ ...trial, acceptNewJobs: false })
  await stopped.jobs.bind()
  expect((await stopped.jobs.submit(f.owner, lost, f.input)).state).toBe('review')
  await expect(stopped.jobs.submit(f.owner, randomUUID(), f.input)).rejects.toMatchObject({ status: 429 })
  await stopped.db.close()
  const missing = await f.open()
  await expect(missing.jobs.bind()).rejects.toThrow('Restore worker metering settings')
})
it('restores only the signed-in account’s mobile history and binds the reviewed filename to retries', async () => {
  const f = await fixture()
  const details = { title: 'Weekly report', filename: 'weekly.md' }
  await f.jobs.submit(f.owner, f.id, f.input, details)
  const history = f.jobs.mobileHistory(f.owner())
  expect(history).toHaveLength(1)
  expect(history[0]).toMatchObject({ id: f.id, ...details, state: 'queued' })
  for (const actor of [member('north', 'lee'), member('south', 'sam')]) {
    expect(f.jobs.mobileHistory(actor)).toEqual([])
  }
  await expect(f.jobs.submit(f.owner, f.id, f.input, { ...details, filename: 'different.md' }))
    .rejects.toMatchObject({ status: 409 })
  await f.jobs.submit(f.owner, f.id, f.input, details)
  await f.db.close()
  const { jobs } = await f.open()
  await jobs.bind()
  expect(jobs.mobileHistory(f.owner())).toEqual(history)
  await jobs.cancel(f.owner, f.id)
  await jobs.tick(f.failures)
  await jobs.submit(f.owner, randomUUID(), f.input)
  expect(jobs.mobileHistory(f.owner()).map(r => r.id)).toEqual([f.id])
})
it('reconciles uncertain create and start without issuing either mutation a second time', async () => {
  const f = await fixture()
  f.provider.create.mockRejectedValueOnce(new Error('ack lost'))
  f.provider.start.mockRejectedValueOnce(new Error('ack lost'))
  await f.jobs.submit(f.owner, f.id, f.input)
  await f.tick()
  await f.tick()
  await f.tick()
  expect(f.failures).toHaveBeenCalledTimes(2)
  f.provider.release.mockRejectedValueOnce(new Error('engine offline'))
  await f.tick()
  expect(f.jobs.status(f.owner(), f.id).state).toBe('settling')
  await f.db.close()
  const { jobs } = await f.open()
  await jobs.bind()
  await jobs.tick(f.failures)
  expect((await jobs.submit(f.owner, f.id, f.input)).state).toBe('review')
  expect(f.provider.create).toHaveBeenCalledTimes(1)
  expect(f.provider.start).toHaveBeenCalledTimes(1)
  expect(f.provider.release).toHaveBeenCalledTimes(2)
})
it.each([true, false])('checks the receipt before persisting a recoverable settlement (valid=%s)', async (valid) => {
  const f = await fixture()
  await f.jobs.submit(f.owner, f.id, f.input)
  await f.tick()
  await f.tick()
  const job = f.provider.create.mock.calls[0]![0],
    report = '6 0 1 ' + digest('office')
  f.provider.observe.mockResolvedValue({
    state: 'exited',
    startedAt: 'boot-one',
    receipt: digest((valid ? job.secret : 'wrong') + ':' + report) + '\n' + report + '\n',
  })
  await f.tick()
  expect(() => f.jobs.artifact(f.owner(), f.id)).toThrow('result-unavailable')
  await f.db.close()
  const { jobs } = await f.open()
  await jobs.bind()
  await jobs.tick(f.failures)
  expect(jobs.status(f.owner(), f.id).state).toBe(valid ? 'succeeded' : 'review')
  if (valid) expect(jobs.artifact(f.owner(), f.id).text).toBe(report + '\n')
  f.provider.identity.mockResolvedValue('other-engine')
  await expect(jobs.bind()).rejects.toThrow('mismatch')
})
it('fences expired running leases and preserves cleanup when the provider cannot establish absence', async () => {
  const f = await fixture()
  await f.jobs.submit(f.owner, f.id, f.input)
  await f.tick()
  await f.tick()
  f.provider.identity.mockResolvedValueOnce('other-engine')
  await expect(f.tick()).rejects.toThrow('provider changed')
  f.provider.observe.mockRejectedValueOnce(new Error('unreachable'))
  await f.tick()
  expect(f.jobs.status(f.owner(), f.id).state).toBe('running')
  const [key, row] = [...f.db.table('jobs').entries()][0]!
  await f.db.table('jobs').put(key, { ...row, leaseUntil: 0 })
  f.provider.observe.mockResolvedValue({ state: 'running', startedAt: 'boot-one' })
  await f.tick()
  await f.tick()
  expect(f.jobs.status(f.owner(), f.id).state).toBe('review')
  expect(f.provider.release).toHaveBeenCalledTimes(1)
})

it('releases a late provider resource for a retired lease without redispatching or modifying its outcome', async () => {
  const f = await fixture()
  await f.jobs.submit(f.owner, f.id, f.input)
  await f.tick()
  const { lease } = f.provider.create.mock.calls[0]![0]
  f.provider.observe.mockResolvedValue({ state: 'missing' })
  await f.tick()
  await f.tick()
  expect(f.jobs.status(f.owner(), f.id).state).toBe('review')
  f.provider.resources.mockResolvedValueOnce(new Set([lease]))
  await f.tick()
  expect(f.provider.release).toHaveBeenCalledTimes(2)
  expect(f.provider.start).not.toHaveBeenCalled()
})

it('dispatches through a separately mounted execution provider and closes admission when it unloads', async () => {
  const f = await fixture()
  await f.db.close()
  const accounts = accountsSchema.parse([
    { user: 'sam', org: 'north', role: 'admin', keyDigest: digest('1'.repeat(64)) },
  ])
  const directory = new Directory(await f.facility.open(workplaceDomain), localAuthenticator(accounts), 60_000, 2)
  await directory.bootstrap(accounts)
  f.ctx.provide('workplace', { directory, origin: 'http://127.0.0.1' })
  f.ctx.provide('workplaceObjectOrigin', 'http://127.0.0.1')
  f.ctx.provide('storageDomain', f.facility)
  const adapter = f.ctx.plugin((ctx) => {
    ctx.provide('workplaceExecutionProvider', f.provider)
  })
  await adapter
  const settingsFile = join(f.dir, 'adapter.json')
  await writeFile(
    settingsFile,
    JSON.stringify({
      provider: 'adapter',
      port: 0,
      pollMs: 10,
      leaseMs: 10000,
      timeoutMs: 3000,
      maxPending: 4,
      maxBodyBytes: 2048,
      maxDelaySeconds: 0,
    }),
  )
  const mounted = f.ctx.plugin(worker, { settingsFile })
  try {
    await mounted
    const origin = f.ctx.workplaceJobOrigin,
      token = await directory.login('sam', '1'.repeat(64))
    const register = (bearer: string) => fetch(origin + '/mobile/push/device', {
      method: 'PUT', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bearer },
      body: JSON.stringify({ platform: 'ios', token: 'aabb' }),
    })
    expect((await register('expired')).status).toBe(401)
    const disabled = await register(token)
    expect(disabled.status).toBe(503)
    expect(await disabled.json()).toEqual({ error: 'push-platform-unavailable' })
    const response = await fetch(origin + '/jobs/' + f.id, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify(f.input),
    })
    expect(response.status).toBe(200)
    await vi.waitFor(() => {
      expect(f.provider.create).toHaveBeenCalledTimes(1)
    })
    await adapter.dispose()
    await vi.waitFor(() => {
      expect(f.ctx.get('workplaceJobOrigin')).toBeUndefined()
    })
    await expect(fetch(origin + '/jobs/' + f.id)).rejects.toThrow()
  } finally {
    await mounted.dispose()
    await adapter.dispose()
    await directory.stop()
  }
})

async function syncFixture() {
  const f = await fixture()
  const secret = 'a'.repeat(64)
  const seats = accountsSchema.parse([
    { user: 'sam', org: 'north', role: 'member', keyDigest: digest(secret) },
    { user: 'ada', org: 'north', role: 'admin', keyDigest: digest(secret) },
    { user: 'lee', org: 'south', role: 'admin', keyDigest: digest(secret) },
  ])
  const directory = new Directory(await f.facility.open(workplaceDomain), localAuthenticator(seats), 60000, 20)
  await directory.bootstrap(seats)
  const sam = await directory.login('sam', secret),
    admin = await directory.login('ada', secret),
    foreign = await directory.login('lee', secret)
  const open = async () => {
    const db = await f.facility.open(syncDomain)
    return { db, ledger: new Ledger(db, directory, f.jobs, 200, () => {}) }
  }
  const { db, ledger } = await open()
  const first = await ledger.enroll(sam, 'First'),
    second = await ledger.enroll(sam, 'Second'),
    stranger = await ledger.enroll(foreign, 'Other')
  return { ...f, directory, admin, sam, foreign, first, second, stranger, ledger, syncDb: db, openSync: open }
}
it('keeps tombstones and account revisions across offline edits, device revocation and membership restoration', async () => {
  const f = await syncFixture(),
    token = f.first.token
  const create = mutation.parse({
    id: randomUUID(),
    op: randomUUID(),
    base: 0,
    value: { kind: 'expert', title: 'Expert', instructions: 'Edit' },
  })
  const first = await f.ledger.edit(token, create)
  expect(await f.ledger.edit(f.second.token, create)).toEqual(first)
  await expect(f.ledger.edit(f.second.token, { ...create, op: randomUUID() })).rejects.toMatchObject({ status: 409 })
  const { entries, cursor } = f.ledger.pull(f.second.token, 0)
  expect(entries).toEqual([first])
  expect(f.ledger.pull(f.stranger.token, 0).entries).toEqual([])
  expect(() => f.ledger.pull(token, cursor + 1)).toThrow('reset-cursor')
  await expect(f.ledger.revoke(f.stranger.token, f.first.id)).rejects.toMatchObject({ status: 404 })
  expect(mutation.safeParse({ ...create, value: { ...create.value, credentials: 'local-only' } }).success).toBe(false)
  expect(mutation.safeParse({ ...create, value: { ...create.value, permissions: ['shell'] } }).success).toBe(false)
  const deleted = await f.ledger.edit(token, { ...create, base: cursor, op: randomUUID(), value: { kind: 'deleted' } })
  expect(f.ledger.pull(f.second.token, cursor).entries).toEqual([deleted])
  await f.ledger.revoke(token, f.second.id)
  expect(() => f.ledger.pull(f.second.token, 0)).toThrow()
  await f.directory.change(f.admin, 'north', 'sam', 'revoke', '')
  await f.directory.change(f.admin, 'north', 'sam', 'restore', '')
  expect(() => f.ledger.pull(token, 0)).toThrow()
  expect(() => f.ledger.pull('', 0)).toThrow()
})
it('reuses the committed occurrence after a lost submit reply and restart, and reads one actual receipt repeatedly', async () => {
  const f = await syncFixture()
  const at = Date.now() + 60000
  const edit = mutation.parse({
    id: randomUUID(),
    op: randomUUID(),
    base: 0,
    value: { kind: 'plan', title: 'Count', text: 'office', at: new Date(at).toISOString(), everySeconds: 60 },
  })
  await f.ledger.edit(f.first.token, edit)
  expect(await f.ledger.drive(at - 1)).toBe(at)
  const submit = f.jobs.submit.bind(f.jobs)
  vi.spyOn(f.jobs, 'submit').mockImplementationOnce(async (...args) => {
    await submit(...args)
    throw new Error('reply lost')
  })
  const now = at + 120000
  await expect(f.ledger.drive(now)).rejects.toThrow('reply lost')
  const [pending] = f.ledger.pull(f.first.token, 0).runs
  expect(pending).toMatchObject({ state: 'pending', at: now })
  await f.syncDb.close()
  const { ledger } = await f.openSync()
  await ledger.drive(now + 1)
  expect(ledger.pull(f.second.token, 0).runs).toHaveLength(1)
  await f.tick()
  await f.tick()
  const job = f.provider.create.mock.calls[0]![0],
    report = '6 0 1 ' + digest('office')
  f.provider.observe.mockResolvedValue({
    state: 'exited',
    startedAt: 'boot-one',
    receipt: digest(job.secret + ':' + report) + '\n' + report + '\n',
  })
  await f.tick()
  await f.tick()
  expect(await ledger.drive(now + 2)).toBe(now + 60000)
  expect(ledger.pull(f.second.token, 0).runs).toEqual([
    expect.objectContaining({ id: pending!.id, state: 'succeeded', href: '/results/' + pending!.id }),
  ])
  for (const device of [f.first, f.second, f.first])
    expect(ledger.result(device.token, pending!.id)).toBe(report + '\n')
  expect(() => ledger.result(f.stranger.token, pending!.id)).toThrow()
  expect(f.provider.create).toHaveBeenCalledTimes(1)
  expect(f.provider.start).toHaveBeenCalledTimes(1)
  await f.directory.change(f.admin, 'north', 'sam', 'revoke', '')
  await ledger.drive(now + 60000)
  await f.directory.change(f.admin, 'north', 'sam', 'restore', '')
  expect(f.provider.create).toHaveBeenCalledTimes(1)
  expect(() => ledger.result(f.first.token, pending!.id)).toThrow()
})

it('keeps a private message tied to its original job and requires fresh consent after membership restoration', async () => {
  const f = await syncFixture()
  onTestFinished(() => f.directory.stop())
  const route = { openId: 'open', chatId: 'chat', org: 'north', user: 'sam', expert: 'document-statistics', attachments: false }
  const settings = channelSettings.parse({
    routes: [route], appId: 'app', tenant: 'tenant', apiOrigin: 'https://open.feishu.cn', encryptKey: 'key',
    appSecret: 'secret', verificationToken: 'token', freshnessSeconds: 60,
  })
  for (const bad of [
    { routes: [route, route] }, { apiOrigin: 'invalid' }, { apiOrigin: 'https://untrusted.example' },
    { routes: [{ ...route, deviceControl: true }] },
  ])
    expect(channelSettings.safeParse({ ...settings, ...bad }).success).toBe(false)
  const db = await f.facility.open(channelDomain)
  const provider = { attachment: vi.fn(async () => 'document'), reply: vi.fn(async () => 'receipt') }
  const gateway = new ChannelGateway(db, f.directory, f.jobs, settings, provider, 4, 512)
  const sam = () => f.directory.enrolledMember('north','sam').member
  await gateway.bind(sam, true)
  const input: IncomingDocument = { message:'original', sender:'open', chat:'chat', createdAt:Date.now(), input:{ kind:'text',text:'office' } }
  await gateway.receive({ ...input, createdAt:0 })
  await gateway.receive({ ...input, input:{ kind:'file', key:'private-file' } })
  expect(gateway.view(sam()).items).toEqual([])
  await Promise.all([gateway.receive(input), gateway.receive(input)])
  const submit = f.jobs.submit.bind(f.jobs)
  vi.spyOn(f.jobs, 'submit').mockImplementationOnce(async (...args) => { await submit(...args); throw new Error('lost acknowledgement') })
  await expect(gateway.tick()).rejects.toThrow('lost acknowledgement')
  await db.close()
  const reopenedDb = await f.facility.open(channelDomain)
  const reopened = new ChannelGateway(reopenedDb, f.directory, f.jobs, settings, provider, 4, 512)
  await reopened.tick()
  expect(reopened.view(sam()).items.map(row => row.state)).toEqual(['running'])
  expect(f.db.table('jobs').size).toBe(1)
  const second = { ...input, message: 'in-flight' }
  await reopened.receive(second)
  const table = reopenedDb.table('messages')
  const [receiptKey, receipt] = [...table.entries()].find(([, value]) => value.message === second.message)!
  await table.put(receiptKey, { ...receipt, input: null, state: 'sending' })
  await f.directory.change(f.admin, 'north','sam','revoke','')
  await f.directory.change(f.admin, 'north','sam','restore','')
  await reopened.tick()
  expect(reopened.view(sam()).bound).toBe(false)
  expect(reopened.view(sam()).items.map(r => r.state).sort()).toEqual(['denied', 'review'])
  await reopened.receive({ ...input, message:'after-restore' })
  expect(reopened.view(sam()).items).toHaveLength(2)
  expect(provider.reply).not.toHaveBeenCalled()
  expect(provider.attachment).not.toHaveBeenCalled()
})

it('binds notifications to active logins and aborts an in-flight handoff on membership revocation', async () => {
  const f = await syncFixture()
  onTestFinished(() => f.directory.stop())
  const entered = Promise.withResolvers<undefined>(), released = Promise.withResolvers<undefined>()
  const send = vi.fn<PushSender['send']>(async (_token, _id, signal, authorize) => {
    authorize()
    entered.resolve(undefined)
    await released.promise
    expect(signal.aborted).toBe(true)
    expect(authorize).toThrow()
    return { state: 'unknown' }
  })
  const sender = { send, close: vi.fn() }
  const report = vi.fn(), push = new NativePush(f.directory, f.jobs, { ios: sender }, 60000, report)
  onTestFinished(() => { push.close() })
  const device = { platform: 'ios', token: 'aabb' } as const
  f.ctx.provide('workplace', { directory: f.directory, origin: 'http://127.0.0.1' })
  const api = await listen(f.ctx, f.jobs, {
    provider: 'adapter', port: 0, pollMs: 200, leaseMs: 10000, timeoutMs: 3000,
    maxPending: 3, maxBodyBytes: 2048, maxDelaySeconds: 0,
  }, undefined, push)
  onTestFinished(() => api.close())
  const register = (session: string, method = 'PUT', body: object = device) => fetch(api.origin + '/mobile/push/device', {
    method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + session },
    body: JSON.stringify(body),
  })
  expect((await register(f.sam)).status).toBe(200)
  expect((await register(f.sam)).status).toBe(200)
  expect((await register(f.sam, 'PUT', { ...device, owner: 'other' })).status).toBe(400)
  expect((await register(f.foreign)).status).toBe(409)
  expect((await register(f.foreign, 'DELETE')).status).toBe(200)
  expect(() => { push.register(f.sam, { platform: 'android', token: 'example' }) }).toThrow('push-platform-unavailable')
  const owner = f.directory.self(f.sam)
  await f.jobs.submit(() => owner, f.id, f.input, { filename: 'one.txt', title: 'One' })
  const row = f.jobs.mobileHistory(owner)[0]!
  vi.spyOn(f.jobs, 'mobileHistory').mockImplementation(actor => actor.org === owner.org ? [{ ...row, state: 'succeeded' }] : [])
  const tick = push.tick()
  try {
    await entered.promise
    await f.directory.change(f.admin, 'north', 'sam', 'revoke', '')
  } finally {
    released.resolve(undefined)
    await tick
  }
  expect((await register(f.sam)).status).toBe(401)
  await f.directory.change(f.admin, 'north', 'sam', 'restore', '')
  await push.tick()
  expect(send).toHaveBeenCalledTimes(1)
  expect(report).not.toHaveBeenCalled()
  push.register(f.foreign, device)
  await push.tick()
  expect(send).toHaveBeenCalledTimes(1)
})

it('retries an explicit rejection only after the provider delay and suppresses duplicate or uncertain handoffs', async () => {
  const f = await syncFixture()
  onTestFinished(() => f.directory.stop())
  const send = vi.fn<PushSender['send']>()
    .mockResolvedValueOnce({ state: 'retry', afterMs: 20000 })
    .mockResolvedValueOnce({ state: 'accepted' })
    .mockResolvedValueOnce({ state: 'unknown' })
    .mockResolvedValueOnce({ state: 'invalid-device' })
  const report = vi.fn()
  const push = new NativePush(f.directory, f.jobs, { android: { send, close: vi.fn() } }, 1000, report)
  onTestFinished(() => { push.close() })
  const device = { platform: 'android', token: 'rotated' } as const
  push.register(f.sam, { platform: 'android', token: 'old' })
  push.register(f.sam, device)
  const actor = f.directory.self(f.sam)
  await f.jobs.submit(() => actor, f.id, f.input, { filename: 'sample.md', title: 'Sample' })
  const row = { ...f.jobs.mobileHistory(actor)[0]!, state: 'succeeded' as const }
  let rows = [row]
  vi.spyOn(f.jobs, 'mobileHistory').mockImplementation(() => rows)
  const start = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
  onTestFinished(() => { clock.mockRestore() })
  await push.tick()
  clock.mockReturnValue(start + 2000)
  await push.tick()
  expect(send).toHaveBeenCalledTimes(1)
  clock.mockReturnValue(start + 20001)
  await push.tick()
  await push.tick()
  expect(send).toHaveBeenCalledTimes(2)
  expect(send.mock.calls.map(args => args.slice(0, 2))).toEqual([[device.token, f.id], [device.token, f.id]])
  rows = [row, { ...row, id: randomUUID() }]
  await push.tick()
  await push.tick()
  expect(send).toHaveBeenCalledTimes(3)
  expect(report).toHaveBeenCalledWith('android', 'unknown')
  rows.push({ ...row, id: randomUUID() })
  await push.tick()
  rows.push({ ...row, id: randomUUID() })
  await push.tick()
  expect(send).toHaveBeenCalledTimes(4)
  push.register(f.sam, device)
  await push.tick()
  expect(send).toHaveBeenCalledTimes(4)
  push.unregister(f.sam, device)
  rows.push({ ...row, id: randomUUID() })
  await push.tick()
  expect(send).toHaveBeenCalledTimes(4)
  push.register(f.sam, device)
  f.directory.logout(f.sam)
  rows.push({ ...row, id: randomUUID() })
  await push.tick()
  expect(send).toHaveBeenCalledTimes(4)
})

it('issues a mini app session only after the provider OpenID matches the authenticated workplace member', async () => {
  const f = await syncFixture()
  onTestFinished(() => f.directory.stop())
  f.ctx.provide('workplace', { directory: f.directory, origin: 'http://127.0.0.1' })
  const secretFile = join(f.dir, 'wechat-secret')
  await writeFile(secretFile, 'a'.repeat(32))
  const api = await listen(f.ctx, f.jobs, {
    provider: 'adapter', port: 0, pollMs: 100, leaseMs: 10000, timeoutMs: 3000,
    maxPending: 4, maxBodyBytes: 2048, maxDelaySeconds: 0,
    wechat: { appId: 'wx0123456789abcdef', secretFile, bindings: [{ openid: 'bound', org: 'north', user: 'sam' }] },
  })
  onTestFinished(() => api.close())
  const local = fetch
  const upstream = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ openid: 'bound' }))
  onTestFinished(() => { upstream.mockRestore() })
  const rejectedSession = vi.spyOn(f.directory, 'logout')
  const signIn = (user: string) => local(api.origin + '/mobile/wechat/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ user, key: 'a'.repeat(64), code: 'fixture-code' }),
  })
  expect((await signIn('lee')).status).toBe(403)
  expect(rejectedSession).toHaveBeenCalledTimes(1)
  expect(() => f.directory.self(rejectedSession.mock.calls[0]![0])).toThrow()
  upstream.mockResolvedValue(Response.json({ openid: 'bound' }))
  const ok = await signIn('sam')
  expect(ok.status).toBe(200)
  const { token } = z.object({ token: z.string() }).parse(await ok.json())
  expect(f.directory.self(token).user).toBe('sam')
  expect((await local(api.origin + '/mobile/logout', { method: 'POST', headers: { authorization: 'Bearer ' + token } })).status).toBe(200)
  expect(() => f.directory.self(token)).toThrow()
})

it('cancels a queued job when its owner is revoked and restored before dispatch', async () => {
  const f = await fixture(), secret = 'b'.repeat(64)
  const seats = accountsSchema.parse([
    { user: 'sam', org: 'north', role: 'member', keyDigest: digest(secret) },
    { user: 'ada', org: 'north', role: 'admin', keyDigest: digest(secret) },
  ])
  const directory = new Directory(await f.facility.open(workplaceDomain), localAuthenticator(seats), 60000, 4, true)
  onTestFinished(() => directory.stop())
  await directory.bootstrap(seats)
  const admin = await directory.login('ada', secret), sam = await directory.login('sam', secret)
  const jobs = new Jobs(f.db, f.provider, { maxPending: 2, maxDelaySeconds: 10, leaseMs: 10000 }, directory)
  await jobs.submit(() => directory.self(sam), f.id, f.input)
  await directory.change(admin, 'north', 'sam', 'revoke', '')
  await directory.change(admin, 'north', 'sam', 'restore', '')
  await jobs.tick(f.failures)
  await jobs.tick(f.failures)
  expect(jobs.status(directory.self(await directory.login('sam', secret)), f.id).state).toBe('cancelled')
  expect(f.provider.create).not.toHaveBeenCalled()
  expect(f.provider.start).not.toHaveBeenCalled()
})
