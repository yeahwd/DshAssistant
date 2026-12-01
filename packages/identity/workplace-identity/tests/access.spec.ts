import { createHash, randomBytes } from 'node:crypto'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { accountsSchema, Directory, localAuthenticator, workplaceDomain } from '../src/access.ts'

async function fixture(ttl = 60_000, governed = false) {
  const keys = ['rita', 'sam', 'lee'].map(() => randomBytes(32).toString('hex'))
  const accounts = accountsSchema.parse(['rita', 'sam', 'lee'].map((user, i) => ({
    user, org: i === 2 ? 'south' : 'north', role: i === 1 ? 'member' : 'admin',
    keyDigest: createHash('sha256').update(keys[i]!).digest('hex'),
  })))
  let state = structuredClone(workplaceDomain.global.initial)
  const db = { global: { get: () => state, set: async (next: typeof state) => { state = structuredClone(next) } } }
  const reopen = async () => {
    const d = new Directory(db, localAuthenticator(accounts), ttl, 10, governed)
    onTestFinished(() => d.stop())
    await d.bootstrap(accounts)
    return d
  }
  const d = await reopen()
  return { d, db, reopen, keys, accounts, admin: await d.login('rita', keys[0]!), member: await d.login('sam', keys[1]!), foreign: await d.login('lee', keys[2]!) }
}

it('checks the current actor inside queued changes, invalidates streams and refuses old agent bindings', async () => {
  const f = await fixture()
  const task = 'one-task' as SessionId
  await f.d.bindAgent(task, f.member)
  const deferred = f.d.exportReader(f.member, 'north')
  const stream = f.d.lifetime(f.member, 'north')
  expect(f.d.readForAgent(task).map(row => row.user)).toEqual(['rita', 'sam'])
  const revoke = f.d.change(f.admin, 'north', 'sam', 'revoke', '')
  const queued = expect(f.d.change(f.member, 'north', 'sam', 'close', 'sam')).rejects.toMatchObject({ status: 401 })
  await revoke
  await queued
  expect(stream.aborted).toBe(true)
  expect(deferred).toThrow()
  expect(() => f.d.readForAgent(task)).toThrow()
  expect(() => f.d.roster(f.foreign, 'north')).toThrow()
  await expect(f.d.change(f.foreign, 'north', 'sam', 'restore', '')).rejects.toMatchObject({ status:403 })
  expect(f.d.audit(f.admin, 'north')).toMatchObject([{ actor: 'rita', subject: 'sam', action: 'revoke', org: 'north' }])
  await f.d.change(f.admin, 'north', 'sam', 'restore', '')
  expect(() => f.d.self(f.member)).toThrow()
  await f.d.stop()
  const fresh = await f.reopen()
  await expect(fresh.bindAgent(task, await fresh.login('lee', f.keys[2]!))).rejects.toMatchObject({ status:403 })
})

it('requires personal confirmation and keeps closure and audit after restart', async () => {
  const f = await fixture()
  await expect(f.d.change(f.member, 'north', 'sam', 'close', '')).rejects.toMatchObject({ status: 400 })
  await expect(f.d.change(f.admin, 'north', 'sam', 'close', 'sam')).rejects.toMatchObject({ status:403 })
  await expect(f.d.change(f.admin, 'north', 'rita', 'close', 'rita')).rejects.toMatchObject({ status:409 })
  await f.d.change(f.member, 'north', 'sam', 'close', 'sam')
  await f.d.stop()
  const fresh = await f.reopen()
  await expect(fresh.login('sam', f.keys[1]!)).rejects.toMatchObject({ status: 401 })
  const admin = await fresh.login('rita', f.keys[0]!)
  expect(fresh.audit(admin, 'north')).toMatchObject([{ action:'close', subject:'sam' }])
  await expect(fresh.change(admin,'north','sam','restore','')).rejects.toMatchObject({ status:409 })
})

it('ends active streams and tool access at session expiry', async () => {
  vi.useFakeTimers()
  try {
    const f = await fixture(100)
    const signal = f.d.lifetime(f.member, 'north')
    await f.d.bindAgent('task' as SessionId, f.member)
    await vi.advanceTimersByTimeAsync(100)
    expect(signal.aborted).toBe(true)
    expect(() => f.d.readForAgent('task' as SessionId)).toThrow()
    await expect(f.d.login('sam', f.keys[0]!)).rejects.toMatchObject({ status:401 })
  } finally { vi.useRealTimers() }
})

it('keeps membership and audit unchanged if the durable write fails', async () => {
  const f = await fixture()
  vi.spyOn(f.db.global, 'set').mockRejectedValueOnce(new Error('storage offline'))
  await expect(f.d.change(f.admin, 'north', 'sam', 'revoke', '')).rejects.toThrow('storage offline')
  expect(f.d.self(f.member).status).toBe('active')
  expect(f.d.audit(f.admin, 'north')).toEqual([])
})

it('applies one revision to existing sessions and saves only the policy decision in its audit', async () => {
  const f = await fixture(60_000, true), session = 'policy-task' as SessionId
  await f.d.bindAgent(session, f.member)
  const rule = { models: ['one model'], connectors: [], retentionDays: 7, maxActiveJobs: 1 }
  await expect(f.d.setPolicy(f.member, 'north', 0, rule)).rejects.toMatchObject({ status: 403 })
  await f.d.setPolicy(f.admin, 'north', 0, rule)
  await expect(f.d.setPolicy(f.admin, 'north', 0, rule)).rejects.toMatchObject({ status: 409 })
  expect(f.d.permits(session, 'models', 'one model')).toBe(true)
  expect(f.d.permits(session, 'models', 'two model')).toBe(false)
  expect(f.d.permits(session, 'connectors', 'mail')).toBe(false)
  expect(f.d.permits(undefined, 'models', 'one model')).toBe(false)
  expect(() => f.d.administration(f.member, 'north')).toThrow()
  expect(() => f.d.administration(f.foreign, 'north')).toThrow()
  await f.d.change(f.admin, 'north', 'sam', 'revoke', '')
  expect(f.d.permits(session, 'models', 'one model')).toBe(false)
  await f.d.stop()
  const fresh = await f.reopen(), token = await fresh.login('rita', f.keys[0]!)
  const { history, policy } = fresh.administration(token, 'north')
  expect(policy).toMatchObject({ ...rule, revision: 1 })
  expect(history.map(row => [row.actor, row.result])).toEqual([['sam', 'denied'], ['rita', 'applied'], ['rita', 'conflict']])
  for (const entry of history) expect(Object.keys(entry).sort()).toEqual(['actor', 'org', 'result', 'revision', 'time'])
})
