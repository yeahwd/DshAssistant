import { expect, it } from 'vitest'
import { runOfficeProfile } from './harness.ts'

it('office skills preserve import, update, disable and removal across a fresh process and bundle reload', async () => {
  const result = await runOfficeProfile({ composition: 'bundle', scenario: 'skills' })
  expect(result.receipt).toMatchObject({ imported: true, updateFailureRetainsVersion: true, expertAdmissionRejectsMissing: true,
    globalPolicyRetained: true, modelCreatedReviewImport: true, vaultLinksValid: true,
    outsideVaultRejected: true, removedVaultSkillStopsInvocation: true,
    sourceRetained: true, unloadReload: true, coldRestart: true, persistedEnablement: true, removedHidden: true, historyRetained: true })
}, 180_000)
