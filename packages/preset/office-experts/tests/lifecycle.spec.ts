import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import OfficeExperts from '../src/index.ts'
import type { ExpertId, ExpertRecord } from '../src/types.ts'

it('drains admitted expert writes and preset publication before closing storage on unload', async () => {
  const ctx = new Context()
  const entered = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()
  const unloading = Promise.withResolvers<undefined>()
  const records = new Map<ExpertId, ExpertRecord>()
  const publications = new Set<string>()
  const events: string[] = []
  let closed = false
  const table = {
    entries: () => records.entries(),
    async put(id: ExpertId, record: ExpertRecord) {
      entered.resolve(undefined)
      await release.promise
      assert(!closed, 'Storage closed before the admitted write')
      records.set(id, record)
      events.push('write')
    },
  }
  ctx.provide('storageDomain', { open: async () => ({
    table: () => table,
    close: async () => { closed = true; events.push('close') },
  }) })
  ctx.provide('agentPresets', { register: async ({ id }: { id: string }) => {
    publications.add(id)
    return async () => { publications.delete(id) }
  } })
  for (const name of OfficeExperts.inject.filter(name => name !== 'storageDomain' && name !== 'agentPresets')) ctx.provide(name, {})
  try {
    const fiber = await ctx.plugin(OfficeExperts, { instructionMaxBytes: 4096 })
    fiber.ctx.effect(() => () => { unloading.resolve(undefined) })
    const experts = ctx.get('officeExperts')
    assert(experts !== undefined)
    const draft = { name: 'Reviewer', instructions: 'Review', skills: [], connectors: [], files: false, shell: false }
    const first = experts.create(draft)
    await entered.promise
    const second = experts.create(draft)
    const results = Promise.allSettled([first, second])
    const disposing = fiber.dispose()
    await unloading.promise
    expect(closed).toBe(false)
    release.resolve(undefined)
    expect((await results).map(result => result.status)).toEqual(['fulfilled', 'fulfilled'])
    await disposing
    expect(records.size).toBe(2)
    expect(publications.size).toBe(0)
    expect(events).toEqual(['write', 'write', 'close'])
  } finally {
    release.resolve(undefined)
    await ctx.fiber.dispose()
  }
})
