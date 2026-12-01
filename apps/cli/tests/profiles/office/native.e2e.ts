/** Opt-in native macOS observation; ordinary automation never opens a user's applications. */
import { expect, it } from 'vitest'
import { runOfficeProfile } from './harness.ts'

const evidence = process.env['DSH_OFFICE_NATIVE_EVIDENCE']

it.skipIf(evidence === undefined || process.platform !== 'darwin')('opens the generated Office file in the registered native application', { retry: 0 }, async () => {
  if (evidence === undefined) throw new Error('Native observation requires an evidence directory')
  const result = await runOfficeProfile({ composition: 'bundle', nativeEvidence: evidence,
    prompt: 'Use write to create office-result.txt with exactly S02-OFFICE-OK followed by a newline. Leave keep.txt unchanged. Reply S02-OFFICE-DONE.' })
  expect(result.receipt).toMatchObject({ taskCompleted: true, originalFilePreserved: true })
  expect(result.artifact).toBe('S02-OFFICE-OK\n')
})
