/** Explicit memory editing with scope isolation and retained drafts on failure. */
import { useEffect, useId, useRef, useState } from 'react'
import { Button, IconAgentPresetOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-remotes/client'
import type { MemoryCollection, MemoryDraft, MemoryEntry, MemoryScope } from '@deepseek-ai/dsh-personal-memory/types'
import type { MemoryFailure, MemoryOperations, MemoryResult } from './operations.ts'
import type {} from './index.ts'
import css from './Memory.module.css'

/** Page operations and navigation supplied at registration. */
export interface MemoryFace {
  operations: MemoryOperations
  back: () => void
}

/** Navigation glyph from the shared primitives.
 * @returns Memory navigation icon.
 */
export function MemoryIcon() { return <IconAgentPresetOutlineRegular size={20} /> }

/** Manage only explicitly selected scope data.
 * @param props Framework locale/workspace seats and plain operations.
 * @returns Memory list, editor and deletion confirmation.
 */
export function Memory({ operations, back, t, useWorkspaces }: MemoryFace & PropsLocale<'personalMemory'> & Pick<PropsRuntime<'main'>, 'useWorkspaces'>) {
  const workspaces = useWorkspaces(state => state.items)
  const [selected, setSelected] = useState('personal')
  const scope: MemoryScope = selected === 'personal' ? { kind: 'personal' } : { kind: 'workspace', workspaceId: selected as WorkspaceId }
  const [loaded, setLoaded] = useState<{ scope: string; value: MemoryCollection }>()
  const collection = loaded?.scope === selected ? loaded.value : undefined
  const [draft, setDraft] = useState<MemoryDraft>()
  const [editing, setEditing] = useState<MemoryEntry>()
  const [deleting, setDeleting] = useState<MemoryEntry>()
  const [error, setError] = useState<MemoryFailure>()
  const [saved, setSaved] = useState(false)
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
    const requested: MemoryScope = selected === 'personal' ? { kind: 'personal' } : { kind: 'workspace', workspaceId: selected as WorkspaceId }
    void operations.read(requested).then((result) => {
      if (!current) return
      if (result.ok) setLoaded({ scope: selected, value: result.value })
      else { setLoaded(undefined); setError(result.error) }
      setLoading(false)
    })
    return () => { current = false }
  }, [operations, selected, refresh])
  const run = (action: () => Promise<MemoryResult>): void => {
    if (pending.current) return
    pending.current = true
    setBusy(true); setError(undefined); setSaved(false)
    void action().then((result) => {
      if (!alive.current) return
      if (result.ok) {
        setLoaded({ scope: selected, value: result.value }); setDraft(undefined); setEditing(undefined)
        setDeleting(undefined); setSaved(true)
      } else setError(result.error)
    }).finally(() => { pending.current = false; if (alive.current) setBusy(false) })
  }
  const edit = (entry?: MemoryEntry): void => {
    setEditing(entry); setDraft(entry ?? { topic: '', text: '', enabled: true }); setError(undefined); setSaved(false); setDeleting(undefined)
  }
  const blocked = busy || loading || error === 'conflict' || error === 'failed'
  return <section className={css.page} aria-labelledby={`${id}-title`}>
    <div className={css.content}>
      <header className={css.header}><div><h1 id={`${id}-title`}>{t('title')}</h1><p>{t('subtitle')}</p></div><Button variant="outline" onClick={back}>{t('back')}</Button></header>
      <div className={css.field}><label htmlFor={`${id}-scope`}>{t('scope')}</label><select id={`${id}-scope`} value={selected} disabled={busy || draft !== undefined} onChange={(event) => { setSelected(event.target.value); setDeleting(undefined); setError(undefined); setSaved(false) }}>
        <option value="personal">{t('personal')}</option>{workspaces.map(row => <option key={row.workspaceId} value={row.workspaceId}>{row.title}</option>)}
      </select><p>{t('scopeHelp')}</p></div>
      <div className={css.notice}><p>{t('historyHelp')}</p><p>{t('safetyHelp')}</p></div>
      {error === undefined ? null : <p role="alert" className={css.notice}>{t(`error.${error}`)}</p>}
      {saved ? <p role="status">{t('saved')}</p> : null}
      <div className={css.actions}><Button variant="primary" disabled={blocked || collection === undefined || draft !== undefined} onClick={() => { edit() }}>{t('create')}</Button><Button variant="outline" disabled={busy || loading || draft !== undefined} onClick={() => { setError(undefined); setSaved(false); setRefresh(value => value + 1) }}>{t('refresh')}</Button></div>
      {loading ? <p role="status" aria-busy="true">{t('loading')}</p> : null}
      {collection === undefined || loading ? null : <>
        <div className={css.actions}><p>{t(collection.enabled ? 'scopeOn' : 'scopeOff')}</p><Button variant="outline" disabled={blocked || draft !== undefined} onClick={() => { run(() => operations.setEnabled(scope, collection.revision, !collection.enabled)) }}>{t(collection.enabled ? 'disableScope' : 'enableScope')}</Button></div>
        <label className={css.choice}><input type="checkbox" checked={collection.extractionEnabled === true} disabled={blocked || draft !== undefined} onChange={(event) => { run(() => operations.setExtraction(scope, collection.revision, event.target.checked)) }} />{t('extraction')}</label>
        {draft === undefined ? <>
          {collection.entries.length === 0 ? <p>{t('empty')}</p> : null}
          <div className={css.grid}>{collection.entries.map(entry => <article key={entry.id} className={css.card}>
            <h2>{entry.topic}</h2>{entry.pending === true ? <p>{t('pending')}</p> : null}<p>{t('revision').replace('{revision}', String(entry.revision))}{entry.enabled ? '' : ` · ${t('disabled')}`}</p><p className={css.fact}>{entry.text}</p>
            <div className={css.actions}><Button variant="outline" disabled={blocked} onClick={() => { edit(entry) }}>{t('edit')}</Button><Button variant="outline" disabled={blocked} onClick={() => { run(() => operations.save(scope, collection.revision, { ...entry, enabled: !entry.enabled }, entry.id)) }}>{t(entry.pending === true ? 'confirm' : entry.enabled ? 'disable' : 'enable')}</Button><Button variant="outline" disabled={blocked} onClick={() => { setDeleting(entry); setSaved(false) }}>{t('remove')}</Button></div>
            {deleting?.id !== entry.id ? null : <div className={css.notice}><p>{t('confirmDelete')}</p><div className={css.actions}><Button variant="primary" disabled={blocked} onClick={() => { run(() => operations.remove(scope, collection.revision, entry.id)) }}>{t('remove')}</Button><Button variant="outline" disabled={busy} onClick={() => { setDeleting(undefined) }}>{t('cancel')}</Button></div></div>}
          </article>)}</div>
        </> : <form className={css.editor} onSubmit={(event) => {
          event.preventDefault()
          if (!blocked) run(() => operations.save(scope, collection.revision, draft, editing?.id))
        }}>
          <div className={css.field}><label htmlFor={`${id}-topic`}>{t('topic')}</label><input id={`${id}-topic`} value={draft.topic} disabled={busy} onChange={(event) => { setDraft({ ...draft, topic: event.target.value }) }} /><p>{t('topicHelp')}</p></div>
          <div className={css.field}><label htmlFor={`${id}-text`}>{t('text')}</label><textarea id={`${id}-text`} value={draft.text} disabled={busy} onChange={(event) => { setDraft({ ...draft, text: event.target.value }) }} /></div>
          <label className={css.choice}><input type="checkbox" checked={draft.enabled} disabled={busy} onChange={(event) => { setDraft({ ...draft, enabled: event.target.checked }) }} />{t('enabled')}</label>
          <div className={css.actions}><Button type="submit" variant="primary" disabled={blocked || !draft.topic.trim() || !draft.text.trim()}>{t('save')}</Button><Button type="button" variant="outline" disabled={busy} onClick={() => { setDraft(undefined); setEditing(undefined) }}>{t('cancel')}</Button></div>
        </form>}
      </>}
    </div>
  </section>
}
