import { expect, it } from 'vitest'
import { runOfficeProfile } from './harness.ts'

it('office experts isolate capabilities and preserve a deleted version across process restart', async () => {
  const result = await runOfficeProfile({ composition: 'bundle', scenario: 'experts' })
  expect(result.receipt).toMatchObject({
    independentInstructions: true, independentTools: true, independentSkills: true, connectorCallsScoped: true,
    runtimeDependencyLossStopsBeforeModel: true, unloadReloadRetainsVersions: true, editDuringActiveTurn: true, versionsPinned: true,
    staleEditRejected: true, oldVersionNewStartRejected: true, disabledNewStartRejected: true,
    missingDependencies: [{ kind: 'skill', name: 'absent-skill' }, { kind: 'connector', name: 'absent-connector' }],
    deletedExpertTaskContinues: true, userFileRetained: true, coldResume: true, resumedOldVersion: true, oldHistoryRetained: true,
  })
  expect(result.workspace.map(row => row.path)).not.toContain('denied.txt')
}, 180_000)
