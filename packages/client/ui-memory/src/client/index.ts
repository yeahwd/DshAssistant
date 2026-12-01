/** Memory page and navigation contributions owned by the optional plugin. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { Memory, MemoryIcon, type MemoryFace } from './Memory.tsx'
import { memoryOperations } from './operations.ts'
import { en, zh, type MemoryLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Personal and workspace memory management. */
    personalMemory: MemoryLocaleKey
  }
}

/** Navigation and generated memory operations. */
export const inject = ['slots', 'locale', 'layout', 'remote', 'remote.personalMemory']

/** Register memory management for this plugin's lifetime.
 * @param ctx Browser plugin context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('personalMemory', { en, zh }), 'memory dictionaries')
  const panel = 'personal-memory' as MainPanelId
  const face: MemoryFace = { operations: memoryOperations(ctx), back: () => { ctx.layout.selectPanel(null) } }
  ctx.slots.inject('main', function* () {
    yield ctx.slots.register({ name: 'main', key: panel, locale: 'personalMemory', inject: () => face }, Memory)
    yield () => { if (ctx.layout.panelInfo.getSnapshot().activePanelId === panel) ctx.layout.selectPanel(null) }
  })
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: panel, order: -17, locale: 'personalMemory', label: () => ctx.locale.bind('personalMemory')('title') }, MemoryIcon))
}
