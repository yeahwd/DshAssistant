// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { expect, it, vi } from 'vitest'
import type { PropsRuntime, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import { apply, inject } from '../src/client/index.ts'

it('disposes all office contributions and leaves the active office panel before returning to the conversation', async () => {
  const ctx = new Context()
  try {
    await ctx.plugin(SlotRegistry).await()
    const slots = ctx.get('slots') as SlotRegistry
    const unregisterLocale = vi.fn()
    ctx.provide('locale', { register: () => unregisterLocale, bind: () => (key: string) => key })
    ctx.provide('connection', { state: { getSnapshot: () => 'connected', subscribe: () => () => {} }, reconnect: vi.fn() })
    ctx.provide('remote', { session: {} })
    ctx.provide('remote.session', {})
    ctx.provide('uiWorkspace', { startSession: vi.fn(), openSession: vi.fn() })
    const selectPanel = vi.fn()
    ctx.provide('layout', { selectPanel, panelInfo: { getSnapshot: () => ({ activePanelId: 'office-home' }) } })
    const children = {
      'conversation.hero.heading': { kind: 'single', scope: 'root' },
      'conversation.hero.footer': { kind: 'list', scope: 'root' },
      'sidebar.brand.name': { kind: 'single', scope: 'root' },
      'sidebar.brand.mark': { kind: 'single', scope: 'root' },
      'sidebar.panellist': { kind: 'list', scope: 'root' },
      'settings.models.footer': { kind: 'list', scope: 'root' },
      main: { kind: 'keyed', scope: 'root' },
    } as const
    const fiber = ctx.plugin({ inject, apply })
    await fiber.await()
    const Holder = (_props: PropsRuntime<'root'> & PropsRenderSlots<keyof typeof children>) => null
    const register = () => slots.register({ name: 'root', children }, Holder)
    let remove = register()
    for (const hole of Object.keys(children)) expect(slots.entries(hole as keyof typeof children)).toHaveLength(1)
    remove()
    for (const hole of Object.keys(children)) expect(slots.entries(hole as keyof typeof children)).toHaveLength(0)
    remove = register()
    for (const hole of Object.keys(children)) expect(slots.entries(hole as keyof typeof children)).toHaveLength(1)
    await fiber.dispose()
    for (const hole of Object.keys(children)) expect(slots.entries(hole as keyof typeof children)).toHaveLength(0)
    expect(selectPanel).toHaveBeenCalledWith(null)
    expect(unregisterLocale).toHaveBeenCalledOnce()
    remove()
  } finally { await ctx.fiber.dispose() }
})
