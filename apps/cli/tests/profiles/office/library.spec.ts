import { expect, it } from 'vitest'
import { runOfficeProfile } from './harness.ts'

it('office library citations revalidate sources and registrations survive unload and cold restart', async () => {
  const result = await runOfficeProfile({ composition: 'bundle', scenario: 'library' })
  expect(result.receipt).toMatchObject({ import: true, citations: true, executionDeniedAfterDetach: true,
    changedRejected: true, deletedExcluded: true,
    corruptReported: true, category: true, sourceVerified: true, userFileRetained: true, unloadReload: true, coldResume: true })
  expect(result.workspace).toEqual([
    { path: 'delivery.md', kind: 'text', content: '# Delivery\nCopper delivery is Monday.\n' },
    { path: 'keep.txt', kind: 'text', content: 'Keep this user file.\n' },
  ])
}, 180_000)
