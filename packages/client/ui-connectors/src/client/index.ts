/** Optional account management navigation and localized page. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { Connections, ConnectionIcon, type ConnectionFace } from './Connections.tsx'
import { connectionOperations } from './operations.ts'
import { en, zh, type ConnectorLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Account management and external-write recovery. */
    connectors: ConnectorLocaleKey
  }
}
/** Navigation, localized slots and the owner Remote. */
export const inject = ['slots', 'locale', 'layout', 'remote', 'remote.connectors']
/** Contribute removable navigation and connection management.
 * @param ctx Browser plugin context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('connectors', { en, zh }), 'connections: dictionaries')
  const panel = 'connectors' as MainPanelId
  const face: ConnectionFace = { operations: connectionOperations(ctx), back: () => { ctx.layout.selectPanel(null) }, mcp: () => { ctx.layout.selectPanel('plugins' as MainPanelId) } }
  ctx.slots.inject('main', function* () {
    yield ctx.slots.register({ name: 'main', key: panel, locale: 'connectors', inject: () => face }, Connections)
    yield () => { if (ctx.layout.panelInfo.getSnapshot().activePanelId === panel) ctx.layout.selectPanel(null) }
  })
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: panel, order: -17, locale: 'connectors', label: () => ctx.locale.bind('connectors')('title') }, ConnectionIcon))
}
