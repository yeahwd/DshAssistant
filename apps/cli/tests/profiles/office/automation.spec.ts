/** Local automation survives Loader restart and bundle disable without losing user results. */
import { expect, it } from 'vitest'
import { runOfficeProfile } from './harness.ts'

it('office automation retains paused tasks and delivery history across fresh processes and bundle reload', async () => {
  const result = await runOfficeProfile({ composition: 'bundle', scenario: 'automation' })
  expect(result.receipt).toMatchObject({ fileCreated: true, originalPreserved: true, manualPausedRun: true,
    unloadReload: true, coldRestart: true, pausedRetained: true, historyRetained: true, deletionKeepsFilesAndSession: true })
}, 180_000)
