/** Optional office expert page and sidebar contribution. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { Experts, ExpertIcon, type ExpertFace } from './Experts.tsx'
import { expertOperations } from './operations.ts'
import { en, zh, type ExpertLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Expert library and private editor. */
    officeExperts: ExpertLocaleKey
  }
}

/** Services consumed by navigation and Remote operations. */
export const inject = ['slots', 'locale', 'layout', 'uiWorkspace', 'remote', 'remote.officeExperts', 'remote.session']

/** Contribute expert navigation and page for this plugin's lifetime.
 * @param ctx Browser plugin context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('officeExperts', { en, zh }), 'office experts: dictionaries')
  const panel = 'office-experts' as MainPanelId
  const face: ExpertFace = {
    operations: expertOperations(ctx),
    open: (id) => { ctx.layout.selectPanel(null); ctx.uiWorkspace.openSession(id) },
    back: () => { ctx.layout.selectPanel(null) },
  }
  ctx.slots.inject('main', function* () {
    yield ctx.slots.register({ name: 'main', key: panel, locale: 'officeExperts', inject: () => face }, Experts)
    yield () => { if (ctx.layout.panelInfo.getSnapshot().activePanelId === panel) ctx.layout.selectPanel(null) }
  })
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: panel, order: -19, locale: 'officeExperts', label: () => ctx.locale.bind('officeExperts')('title') }, ExpertIcon))
}
