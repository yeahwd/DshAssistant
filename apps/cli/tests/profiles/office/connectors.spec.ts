import { expect, it } from 'vitest'
import { runOfficeProfile } from './harness.ts'

it('office connections retain unknown writes and local admission across a cold profile restart', async () => {
  const result = await runOfficeProfile({ composition: 'bundle', scenario: 'connectors' })
  expect(result.receipt).toMatchObject({ tokensExcluded: true, modelRead: true, unknownWriteBlocked: true, expertCatalog: true,
    coldRestart: true, persistedEnablement: true, reconciledWithoutWrite: true, revoked: true })
}, 180_000)

it('refuses unbound model and connector dispatch in a governed office profile', async () => {
  const result = await runOfficeProfile({ composition: 'bundle', scenario: 'connectors', governed: true, singleProcess: true })
  expect(result.receipt).toEqual({ modelRefused: true, connectorRefused: true })
}, 180_000)
