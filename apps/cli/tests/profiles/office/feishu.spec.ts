import { expect, it } from 'vitest'
import { runOfficeProfile } from './harness.ts'

it('office profile exposes real Feishu read adapters for three resource families', async () => {
  const result = await runOfficeProfile({ composition: 'bundle', scenario: 'feishu' })
  expect(result.receipt).toEqual({ familyReads: 3, externalRequests: 3, tokensExcluded: true, writes: 0 })
}, 180_000)
