import { expect, it } from 'vitest'
import { runOfficeProfile } from './harness.ts'

it('office memories survive cold restart, isolate projects, correct facts and retain deleted-request evidence', async () => {
  const result = await runOfficeProfile({ composition: 'bundle', scenario: 'memory' })
  expect(result.receipt).toMatchObject({
    priority: true, isolation: true, correction: true, deletion: true, scopeDisable: true,
    credentialRejected: true, unloadReload: true, coldResume: true, historyRetained: true,
  })
  expect(result.workspace).toEqual([{ path: 'keep.txt', kind: 'text', content: 'Keep this user file.\n' }])
}, 180_000)

it('office extraction stays opt-in and candidates survive restart before owner confirmation', async () => {
  const result = await runOfficeProfile({ composition: 'bundle', scenario: 'memory-extraction' })
  expect(result.receipt).toMatchObject({
    candidate: true, defaultOff: true, pendingExcluded: true, coldResume: true, confirmed: true, disabled: true,
  })
}, 180_000)
