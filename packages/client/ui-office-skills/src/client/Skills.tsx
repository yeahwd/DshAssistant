/** Searchable instruction catalog and explicit local import actions. */
import { useEffect, useId, useRef, useState } from 'react'
import { Button, IconSkillOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-remotes/client'
import type { OfficeSkillCatalog, OfficeSkillRow, SkillInspection, SkillHistoryEntry } from '@deepseek-ai/dsh-office-skills/types'
import type { SkillFailure, SkillOperations, SkillResult } from './operations.ts'
import type {} from './index.ts'
import css from './Skills.module.css'

/** Plugin-owned operations and navigation callbacks. */
export interface SkillFace { operations: SkillOperations; back: () => void; experts: () => void; plugins: () => void }
/** Shared book glyph for navigation.
 * @returns Library icon.
 */
export function SkillIcon() { return <IconSkillOutlineRegular size={20} /> }
/** Manage local copies while preserving source files and failed drafts.
 * @param props Framework locale/workspaces and plugin callbacks.
 * @returns Library page.
 */
export function Skills({ operations, back, experts, plugins, t, useWorkspaces }: SkillFace & PropsLocale<'officeSkills'> & Pick<PropsRuntime<'main'>, 'useWorkspaces'>) {
  const workspaces = useWorkspaces(state => state.items)
  const [workspace, setWorkspace] = useState<WorkspaceId | undefined>()
  const [catalog, setCatalog] = useState<OfficeSkillCatalog>()
  const [path, setPath] = useState('')
  const [inspection, setInspection] = useState<SkillInspection>()
  const [history, setHistory] = useState<readonly SkillHistoryEntry[]>()
  const [query, setQuery] = useState('')
  const [error, setError] = useState<SkillFailure>()
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [deleting, setDeleting] = useState<OfficeSkillRow>()
  const [detail, setDetail] = useState<{ name: string; content: string }>()
  const alive = useRef(true)
  const pending = useRef(false)
  const id = useId()
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => {
    let current = true
    setLoading(true)
    void operations.list(workspace).then((result) => {
      if (!current) return
      if (result.ok) setCatalog(result.value)
      else { setCatalog(undefined); setError(result.error) }
      setLoading(false)
    })
    return () => { current = false }
  }, [operations, workspace, refresh])
  const run = <T,>(operation: () => Promise<SkillResult<T>>, success?: (value: T) => void): (void) => {
    if (pending.current) return
    pending.current = true; setBusy(true); setError(undefined)
    void operation().then((result) => {
      if (!alive.current) return
      if (result.ok) { success?.(result.value); setDeleting(undefined) }
      else setError(result.error)
      setRefresh(value => value + 1)
    }).finally(() => { pending.current = false; if (alive.current) setBusy(false) })
  }
  const rows = catalog?.rows.filter(row => `${row.name} ${row.description}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())) ?? []
  return <section className={css.page} aria-labelledby={`${id}-title`}><div className={css.content}>
    <header className={css.header}><div><h1 id={`${id}-title`}>{t('title')}</h1><p>{t('subtitle')}</p></div><Button variant="outline" onClick={back}>{t('back')}</Button></header>
    <p>{t('distinction')}</p><div className={css.actions}><Button variant="outline" onClick={experts}>{t('experts')}</Button><Button variant="outline" onClick={plugins}>{t('plugins')}</Button></div>
    <div className={css.field}><label htmlFor={`${id}-workspace`}>{t('workspace')}</label><select id={`${id}-workspace`} value={workspace ?? ''} disabled={busy} onChange={(event) => { setWorkspace(event.target.value === '' ? undefined : event.target.value as WorkspaceId); setDetail(undefined) }}><option value="">{t('userCatalog')}</option>{workspaces.map(row => <option key={row.workspaceId} value={row.workspaceId}>{row.title}</option>)}</select></div>
    <form className={css.editor} onSubmit={(event) => { event.preventDefault(); run(() => operations.import(path)) }}>
      <div className={css.field}><label htmlFor={`${id}-path`}>{t('path')}</label><input id={`${id}-path`} value={path} disabled={busy} onChange={(event) => { setPath(event.target.value); setInspection(undefined) }} aria-describedby={`${id}-help`} /></div>
      <p id={`${id}-help`}>{t('pathHelp')}</p><p>{t('updateHelp')}</p><div className={css.actions}><Button type="button" variant="outline" disabled={busy || path.trim() === ''} onClick={() => { run(() => operations.inspect(path), setInspection) }}>{t('scan')}</Button><Button type="submit" variant="primary" disabled={busy || path.trim() === ''}>{t('import')}</Button><Button type="button" variant="outline" disabled={busy || loading} onClick={() => { setError(undefined); setRefresh(value => value + 1) }}>{t('refresh')}</Button></div>
    </form>
    {inspection === undefined ? null : <article className={css.editor}><h2>{t('scanTitle')}: {inspection.name}</h2><p>{t('scanLimit')}</p>
      {inspection.findings.length === 0 ? <p>{t('noFindings')}</p> : <ul>{inspection.findings.map((finding, index) => <li key={index}>{t(`finding.${finding.kind}`)}: {finding.path}:{finding.line}</li>)}</ul>}
      {inspection.problems.length === 0 ? <p>{t('noMissing')}</p> : <ul>{inspection.problems.map((problem, index) => <li key={index}>{t(`problem.${problem.kind}`)}: {problem.name}</li>)}</ul>}
    </article>}
    {history === undefined ? null : <article className={css.editor}><h2>{t('history')}</h2>{history.map(version => <details key={version.version}><summary>{t('version').replace('{version}', String(version.version))}</summary><pre className={css.instructions}>{version.content}</pre></details>)}<Button variant="outline" onClick={() => { setHistory(undefined) }}>{t('closeHistory')}</Button></article>}
    {error === undefined ? null : <p role="alert" className={css.notice}>{t(`error.${error}`)}</p>}
    <div className={css.field}><label htmlFor={`${id}-search`}>{t('search')}</label><input id={`${id}-search`} type="search" value={query} onChange={(event) => { setQuery(event.target.value) }} /></div>
    {loading ? <p role="status">{t('loading')}</p> : null}{catalog?.complete === false ? <p role="status">{t('incomplete')}</p> : null}
    {detail === undefined ? null : <article className={css.editor}><h2>{detail.name}</h2><pre className={css.instructions}>{detail.content}</pre><Button variant="outline" onClick={() => { setDetail(undefined) }}>{t('close')}</Button></article>}
    {!loading && rows.length === 0 ? <p>{t('empty')}</p> : null}
    <div className={css.grid}>{rows.map(row => <article className={css.card} key={row.id ?? `${row.provider}:${row.name}`}>
      <h2>{row.name}</h2><p>{row.description}</p><p>{row.version === undefined ? t('external') : t('version').replace('{version}', String(row.version))}{' · '}{t(!row.enabled ? 'disabled' : row.available ? 'available' : 'blocked')}</p>
      {row.problems.length === 0 ? null : <ul>{row.problems.map(problem => <li key={`${problem.kind}:${problem.name}`}>{t(`problem.${problem.kind}`)}: {problem.name}</li>)}</ul>}
      <div className={css.actions}><Button variant="outline" disabled={busy} onClick={() => { run(() => operations.detail(row.name, workspace, row.id), (content) => { setDetail({ name: row.name, content }) }) }}>{t('details')}</Button>
        {row.id === undefined || row.revision === undefined ? null : <>
          <Button variant="outline" disabled={busy} onClick={() => { const skillId = row.id; if (skillId !== undefined) run(() => operations.history(skillId), setHistory) }}>{t('history')}</Button>
          <Button variant="outline" disabled={busy} onClick={() => { const { id: skillId, revision } = row; if (skillId !== undefined && revision !== undefined) run(() => operations.toggle(skillId, revision, !row.enabled)) }}>{t(row.enabled ? 'disable' : 'enable')}</Button>
          <Button variant="outline" disabled={busy || path.trim() === ''} onClick={() => { const { id: skillId, revision } = row; if (skillId !== undefined && revision !== undefined) run(() => operations.update(skillId, revision, path)) }}>{t('update')}</Button>
          <Button variant="outline" disabled={busy} onClick={() => { setDeleting(row) }}>{t('remove')}</Button>
        </>}
      </div>
      {deleting?.id !== undefined && deleting.id === row.id ? <div className={css.notice}><p>{t('removeHelp')}</p><div className={css.actions}><Button variant="outline" disabled={busy} onClick={() => { const { id: skillId, revision } = row; if (skillId !== undefined && revision !== undefined) run(() => operations.remove(skillId, revision)) }}>{t('confirmRemove')}</Button><Button variant="outline" onClick={() => { setDeleting(undefined) }}>{t('cancel')}</Button></div></div> : null}
    </article>)}</div>
  </div></section>
}
