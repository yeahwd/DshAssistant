/** Optional skill management page and sidebar navigation. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { Skills, SkillIcon, type SkillFace } from './Skills.tsx'
import { skillOperations } from './operations.ts'
import { en, zh, type SkillLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Instruction library and management actions. */
    officeSkills: SkillLocaleKey
  }
}
/** Navigation, localized slots and the owner Remote. */
export const inject = ['slots', 'locale', 'layout', 'remote', 'remote.officeSkills']
/** Contribute removable navigation and a typed management page.
 * @param ctx Browser plugin context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('officeSkills', { en, zh }), 'office skills: dictionaries')
  const panel = 'office-skills' as MainPanelId
  const face: SkillFace = {
    operations: skillOperations(ctx), back: () => { ctx.layout.selectPanel(null) },
    experts: () => { ctx.layout.selectPanel('office-experts' as MainPanelId) },
    plugins: () => { ctx.layout.selectPanel('plugins' as MainPanelId) },
  }
  ctx.slots.inject('main', function* () {
    yield ctx.slots.register({ name: 'main', key: panel, locale: 'officeSkills', inject: () => face }, Skills)
    yield () => { if (ctx.layout.panelInfo.getSnapshot().activePanelId === panel) ctx.layout.selectPanel(null) }
  })
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: panel, order: -18, locale: 'officeSkills', label: () => ctx.locale.bind('officeSkills')('title') }, SkillIcon))
}
