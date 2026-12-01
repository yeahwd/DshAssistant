/** Latest-turn outcomes survive checkpoints and never infer success from an idle Agent. */
import { Context } from '@deepseek-ai/cordis'
import SessionStore, { SessionId, SessionSeq, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { SessionEvent, TurnEndReason } from '@deepseek-ai/dsh-session/types'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { expect, it, onTestFinished, vi } from 'vitest'
import { sessionOutcomeDefinition as definition } from '../src/outcome.ts'
import type { SessionOutcome } from '../src/types.ts'

const { apply: reduce } = definition
const start: SessionEvent<'turn/start'> = { type: 'turn/start', seq: SessionSeq(0), time: 0, data: { turn: 1 } }
const endings: { reason: TurnEndReason; outcome: SessionOutcome }[] = [
  { reason: { kind: 'completed' }, outcome: 'completed' },
  { reason: { kind: 'aborted', reason: { kind: 'user' } }, outcome: 'stopped' },
  { reason: { kind: 'error', error: { code: 'AUTH', message: 'Denied' } }, outcome: 'failed' },
  { reason: { kind: 'blocked' }, outcome: 'blocked' },
  { reason: { kind: 'max-tokens' }, outcome: 'limited' },
  { reason: { kind: 'interrupted' }, outcome: 'incomplete' },
  { reason: { kind: 'forked' }, outcome: 'incomplete' },
]

it.each(endings)('projects $reason.kind independently of live status', ({ reason, outcome }) => {
  expect(definition.init()).toBeNull()
  const running = reduce(null, start)
  expect(running).toBe('incomplete')
  const end: SessionEvent<'turn/end'> = { type: 'turn/end', seq: SessionSeq(1), time: 1, data: { turn: 1, reason } }
  const result = reduce(running, end)
  expect(definition.wire.view(result)).toBe(outcome)
  expect(reduce(result, { type: 'step/end', seq: SessionSeq(2), time: 2, data: { turn: 1, step: 1 } })).toBe(result)
  expect(reduce(result, { ...start, seq: SessionSeq(3), data: { turn: 2 } })).toBe('incomplete')
  expect(definition.stateSchema.parse(result)).toBe(outcome)
})

it('restores valid, missing and incompatible checkpoints and releases its notifications', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  const handle = await ctx.sessionProjections.register(definition)
  const session = ctx.sessions.create(SessionId('outcome-recovery'))
  const changed = vi.fn<Parameters<typeof ctx.sessionProjections.onChanged>[0]>()
  ctx.sessionProjections.onChanged(changed)
  expect(ctx.sessionProjections.snapshot(session).values.sessionOutcome).toBeNull()
  const first = session.append('turn/start', { turn: 1 })
  const checkpoint = ctx.sessionProjections.checkpoint(session)
  const end = session.append('turn/end', { turn: 1, reason: { kind: 'error', error: { code: 'AUTH', message: 'Denied' } } })
  const restore = (rows: typeof checkpoint, events: readonly SessionEvent[], base: number) =>
    ctx.sessionProjections.restore(rows, events, SessionLogOffset(base), session.header, session.inheritedEventCount)
  expect(restore(checkpoint, [end], 1).snapshot.values.sessionOutcome).toBe('failed')
  expect(restore({}, [first, end], 0).snapshot.values.sessionOutcome).toBe('failed')
  const stale = { sessionOutcome: { ver: 0, seq: first.seq, val: 'completed' } }
  expect(restore(stale, [first, end], 0).snapshot.values.sessionOutcome).toBe('failed')
  expect(() => restore(stale, [end], 1)).toThrow('re-read from seq 0')
  expect(changed.mock.calls.map(([, key, value]) => [key, value])).toEqual([
    ['sessionOutcome', 'incomplete'], ['sessionOutcome', 'failed'],
  ])
  expect(() => definition.stateSchema.parse('idle')).toThrow()
  await handle.dispose()
  expect(ctx.sessionProjections.snapshot(session).values).not.toHaveProperty('sessionOutcome')
  session.append('turn/start', { turn: 2 })
  expect(changed).toHaveBeenCalledTimes(2)
})
