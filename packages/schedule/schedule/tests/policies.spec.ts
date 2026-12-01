/** Deployment policies preserve task identity across offline periods, failures and overlapping runs. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { ScheduleRequirementProviderId } from '../src/types.ts'
import { agentFor, harness, type HarnessAgent } from './harness.ts'

const active: Awaited<ReturnType<typeof harness>>[] = []
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime('2026-11-16T00:00:00Z') })
afterEach(async () => {
  await Promise.all(active.splice(0).map(test => test.ctx.fiber.dispose()))
  vi.useRealTimers()
})
async function setup(options: Parameters<typeof harness>[0] = {}) {
  const test = await harness(options)
  active.push(test)
  return test
}

it.each(['latest', 'skip'] as const)('applies %s after restart without replaying every missed interval', async (policy) => {
  const first = await setup()
  const task = await first.service.create({ title: 'Offline', prompt: 'Check files', timing: { kind: 'every', every_seconds: 60 },
    target: { kind: 'session', sessionId: SessionId('target') } })
  await first.ctx.fiber.dispose()
  vi.setSystemTime('2026-11-16T00:05:30Z')
  let agent: HarnessAgent | undefined
  const second = await setup({ pool: first.pool, config: { missedExecutionPolicy: policy },
    beforeService: async (ctx) => {
      agent = agentFor(ctx, 'target')
      ctx.on('schedule/resolve-agent', async () => agent!)
    } })
  await vi.advanceTimersByTimeAsync(0)
  expect(agent?.followup).toHaveBeenCalledTimes(policy === 'latest' ? 1 : 0)
  expect(await second.service.view({ id: task.id })).toMatchObject({ scheduledAt: '2026-11-16T00:06:00.000Z', status: 'active' })
  await vi.advanceTimersByTimeAsync(30_000)
  expect(agent?.followup).toHaveBeenCalledTimes(policy === 'latest' ? 2 : 1)
})

it('pauses unconfirmed delivery durably and never retries on unrelated changes or restart', async () => {
  const first = await setup({ config: { deliveryFailurePolicy: 'pause' } })
  const agent = agentFor(first.ctx, 'target')
  first.resolve.mockResolvedValue({ agent })
  first.flush.mockRejectedValue(new Error('flush unavailable'))
  const task = await first.service.create({ title: 'Once', prompt: 'Check files', timing: { kind: 'after', after_seconds: 1 },
    target: { kind: 'session', sessionId: agent.id } })
  await vi.advanceTimersByTimeAsync(1000)
  expect(agent.followup).toHaveBeenCalledOnce()
  expect(await first.service.view({ id: task.id })).toMatchObject({ status: 'paused', deliveryFailure: { at: '2026-11-16T00:00:01.000Z' } })
  await first.service.edit({ id: task.id, action: 'update', patch: { title: 'Review outcome first' } })
  await vi.advanceTimersByTimeAsync(60_000)
  expect(agent.followup).toHaveBeenCalledOnce()
  await first.ctx.fiber.dispose()
  const second = await setup({ pool: first.pool, config: { deliveryFailurePolicy: 'pause' } })
  expect(await second.service.view({ id: task.id })).toMatchObject({ status: 'paused', deliveryFailure: { at: '2026-11-16T00:00:01.000Z' } })
  expect(second.resolve).not.toHaveBeenCalled()
})

it('forbids overlapping fresh-session runs and deletion leaves accepted work alive', async () => {
  const test = await setup({ config: { overlapPolicy: 'forbid' } })
  const idle = Promise.withResolvers<undefined>()
  const agents = new Map<SessionId, HarnessAgent>()
  test.resolve.mockImplementation(async (id) => {
    const agent = agents.get(id)
    return agent ? { agent } : { error: new RemoteError('session/not-found', 'missing', { sessionId: id }) }
  })
  test.createSession.mockImplementation(async (request) => {
    const id = request.sessionId!
    const agent = agentFor(test.ctx, id)
    Object.assign(agent, { whenIdle: () => idle.promise })
    agents.set(id, agent)
    return { sessionId: id }
  })
  const task = await test.service.create({ title: 'Fresh', prompt: 'Check files', timing: { kind: 'every', every_seconds: 60 }, target: { kind: 'new' } })
  try {
    await test.service.run({ id: task.id })
    await vi.advanceTimersByTimeAsync(61_000)
    expect(test.createSession).toHaveBeenCalledOnce()
    expect(await test.service.run({ id: task.id })).toEqual({ id: task.id, code: 'schedule_execution_pending' })
    expect(await test.service.view({ id: task.id })).toMatchObject({ executionActive: true })
    await test.service.edit({ id: task.id, action: 'delete' })
    expect(agents.size).toBe(1)
    idle.resolve(undefined)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(test.createSession).toHaveBeenCalledOnce()
    expect(await test.service.view({ id: task.id })).toEqual({ id: task.id, code: 'schedule_not_found' })
  } finally { idle.resolve(undefined) }
})

it('checks required resources before enqueue and pauses after authorization is lost', async () => {
  const test = await setup({ config: { deliveryFailurePolicy: 'pause' } })
  const requirement = { provider: 'fixture' as ScheduleRequirementProviderId, reference: 'account-a' }
  const request = { title: 'Bound account', prompt: 'Read the calendar', timing: { kind: 'after', after_seconds: 1 } as const,
    target: { kind: 'session', sessionId: SessionId('target') } as const, requirements: [requirement] }
  await expect(test.service.create(request)).rejects.toThrow('required resource provider')
  let authorized = true
  const unregister = test.ctx.on('schedule/requirement', async (value, next) => {
    if (value.provider !== requirement.provider) return next()
    if (!authorized) throw new Error('Authorization required')
    return `Use account ${value.reference}`
  })
  const task = await test.service.create(request)
  authorized = false
  await vi.advanceTimersByTimeAsync(1000)
  expect(test.resolve).not.toHaveBeenCalled()
  expect(await test.service.view({ id: task.id })).toMatchObject({ status: 'paused', requirements: [requirement], deliveryFailure: { at: '2026-11-16T00:00:01.000Z' } })
  await expect(test.service.edit({ id: task.id, action: 'update', patch: { active: true, timing: { kind: 'after', after_seconds: 10 } } }))
    .rejects.toThrow('Authorization required')
  authorized = true
  const agent = agentFor(test.ctx, 'target')
  test.resolve.mockResolvedValue({ agent })
  await test.service.run({ id: task.id })
  expect(JSON.stringify(agent.followup.mock.calls)).toContain('Use account account-a')
  expect(await test.service.view({ id: task.id })).not.toHaveProperty('deliveryFailure')
  unregister()
  await expect(test.service.create(request)).rejects.toThrow('required resource provider')
})

it('removes contributed expert choices when their provider unloads', async () => {
  const test = await setup()
  expect(await test.service.presets()).toEqual([])
  const choices = [{ id: 'reviewer-version-1', name: 'Reviewer v1' }]
  const remove = test.ctx.on('schedule/presets', async next => [...await next(), ...choices])
  expect(await test.service.presets()).toEqual(choices)
  remove()
  expect(await test.service.presets()).toEqual([])
})
