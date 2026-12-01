/** Recovery keeps an interrupted send distinct from an acknowledged withdrawal awaiting local cleanup. */
import { randomUUID } from 'node:crypto'
import { expect, it, onTestFinished, vi } from 'vitest'
import { accountsSchema, Directory, workplaceDomain } from '../src/access.ts'
import { Departures } from '../src/departures.ts'
import type { Departure } from '../src/enterprise-state.ts'

it('retains interrupted attempts and retries a failed cleanup without sending a second withdrawal', async () => {
  let state = structuredClone(workplaceDomain.global.initial)
  const directory = new Directory(
    {
      global: {
        get: () => state,
        set: async (next) => {
          state = structuredClone(next)
        },
      },
    },
    { authenticate: async () => undefined },
    60000,
    3,
    true,
  )
  onTestFinished(() => directory.stop())
  await directory.bootstrap(
    accountsSchema.parse([
      { org: 'hq', user: 'boss', role: 'admin' },
      { org: 'hq', user: 'employee', role: 'member' },
    ]),
  )
  const token = directory.openSession('boss'),
    org = 'hq',
    at = new Date().toISOString()
  await directory.change(token, org, 'employee', 'revoke', '')
  const clear = vi
    .fn<() => Promise<boolean>>()
    .mockRejectedValueOnce(new Error('store unavailable'))
    .mockResolvedValueOnce(true)
  const revoke = vi.fn(async () => {})
  const service = new Departures(
    directory,
    { mapping: undefined, resources: () => ({ library: undefined, jobs: undefined }), releaseOwners: () => [] },
    () => ({ pin: async () => undefined, clear, revoke }),
    (message) => {
      throw Error(message)
    },
  )
  const interrupted = randomUUID(),
    confirmed = randomUUID(),
    attempt = randomUUID()
  const record: Departure = {
    id: randomUUID(),
    review: 'review',
    org,
    user: 'employee',
    generation: 0,
    by: 'boss',
    responsible: 'boss',
    at,
    assets: [],
    jobs: [
      {
        id: interrupted,
        connector: 'documents',
        account: 'one',
        status: 'sending',
        attempts: [{ id: randomUUID(), started: at, by: 'boss', status: 'sending' }],
      },
      {
        id: confirmed,
        connector: 'mail',
        account: 'two',
        fingerprint: 'a'.repeat(64),
        status: 'confirmed',
        cleanup: 'pending',
        attempts: [{ id: attempt, started: at, ended: at, by: 'boss', status: 'confirmed', references: ['mail-123'] }],
      },
    ],
  }
  await directory.saveEnterprise({ ...directory.enterprise(), departures: [record] })
  await service.recover()
  service.dispatch()
  const jobs = () => service.receipts(token, org)[0]!.jobs
  await vi.waitFor(() => expect(jobs()[1]?.cleanup).toBe('failed'))
  expect(jobs()[0]).toMatchObject({ status: 'unknown', attempts: [{ status: 'unknown', reason: 'interrupted' }] })
  await service.retry(token, org, record.id, confirmed, attempt)
  await service.stop()
  expect(jobs()[1]).toMatchObject({
    status: 'confirmed',
    cleanup: 'removed',
    attempts: [{ id: attempt, references: ['mail-123'] }],
  })
  expect(clear).toHaveBeenCalledTimes(2)
  expect(revoke).not.toHaveBeenCalled()
})
