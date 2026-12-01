/** Office presentation over the shared Session and Workspace catalogs. */
import { Button, IconEditOutlineRegular, IconSearchOutlineRegular, IconClockOutlineRegular, IconRefreshOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ConnectionState } from '@deepseek-ai/dsh-client-connection/client'
import type { SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from './index.ts'
import css from './OfficeHome.module.css'

/** Actions and connection observable supplied by the owning plugin. */
export interface OfficeFace {
  /** Framework-bound connection state. */
  hooks: { connection: HostObservable<ConnectionState | undefined> }
  /** Stage text without submitting it, preserving any existing draft. */
  draft: (workspaceId: WorkspaceId, prompt: string) => void
  /** Open a retained or durable task in the existing conversation. */
  open: (sessionId: SessionSummary['id']) => void
  /** Restart the connection and its catalog streams. */
  retry: () => void
  /** Return to the current task without changing its input. */
  back: () => void
}

/** Shared root-scoped home props. */
export type OfficeHomeProps = PropsRuntime<'conversation.hero.footer'> & PropsLocale<'officeHome'> & InjectFace<OfficeFace>

/**
 * Render the office headline without replacing the resident composer.
 * @param props - Localized office copy.
 * @returns A wrapping title and supporting sentence.
 */
export function OfficeHeading({ t }: PropsLocale<'officeHome'>) {
  return <header className={css.heading}><h1>{t('heading')}</h1><p>{t('subtitle')}</p></header>
}

/**
 * Render the office sidebar wordmark.
 * @param props - Localized office copy.
 * @returns The product name.
 */
export function OfficeBrand({ t }: PropsLocale<'officeHome'>) {
  return <span>{t('brand')}</span>
}

/**
 * Render the template navigation glyph from shared primitives.
 * @returns A task-writing glyph.
 */
export function OfficeIcon() { return <IconEditOutlineRegular size={20} /> }

/**
 * Render editable template actions and host-backed recent work; disconnected rows remain visible.
 * @param props - Catalog hooks, localized copy and navigation callbacks.
 * @returns The home support content.
 */
export function OfficeHome({ t, useSessions, useWorkspaces, useConnection, useRemoteAccess, draft, open, retry }: OfficeHomeProps) {
  const sessions = useSessions(state => state)
  const workspaces = useWorkspaces(state => state)
  const connection = useConnection(state => state)
  const canCreate = useRemoteAccess('session/create')
  const current = Object.values(sessions.byId).find(row => (row.retainedBy.mainView ?? 0) > 0)
  const workspace = workspaces.items.find(row => current !== undefined && row.sessionIds.includes(current.id))
  const unavailable = connection === 'disconnected' || workspaces.state === 'error'
  const loading = connection !== 'connected' || sessions.phase === 'pending' || workspaces.phase === 'pending'
  const disabled = unavailable || loading || workspace === undefined || !canCreate
  const catalogIds = new Set(sessions.ids)
  const recent = Object.values(sessions.byId)
    .filter(row => catalogIds.has(row.id) && !row.blank && row.origin !== 'subagent' && !workspaces.archivedSessionIds.includes(row.id))
    .sort((a, b) => b.updatedAt - a.updatedAt)
  return <div className={css.home} data-office-home="">
    <section aria-label={t('templates')}>
      <div className={css.templates}>
        <Button variant="outline" disabled={disabled} icon={<IconEditOutlineRegular size={16} />} onClick={() => { if (workspace) draft(workspace.workspaceId, t('documentPrompt')) }}>{t('document')}</Button>
        <Button variant="outline" disabled={disabled} icon={<IconSearchOutlineRegular size={16} />} onClick={() => { if (workspace) draft(workspace.workspaceId, t('researchPrompt')) }}>{t('research')}</Button>
        <Button variant="outline" disabled={disabled} icon={<IconClockOutlineRegular size={16} />} onClick={() => { if (workspace) draft(workspace.workspaceId, t('automationPrompt')) }}>{t('automation')}</Button>
        {(['cover', 'narration', 'storyboard'] as const).map(key => <Button key={key} variant="outline" disabled={disabled} onClick={() => { if (workspace) draft(workspace.workspaceId, t(`${key}Prompt`)) }}>{t(key)}</Button>)}
      </div>
      <p className={css.hint}>{!canCreate ? t('accessRequired') : workspace === undefined ? t('workspaceRequired') : t('templateHint')}</p>
    </section>
    <section className={css.recent} aria-label={t('recent')} aria-busy={loading && !unavailable}>
      <h2>{t('recent')}</h2>
      {unavailable ? <div className={css.notice} role="alert"><span>{t('unavailable')}</span><Button variant="outline" size="sm" icon={<IconRefreshOutlineRegular size={16} />} onClick={retry}>{t('retry')}</Button></div>
        : loading ? <p role="status" className={css.hint}>{t('loading')}</p>
          : recent.length === 0 ? <p className={css.hint}>{t('empty')}</p> : null}
      {recent.length > 0 && <ul className={css.list}>{recent.map(row => <li key={row.id}>
        <button type="button" className={css.task} disabled={unavailable || loading} onClick={() => { open(row.id) }}>
          <span className={css.title}>{row.displayTitle}</span>{' '}<span className={css.status}>{row.running ? t('running') : t(row.projectionValues?.sessionOutcome ?? 'saved')}</span>
        </button>
      </li>)}</ul>}
    </section>
  </div>
}

/**
 * Render the sidebar destination while keeping the shared conversation and draft resident.
 * @param props - Shared home data and navigation actions.
 * @returns A scrollable template and recent-work page.
 */
export function OfficePage(props: OfficeHomeProps) {
  return <main className={css.page}><div className={css.pageContent}>
    <Button variant="ghost" onClick={props.back}>{props.t('back')}</Button>
    <OfficeHeading t={props.t} />
    <OfficeHome {...props} />
  </div></main>
}
