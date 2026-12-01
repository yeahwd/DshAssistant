/** Library management and source-separated search with explicit citation revalidation. */
import { useEffect, useId, useRef, useState } from 'react'
import { Button, IconFolderCloseRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId, WorkspaceId } from '@deepseek-ai/dsh-api-remotes/client'
import type { SessionSearchResultItem } from '@deepseek-ai/dsh-api-session-controller/client'
import type { LibraryEntry, LibraryHit, LibrarySearch } from '@deepseek-ai/dsh-library/types'
import type { LibraryOperations } from './operations.ts'
import { citationAddress } from './resource.ts'
import type {} from './index.ts'
import css from './Library.module.css'

/** Plain callbacks injected at registration. */
export interface LibraryFace {
  operations: LibraryOperations
  back: () => void
  openSession: (id: SessionId) => void
}

/**
 * @returns Shared navigation glyph. */
export function LibraryIcon() { return <IconFolderCloseRegular size={20} /> }

/**
 * @param props Framework resource/workspace hooks, locale and page callbacks.
 * @returns Source management and categorized results. */
export function Library({ operations, back, openSession, t, useWorkspaces, useResource }: LibraryFace & PropsLocale<'library'> & Pick<PropsRuntime<'main'>, 'useWorkspaces' | 'useResource'>) {
  const workspaces = useWorkspaces(state => state.items)
  const [teamAddress, setTeamAddress] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    void operations.collaborationAddress().then((result) => {
      if (active && result.ok) setTeamAddress(result.value)
    })
    return () => { active = false }
  }, [operations])
  const [selected, setSelected] = useState('')
  const workspaceId = selected as WorkspaceId
  const [entries, setEntries] = useState<readonly LibraryEntry[]>([])
  const [path, setPath] = useState('')
  const [category, setCategory] = useState('')
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<LibrarySearch>()
  const [sessions, setSessions] = useState<{ items: readonly SessionSearchResultItem[]; hasMore: boolean }>()
  const [citation, setCitation] = useState<LibraryHit>()
  const [generation, setGeneration] = useState(0)
  const [deleting, setDeleting] = useState<LibraryEntry>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [notice, setNotice] = useState<'imported' | 'removed'>()
  const pending = useRef(false)
  const alive = useRef(true)
  const id = useId()
  const isAlive = () => alive.current
  const resource = useResource<'library'>(citation === undefined ? '' : citationAddress(citation, generation))
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => {
    let current = true
    setEntries([]); setResult(undefined); setSessions(undefined); setCitation(undefined)
    setDeleting(undefined); setError(false); setNotice(undefined)
    if (!selected) return
    setBusy(true)
    void operations.list(selected as WorkspaceId).then((value) => {
      if (!current) return
      if (value.ok) setEntries(value.value)
      else setError(true)
      setBusy(false)
    })
    return () => { current = false }
  }, [operations, selected])
  const run = (action: () => Promise<void>): void => {
    if (pending.current || busy) return
    pending.current = true; setBusy(true); setError(false); setNotice(undefined); setCitation(undefined)
    void action().catch((_error: unknown) => { if (isAlive()) setError(true) }).finally(() => {
      pending.current = false; if (isAlive()) setBusy(false)
    })
  }
  const refresh = async (): Promise<void> => {
    const value = await operations.list(workspaceId)
    if (!isAlive()) return
    if (value.ok) { setEntries(value.value); setResult(undefined); setSessions(undefined) }
    else setError(true)
  }
  return <section className={css.page} aria-labelledby={`${id}-title`}><div className={css.content}>
    <header className={css.header}><div><h1 id={`${id}-title`}>{t('title')}</h1><p>{t('subtitle')}</p>{teamAddress && <a href={teamAddress} target="_blank" rel="noreferrer">{t('collaboration')}</a>}</div><Button variant="outline" onClick={back}>{t('back')}</Button></header>
    <div className={css.field}><label htmlFor={`${id}-workspace`}>{t('workspace')}</label><select id={`${id}-workspace`} value={selected} disabled={busy} onChange={(event) => { setSelected(event.target.value) }}><option value="">{t('choose')}</option>{workspaces.map(row => <option key={row.workspaceId} value={row.workspaceId}>{row.title}</option>)}</select></div>
    <p>{t('formats')}</p><p>{t('freshness')}</p>
    {error ? <p role="alert">{t('failed')}</p> : null}{notice === undefined ? null : <p role="status">{t(notice)}</p>}
    {busy ? <div className={css.skeleton} aria-busy="true" /> : null}
    <form className={css.editor} onSubmit={(event) => {
      event.preventDefault(); run(async () => {
        const imported = await operations.importFile(workspaceId, path, category)
        if (!isAlive()) return
        if (!imported.ok) { setError(true); return }
        await refresh()
        if (isAlive()) setNotice('imported')
      })
    }}>
      <div className={css.field}><label htmlFor={`${id}-path`}>{t('path')}</label><input id={`${id}-path`} value={path} disabled={busy} onChange={(event) => { setPath(event.target.value) }} /></div>
      <div className={css.field}><label htmlFor={`${id}-category`}>{t('category')}</label><input id={`${id}-category`} value={category} disabled={busy} onChange={(event) => { setCategory(event.target.value) }} /></div>
      <div className={css.actions}><Button type="submit" variant="primary" disabled={busy || !selected || !path.trim()}>{t('import')}</Button><Button type="button" variant="outline" disabled={busy || !selected} onClick={() => { run(refresh) }}>{t('refresh')}</Button></div>
    </form>
    <form className={css.editor} onSubmit={(event) => {
      event.preventDefault(); run(async () => {
        setResult(undefined); setSessions(undefined)
        const [library, conversations] = await Promise.all([
          selected ? operations.search(workspaceId, query) : Promise.resolve(undefined), operations.sessions(query),
        ])
        if (!isAlive()) return
        if (library?.ok) setResult(library.value)
        if (conversations.ok) setSessions(conversations.value)
        if (library?.ok === false || !conversations.ok) setError(true)
      })
    }}><div className={css.field}><label htmlFor={`${id}-query`}>{t('query')}</label><input id={`${id}-query`} value={query} disabled={busy} onChange={(event) => { setQuery(event.target.value) }} /></div><div className={css.actions}><Button type="submit" variant="primary" disabled={busy || !query.trim()}>{t('search')}</Button></div></form>
    {result === undefined ? null : <section className={css.editor}><h2>{t('library')}</h2>{result.hits.length === 0 ? <p>{t('noHits')}</p> : null}{result.incomplete.length > 0 ? <p role="status">{t('incomplete')}</p> : null}{result.incomplete.map(entry => <p key={entry.id}>{entry.path} · {entry.state === 'incomplete' ? t(`issue.${entry.issue}`) : t('indexed')}</p>)}{result.truncated ? <p>{t('truncated')}</p> : null}
      {result.hits.map(hit => <article key={`${hit.source.id}:${hit.citation.startLine}`} className={css.card}><h3>{hit.source.path}</h3><p>{t('line').replace('{line}', String(hit.citation.startLine))} · {hit.source.category || t('noCategory')}</p><p className={css.fact}>{hit.text}</p><div className={css.actions}><Button variant="outline" onClick={() => { setCitation(hit); setGeneration(value => value + 1) }}>{t('open')}</Button></div></article>)}
    </section>}
    {citation === undefined ? null : <section className={css.editor}><h2>{citation.source.path}</h2>{resource.status === 'loading' ? <div className={css.skeleton} aria-busy="true" /> : resource.status !== 'live' || resource.value === undefined ? <p role="alert">{t('citationFailed')}</p> : <><p>{t('line').replace('{line}', String(resource.value.citation.startLine))}</p><p className={css.fact}>{resource.value.text}</p><p>{t('version')}: {resource.value.citation.version}</p></>}<div className={css.actions}><Button variant="outline" onClick={() => { setCitation(undefined) }}>{t('close')}</Button></div></section>}
    {sessions === undefined ? null : <section className={css.editor}><h2>{t('sessions')}</h2>{sessions.items.length === 0 ? <p>{t('noSessions')}</p> : null}{sessions.hasMore ? <p>{t('truncated')}</p> : null}{sessions.items.map(row => <article key={row.sessionId} className={css.card}><p>{row.snippet}</p><div className={css.actions}><Button variant="outline" onClick={() => { openSession(row.sessionId) }}>{t('openSession')}</Button></div></article>)}</section>}
    <section className={css.editor}><h2>{t('sources')}</h2>{entries.length === 0 ? <p>{t('empty')}</p> : null}{entries.map(entry => <article key={entry.id} className={css.card}><h3>{entry.path}</h3><p>{entry.category || t('noCategory')} · {entry.state === 'indexed' ? t('indexed') : t(`issue.${entry.issue}`)}</p><div className={css.actions}><Button variant="outline" disabled={busy} onClick={() => { setDeleting(entry) }}>{t('remove')}</Button></div>{deleting?.id !== entry.id ? null : <><p>{t('confirm')}</p><div className={css.actions}><Button variant="primary" disabled={busy} onClick={() => { run(async () => {
      const removed = await operations.remove(workspaceId, entry.id)
      if (!isAlive()) return
      if (!removed.ok) { setError(true); return }
      setDeleting(undefined); await refresh(); if (isAlive()) setNotice('removed')
    }) }}>{t('remove')}</Button><Button variant="outline" disabled={busy} onClick={() => { setDeleting(undefined) }}>{t('cancel')}</Button></div></>}</article>)}</section>
  </div></section>
}
