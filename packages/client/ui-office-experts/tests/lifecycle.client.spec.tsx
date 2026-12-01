// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { expect, it, vi } from 'vitest'
import type { PropsRuntime, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import { apply, inject } from '../src/client/index.ts'
import { expertOperations } from '../src/client/operations.ts'
import type { ExpertSummary } from '@deepseek-ai/dsh-office-experts/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-remotes/client'

it('removes expert navigation and returns an active page to the conversation on disposal', async () => {
  const ctx = new Context()
  try {
    await ctx.plugin(SlotRegistry)
    const slots = ctx.get('slots') as SlotRegistry
    const unregister = vi.fn()
    const selectPanel = vi.fn()
    ctx.provide('locale', { register: () => unregister, bind: () => () => 'Experts' })
    ctx.provide('layout', { selectPanel, panelInfo: { getSnapshot: () => ({ activePanelId: 'office-experts' }) } })
    ctx.provide('uiWorkspace', { openSession: vi.fn() })
    ctx.provide('remote', { officeExperts: {}, session: {} })
    ctx.provide('remote.officeExperts', {})
    ctx.provide('remote.session', {})
    const fiber = await ctx.plugin({ inject, apply })
    const children = { main: { kind: 'keyed', scope: 'root' }, 'sidebar.panellist': { kind: 'list', scope: 'root' } } as const
    const Holder = (_props: PropsRuntime<'root'> & PropsRenderSlots<keyof typeof children>) => null
    const remove = slots.register({ name: 'root', children }, Holder)
    expect(slots.entries('main')).toHaveLength(1)
    expect(slots.entries('sidebar.panellist')).toHaveLength(1)
    await fiber.dispose()
    expect(slots.entries('main')).toHaveLength(0)
    expect(slots.entries('sidebar.panellist')).toHaveLength(0)
    expect(selectPanel).toHaveBeenCalledWith(null)
    expect(unregister).toHaveBeenCalledOnce()
    remove()
  } finally { await ctx.fiber.dispose() }
})

it('stops Session creation on dependency refusal and never exposes the raw error message', async () => {
  const ctx = new Context()
  const create = vi.fn()
  ctx.provide('remote', { officeExperts: { prepare: async () => ({ ok: false,
    error: { code: 'office-experts/dependencies', message: 'private diagnostic', details: { missing: [{ kind: 'skill', name: 'missing' }] } },
  }) }, session: { create } })
  const row: ExpertSummary = { id: 'expert' as ExpertSummary['id'], revision: 1, enabled: true,
    current: { version: 1, name: 'Expert', instructions: 'Role', skills: ['missing'], connectors: [], files: false, shell: false },
  }
  try {
    expect(await expertOperations(ctx).start(row, 'workspace' as WorkspaceId)).toEqual({ ok: false,
      error: { kind: 'dependencies', missing: [{ kind: 'skill', name: 'missing' }] },
    })
    expect(create).not.toHaveBeenCalled()
  } finally { await ctx.fiber.dispose() }
})
