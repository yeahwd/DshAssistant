/** Office opt-in isolation, real profile startup and reversible bundle registration. */
import { expect, it } from 'vitest'
import { runOfficeProfile } from './harness.ts'

const prompt = 'Use write to create office-result.txt with exactly S02-OFFICE-OK followed by a newline. Leave keep.txt unchanged. Reply S02-OFFICE-DONE.'

it('starts ordinary Web without the Office preset', async () => {
  const result = await runOfficeProfile({ composition: 'ordinary' })
  expect(result.receipt).toMatchObject({ initialDefault: 'standard' })
})

it.each(['bundle', 'overlay'] as const)('executes a file task through the Office %s', async (composition) => {
  const result = await runOfficeProfile({ composition, prompt })
  expect(result.artifact).toBe('S02-OFFICE-OK\n')
  expect(result.receipt).toMatchObject({ taskCompleted: true, originalFilePreserved: true, finalDefault: 'office' })
})

it('unregisters Office while retaining the task history and workspace files', async () => {
  const result = await runOfficeProfile({ composition: 'lifecycle', prompt })
  expect(result.receipt).toMatchObject({ taskCompleted: true, initialDefault: 'standard', finalDefault: 'standard', dataPreservedAfterDisable: true })
  expect(result.artifact).toBe('S02-OFFICE-OK\n')
})
