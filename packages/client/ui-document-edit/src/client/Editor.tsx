/** Markdown editing with explicit file and draft versions. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { DocumentPreviewProps } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type { RemoteResult, SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { Context } from '@deepseek-ai/cordis'
import { parseFileAddress } from '@deepseek-ai/dsh-util-workspace-path'
import type { EditSnapshot } from '@deepseek-ai/dsh-document-edit/types'
import type { EditKey } from './locales.ts'
import { readDraft, storeDraft } from './draft.ts'
import css from './Editor.module.css'

type Props = DocumentPreviewProps & PropsLocale<'documentEdit'> & { api: Context['remote']['documentEdit'] }
type FileProps = Props & { session: SessionId; path: string }
type View = { base: EditSnapshot; draft: string; disk?: EditSnapshot }

/**
 * Display the editor for the addressed Session file.
 * @param props File renderer and review actions.
 * @returns An editor keyed to the addressed Session file.
 */
export function Editor(props: Props): ReactNode {
  const file = parseFileAddress(props.resourceAddress)
  if (file?.scope !== 'session') return <p role="alert">{props.t('failed')}</p>
  return <FileEditor key={props.resourceAddress} {...props} session={file.sessionId as SessionId} path={file.path}/>
}

function FileEditor({ api, session, path, t, content, resourceAddress }: FileProps): ReactNode {
  const [view, setView] = useState<View>()
  const [notice, setNotice] = useState<EditKey>()
  const [instruction, setInstruction] = useState('')
  const [selection, setSelection] = useState<readonly [number, number]>([0, 0])
  const [busy, setBusy] = useState(false)
  const active = useRef<AbortController>()
  const stored = useRef(view)
  stored.current = view
  const request = useRef(content)
  request.current = content
  const revision = content.kind === 'renderer' ? content.revision : undefined

  async function run(call: (signal: AbortSignal) => Promise<RemoteResult<EditSnapshot>>, read: boolean): Promise<void> {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setNotice(undefined)
    try {
      const result = await call(controller.signal)
      if (controller.signal.aborted) return
      if (!result.ok) {
        const code = result.error.code
        setNotice(code === 'document-edit/conflict' || code === 'document-edit/review-changed' ? 'conflict'
          : code === 'document-edit/read-only' ? 'denied' : code === 'document-edit/written-history-uncertain' ? 'uncertain' : 'failed')
        if (read && request.current.kind === 'renderer') request.current.failed()
        return
      }
      const disk = result.value
      const previous = stored.current
      const recovered = read && previous === undefined ? readDraft(resourceAddress) : undefined
      if (recovered && recovered.text !== disk.text) {
        const changed = recovered.version !== disk.version
        setView({ base: { ...disk, version: recovered.version }, draft: recovered.text, ...(changed ? { disk } : {}) })
        if (changed) setNotice('conflict')
      } else if (read && previous && previous.draft !== previous.base.text) {
        if (previous.base.version !== disk.version) {
          setView({ ...previous, disk })
          setNotice('conflict')
        }
      } else {
        storeDraft(resourceAddress, null)
        setView({ base: disk, draft: disk.text })
        if (disk.proposal && disk.proposal.version !== disk.version) setNotice('conflict')
      }
      if (request.current.kind === 'renderer') request.current.loaded(disk.version)
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError' && controller.signal.aborted) return
      if (!controller.signal.aborted) { setNotice('failed'); if (read && request.current.kind === 'renderer') request.current.failed() }
    } finally {
      if (active.current === controller) { active.current = undefined; if (!controller.signal.aborted) setBusy(false) }
    }
  }
  const reload = () => run(signal => api.open(session, path, signal), true)
  useEffect(() => { if (revision !== undefined) void reload() }, [revision])
  useEffect(() => () => { active.current?.abort(); active.current = undefined }, [])
  const dirty = view !== undefined && view.draft !== view.base.text
  const proposal = view?.base.proposal
  const locked = busy || !!view?.disk
  return <section className={css.editor} aria-label={t('title')}>
    <div className={css.tools}>
      <button disabled={!dirty || locked} onClick={() => view && void run(s => api.save(session, path, view.base.version, view.draft, s), false)}>{t('save')}</button>
      <button disabled={busy} onClick={() => void reload()}>{t('reload')}</button>
      <button disabled={locked || dirty || !view?.base.canUndo} onClick={() => view && void run(s => api.restore(session, path, view.base.version, false, s), false)}>{t('undo')}</button>
      <button disabled={locked || dirty || !view?.base.canRedo} onClick={() => view && void run(s => api.restore(session, path, view.base.version, true, s), false)}>{t('redo')}</button>
    </div>
    <p role="status">{busy ? t('busy') : notice ? t(notice) : view ? t(dirty ? 'dirty' : proposal ? 'review' : 'saved') : t('load')}</p>
    {view && <>
      <textarea aria-label={t('document')} className={css.text} value={view.draft} readOnly={busy}
        onChange={(event) => {
          const draft = event.target.value
          if (!storeDraft(resourceAddress, draft === view.base.text ? null : { version: view.base.version, text: draft })) setNotice('memoryOnly')
          setView({ ...view, draft })
        }}
        onBlur={(event) =>{  setSelection([event.currentTarget.selectionStart, event.currentTarget.selectionEnd]) }}
        onSelect={(event) =>{  setSelection([event.currentTarget.selectionStart, event.currentTarget.selectionEnd]) }}/>
      {view.disk && <section><h3>{t('disk')}</h3><pre>{view.disk.text}</pre>
        <button onClick={() => { if (view.disk) { storeDraft(resourceAddress, null); setView({ base: view.disk, draft: view.disk.text }); setNotice(undefined) } }}>{t('discard')}</button></section>}
      {proposal && <section className={css.review}>
        <h3>{t('original')}</h3><pre><del>{proposal.before}</del></pre>
        <h3>{t('replacement')}</h3><pre><ins>{proposal.after}</ins></pre>
        <div className={css.tools}>
          <button disabled={locked || dirty || proposal.version !== view.base.version} onClick={() => void run(s => api.decide(session, path, proposal.id, true, s), false)}>{t('accept')}</button>
          <button disabled={busy || dirty} onClick={() => void run(s => api.decide(session, path, proposal.id, false, s), false)}>{t('reject')}</button>
        </div></section>}
      <label>{t('instruction')}<input value={instruction} onChange={(event) =>{  setInstruction(event.target.value) }}/></label>
      <div className={css.tools}><button disabled={locked || dirty || !!proposal || selection[0] >= selection[1] || !instruction.trim()}
        onClick={() => void run(s => api.suggest(session, path, view.base.version, selection[0], selection[1], instruction, s), false)}>{t('suggest')}</button>
      {dirty || selection[0] === selection[1] ? <small>{t('select')}</small> : null}</div>
    </>}
  </section>
}
