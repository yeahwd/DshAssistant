/** Concurrent Office tasks, retained Git edits and durable project recovery through separate CLI launches. */
import { writeFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { runOfficeProfile } from './harness.ts'

it('isolates concurrent task files and restores project history in a second process', async () => {
  const result = await runOfficeProfile({ composition: 'bundle', scenario: 'tasks' })
  expect(result.receipt).toMatchObject({
    concurrentTasks: true, separateMessagesAndFiles: true, independentFilePolicies: true,
    crossProjectWritesDenied: true, appendInstruction: true,
    stopAndContinue: true, failedAndRecovered: true, restart: true, continued: true,
    restoredPinArchiveAndTitles: true, removedProjectPreservesFilesAndHistory: true, restoredFailedAndStoppedOutcomes: true,
    concurrentWorktrees: true, conflictReported: true, mergeConflictReported: true, originalGitChangesPreserved: true,
  })
  const files = result.workspace.filter(entry => ['alpha/result.txt', 'beta/result.txt', 'keep.txt', 'repository/tracked.txt', 'repository/untracked.txt', 'repository/.agents/worktrees/office-gamma/result.txt', 'repository/.agents/worktrees/office-delta/result.txt'].includes(entry.path))
  expect(files).toEqual(expect.arrayContaining([
    { kind: 'text', path: 'alpha/result.txt', content: 'alpha-only\n' },
    { kind: 'text', path: 'beta/result.txt', content: 'beta-only\n' },
    { kind: 'text', path: 'keep.txt', content: 'Keep this user file.\n' },
  ]))
  if (process.env.DSH_OFFICE_TASK_EVIDENCE) await writeFile(process.env.DSH_OFFICE_TASK_EVIDENCE, JSON.stringify({ receipt: result.receipt, files }, null, 2) + '\n')
  expect(result.log).toContain('alpha-private-request')
  expect(result.log).toContain('alpha-after-restart')
  expect(result.log).not.toContain('beta-private-request')
}, 180_000)
