/** Workspace-aware expert library and private draft editor. */
import { useEffect, useId, useRef, useState } from 'react'
import { Button, IconAgentPresetOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId, WorkspaceId } from '@deepseek-ai/dsh-api-remotes/client'
import type { ExpertCatalog, ExpertDraft, ExpertSummary } from '@deepseek-ai/dsh-office-experts/types'
import type { ExpertFailure, ExpertOperations, ExpertResult } from './operations.ts'
import type {} from './index.ts'
import css from './Experts.module.css'

/** Plugin-bound data operations and task navigation. */
export interface ExpertFace {
  operations: ExpertOperations
  open: (id: SessionId) => void
  back: () => void
}

const EMPTY: ExpertDraft = { name: '', instructions: '', files: false, shell: false, skills: [], connectors: [] }

/** Reuse the preset glyph for expert navigation.
 * @returns Shared expert icon.
 */
export function ExpertIcon() { return <IconAgentPresetOutlineRegular size={20} /> }

/** Edit and launch explicit expert versions using existing workspace selection.
 * @param props Localized framework hooks, operations and navigation.
 * @returns Expert library and editor with retained drafts on failure.
 */
export function Experts({ operations, open, back, t, useWorkspaces }: ExpertFace & PropsLocale<'officeExperts'> & Pick<PropsRuntime<'main'>, 'useWorkspaces'>) {
  const workspaces = useWorkspaces(state => state.items)
  const [workspace, setWorkspace] = useState<WorkspaceId | undefined>(undefined)
  const workspaceId = workspaces.find(row => row.workspaceId === workspace)?.workspaceId ?? workspaces[0]?.workspaceId
  const [rows, setRows] = useState<ExpertSummary[]>([])
  const [catalog, setCatalog] = useState<ExpertCatalog | undefined>(undefined)
  const [draft, setDraft] = useState<ExpertDraft | undefined>(undefined)
  const [editing, setEditing] = useState<ExpertSummary | undefined>(undefined)
  const [deleting, setDeleting] = useState<ExpertSummary | undefined>(undefined)
  const [error, setError] = useState<ExpertFailure | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [refresh, setRefresh] = useState(0)
  const alive = useRef(true)
  const pending = useRef(false)
  const id = useId()
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => {
    let current = true
    setLoading(true)
    void Promise.all([operations.list(), operations.catalog(workspaceId)]).then(([list, available]) => {
      if (!current) return
      if (list.ok) setRows(list.value)
      else setError(list.error)
      if (available.ok) setCatalog(available.value)
      else { setCatalog(undefined); setError(available.error) }
    }).finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [operations, refresh, workspaceId])

  const run = <T,>(action: () => Promise<ExpertResult<T>>, success: (value: T) => void): void => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError(undefined)
    void action().then((result) => {
      if (!alive.current) return
      if (result.ok) success(result.value)
      else setError(result.error)
    }).finally(() => {
      pending.current = false
      if (alive.current) setBusy(false)
    })
  }
  const edit = (row?: ExpertSummary, copy = false): void => {
    setEditing(copy ? undefined : row)
    setDraft(row?.current ?? EMPTY)
    setError(undefined)
    setDeleting(undefined)
  }
  const toggle = (field: 'skills' | 'connectors', name: string): void => {
    if (draft === undefined) return
    setDraft({ ...draft, [field]: draft[field].includes(name) ? draft[field].filter(item => item !== name) : [...draft[field], name] })
  }
  return <section className={css.page} aria-labelledby={`${id}-title`}>
    <div className={css.content}>
      <header className={css.header}><div><h1 id={`${id}-title`}>{t('title')}</h1><p>{t('subtitle')}</p></div><Button variant="outline" onClick={back}>{t('back')}</Button></header>
      <div className={css.field}><label htmlFor={`${id}-workspace`}>{t('workspace')}</label><select id={`${id}-workspace`} disabled={busy || workspaces.length === 0} value={workspaceId ?? ''} onChange={(event) => { setWorkspace(event.target.value as WorkspaceId) }}>
        {workspaces.map(row => <option key={row.workspaceId} value={row.workspaceId}>{row.title}</option>)}
      </select></div>
      {workspaceId === undefined ? <p>{t('noWorkspace')}</p> : null}
      <div className={css.actions}><Button variant="primary" disabled={busy || draft !== undefined} onClick={() => { edit() }}>{t('create')}</Button><Button variant="outline" disabled={busy || loading} onClick={() => { setError(undefined); setRefresh(value => value + 1) }}>{t('refresh')}</Button></div>
      {error === undefined ? null : <div role="alert" className={css.notice}><p>{t(`error.${error.kind}`)}</p>{error.missing.length > 0 ? <ul>{error.missing.map((missing, index) => <li key={index}>{t(`dependency.${missing.kind}`)}{missing.name === '' ? '' : `: ${missing.name}`}</li>)}</ul> : null}</div>}
      {loading ? <div className={css.skeleton} aria-busy="true" /> : null}
      {draft === undefined ? <>
        {!loading && rows.length === 0 ? <p>{t('empty')}</p> : null}
        <div className={css.grid}>{rows.map(row => <article key={row.id} className={css.card}>
          <h2>{row.current.name}</h2><p>{t('version').replace('{version}', String(row.current.version))}{row.enabled ? '' : ` · ${t('disabled')}`}</p><p className={css.instructions}>{row.current.instructions}</p>
          <div className={css.actions}>
            <Button variant="primary" disabled={busy || !row.enabled || workspaceId === undefined} onClick={() => { if (workspaceId !== undefined) run(() => operations.start(row, workspaceId), open) }}>{t('start')}</Button>
            <Button variant="outline" disabled={busy} onClick={() => { edit(row) }}>{t('edit')}</Button>
            <Button variant="outline" disabled={busy} onClick={() => { edit(row, true) }}>{t('copy')}</Button>
            <Button variant="outline" disabled={busy} onClick={() => { run(() => operations.toggle(row), () => { setRefresh(value => value + 1) }) }}>{t(row.enabled ? 'disable' : 'enable')}</Button>
            <Button variant="outline" disabled={busy} onClick={() => { setDeleting(row) }}>{t('remove')}</Button>
          </div>
          {deleting?.id === row.id ? <div className={css.notice}><p>{t('confirmDelete')}</p><div className={css.actions}><Button variant="outline" disabled={busy} onClick={() => { run(() => operations.remove(row), () => { setDeleting(undefined); setRefresh(value => value + 1) }) }}>{t('remove')}</Button><Button variant="outline" disabled={busy} onClick={() => { setDeleting(undefined) }}>{t('cancel')}</Button></div></div> : null}
        </article>)}</div>
      </> : <form className={css.editor} onSubmit={(event) => {
        event.preventDefault()
        run(() => operations.save(draft, editing), () => {
          setDraft(undefined); setEditing(undefined); setRefresh(value => value + 1)
        })
      }}>
        <p>{t('revisionHelp')}</p>
        <div className={css.field}><label htmlFor={`${id}-name`}>{t('name')}</label><input id={`${id}-name`} required disabled={busy} value={draft.name} onChange={(event) => { setDraft({ ...draft, name: event.target.value }) }} autoFocus /></div>
        <div className={css.field}><label htmlFor={`${id}-instructions`}>{t('instructions')}</label><textarea id={`${id}-instructions`} required disabled={busy} value={draft.instructions} rows={7} onChange={(event) => { setDraft({ ...draft, instructions: event.target.value }) }} /></div>
        <label className={css.choice}><input type="checkbox" checked={draft.files} disabled={busy} onChange={(event) => { setDraft({ ...draft, files: event.target.checked }) }} />{t('files')}</label>
        <label className={css.choice}><input type="checkbox" checked={draft.shell} disabled={busy} onChange={(event) => { setDraft({ ...draft, shell: event.target.checked }) }} />{t('shell')}</label>
        <p>{t('referenceHelp')}</p>
        <fieldset disabled={busy}><legend>{t('skills')}</legend>{[...new Set([...(catalog?.skills ?? []), ...draft.skills])].map(name => <label key={name} className={css.choice}><input type="checkbox" checked={draft.skills.includes(name)} onChange={() => { toggle('skills', name) }} />{name}</label>)}{catalog?.skills.length === 0 && draft.skills.length === 0 ? <p>{t('noSkills')}</p> : null}{catalog?.complete === false ? <p role="status">{t('incomplete')}</p> : null}</fieldset>
        <fieldset disabled={busy}><legend>{t('connectors')}</legend>{[...new Set([...(catalog?.connectors.map(row => row.name) ?? []), ...draft.connectors])].map(name => <label key={name} className={css.choice}><input type="checkbox" checked={draft.connectors.includes(name)} onChange={() => { toggle('connectors', name) }} />{name}{catalog?.connectors.find(row => row.name === name)?.connected ? '' : ` · ${t('disconnected')}`}</label>)}{catalog?.connectors.length === 0 && draft.connectors.length === 0 ? <p>{t('noConnectors')}</p> : null}</fieldset>
        <div className={css.actions}><Button type="submit" variant="primary" disabled={busy || draft.name.trim() === '' || draft.instructions.trim() === ''}>{t('save')}</Button><Button type="button" variant="outline" disabled={busy} onClick={() => { setDraft(undefined); setEditing(undefined); setError(undefined) }}>{t('cancel')}</Button></div>
      </form>}
    </div>
  </section>
}
