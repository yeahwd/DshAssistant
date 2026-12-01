/** Optional office home contributions; conversations remain owned by ui-conversation. */
import { closeTopModal } from '@deepseek-ai/dsh-client-ui-primitives'
import type {} from '@deepseek-ai/dsh-client-ui-settings-models/client'
import type { OfficeMemberBridge } from '../index.ts'
import { OfficeMemberFooter } from './OfficeMemberFooter.tsx'
import { ModelCheck } from './ModelCheck.tsx'
import { modelCheckOperations } from './model-check.ts'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { OfficeBrand, OfficeHeading, OfficeHome, OfficeIcon, OfficePage, type OfficeFace } from './OfficeHome.tsx'
import { en, zh, type OfficeLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Office home, template and recent-work copy. */
    officeHome: OfficeLocaleKey
  }
}

/** Required services for presentation, navigation and connection recovery. */
export const inject = ['slots', 'locale', 'uiWorkspace', 'layout', 'connection', 'remote', 'remote.session']

/**
 * Contribute office home and navigation entries until this plugin is disposed.
 * @param ctx - Browser plugin context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('officeHome', { en, zh }), 'office home: dictionaries')
  const connection = ctx.get('connection') as ConnectionHandle
  const panelId = 'office-home' as MainPanelId
  const checks = modelCheckOperations(ctx)
  ctx.slots.inject('settings.models.footer', () => ctx.slots.register({
    name: 'settings.models.footer', id: 'office-model-check', locale: 'officeHome',
    inject: () => ({ checks, openCheck: (sessionId) => { closeTopModal(document); ctx.uiWorkspace.openSession(sessionId) } }),
  }, ModelCheck))
  const account = (globalThis as typeof globalThis & { dshOfficeAccount?: OfficeMemberBridge }).dshOfficeAccount
  if (account) ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
    name: 'sidebar.footer.action', id: 'office-account', locale: 'officeHome', inject: () => ({ account }),
  }, OfficeMemberFooter))
  const face: OfficeFace = {
    hooks: { connection: connection.state },
    draft: (workspaceId, prompt) => { ctx.uiWorkspace.startSession(workspaceId, { agentPreset: 'office', prompt, whenDraftExists: 'append' }) },
    open: (sessionId) => { ctx.uiWorkspace.openSession(sessionId) },
    retry: () => { connection.reconnect() },
    back: () => { ctx.layout.selectPanel(null) },
  }
  ctx.slots.inject('conversation.hero.heading', () => ctx.slots.register({ name: 'conversation.hero.heading', locale: 'officeHome' }, OfficeHeading))
  ctx.slots.inject('conversation.hero.footer', () => ctx.slots.register({ name: 'conversation.hero.footer', id: 'office-home', locale: 'officeHome', inject: () => face }, OfficeHome))
  ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register({ name: 'sidebar.brand.name', locale: 'officeHome' }, OfficeBrand))
  ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register({ name: 'sidebar.brand.mark' }, OfficeIcon))
  ctx.slots.inject('main', function* () {
    yield ctx.slots.register({ name: 'main', key: panelId, locale: 'officeHome', inject: () => face }, OfficePage)
    yield () => { if (ctx.layout.panelInfo.getSnapshot().activePanelId === panelId) ctx.layout.selectPanel(null) }
  })
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: panelId, order: -20, locale: 'officeHome', label: () => ctx.locale.bind('officeHome')('panel') }, OfficeIcon))
}
