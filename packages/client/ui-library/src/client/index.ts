/** Optional library navigation, search page and citation resource contribution. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { Library, LibraryIcon, type LibraryFace } from './Library.tsx'
import { libraryOperations } from './operations.ts'
import { libraryResource } from './resource.ts'
import { en, zh, type LibraryLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { library: LibraryLocaleKey }
}

/** Navigation, shared resource model and generated library Remote. */
export const inject = ['slots', 'locale', 'layout', 'uiWorkspace', 'sessions', 'resources', 'remote', 'remote.library']

/**
 * @param ctx Browser plugin context. */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('library', { en, zh }), 'library dictionaries')
  ctx.effect(() => ctx.resources.register(libraryResource(ctx)), 'library citation resources')
  const panel = 'library' as MainPanelId
  const sessions = ctx.get('sessions') as ISessions
  const face: LibraryFace = {
    operations: libraryOperations(ctx, sessions), back: () => { ctx.layout.selectPanel(null) },
    openSession: (sessionId) => { ctx.uiWorkspace.openSession(sessionId) },
  }
  ctx.slots.inject('main', function* () {
    yield ctx.slots.register({ name: 'main', key: panel, locale: 'library', inject: () => face }, Library)
    yield () => { if (ctx.layout.panelInfo.getSnapshot().activePanelId === panel) ctx.layout.selectPanel(null) }
  })
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: panel, order: -16, locale: 'library', label: () => ctx.locale.bind('library')('title') }, LibraryIcon))
}
