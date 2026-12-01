/** Word working-copy controls in the existing file viewer. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { DocumentPreviewProps } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type { WordBookmarkId, WordLaunch } from '@deepseek-ai/dsh-document-edit/types'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { parseFileAddress } from '@deepseek-ai/dsh-util-workspace-path'
import { SlideTools } from './SlideTools.tsx'
import { WorkbookTools } from './WorkbookTools.tsx'
import { mountWord, type WordEngine } from './word-engine.ts'
import { acceptWord, captureWord, discardWord, type WordSelection } from './word-commands.ts'
import type { EditKey } from './locales.ts'
import css from './Editor.module.css'

type Props = DocumentPreviewProps & PropsLocale<'documentEdit'> & { api: Context['remote']['documentEdit'] }
type Review = WordSelection & { name: WordBookmarkId; after: string }

/**
 * Display the working copy associated with this Session file.
 * @param props Document viewer properties.
 * @returns The editor or a file access notice.
 */
export function WordEditor(props: Props & { workbook?: boolean; presentation?: boolean }): ReactNode {
  const file = parseFileAddress(props.resourceAddress)
  if (file?.scope !== 'session') return <p role="alert">{props.t(props.presentation ? 'slideUnavailable' : props.workbook ? 'sheetUnavailable' : 'wordUnavailable')}</p>
  return <WorkingCopy key={props.resourceAddress} {...props} session={file.sessionId as SessionId} path={file.path}/>
}

function WorkingCopy({ api, t, session, path, content, workbook, presentation }:
  Props & { workbook?: boolean; presentation?: boolean; session: SessionId; path: string }): ReactNode {
  const frame = useRef<HTMLIFrameElement>(null)
  const live = useRef<AbortController>()
  const info = useRef<WordLaunch>()
  const engine = useRef<WordEngine>()
  const pending = useRef(false)
  const connectedOnce = useRef(false)
  const latest = useRef(content)
  latest.current = content
  const [notice, setNotice] = useState<EditKey>('load')
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [review, setReview] = useState<Review>()
  const [instruction, setInstruction] = useState('')
  const [download, setDownload] = useState('')
  const [attempt, setAttempt] = useState(0)
  const revision = content.kind === 'renderer' ? content.revision : undefined
  useEffect(() => {
    const ctrl = new AbortController()
    live.current = ctrl
    const fail = (key: EditKey) => {
      if (ctrl.signal.aborted) return
      engine.current = undefined
      setReady(false); setNotice(key); setDownload('')
      if (latest.current.kind === 'renderer') latest.current.failed()
    }
    const open = async () => {
      const result = presentation ? await api.openPresentation(session, path, false, ctrl.signal)
        : workbook ? await api.openWorkbook(session, path, ctrl.signal) : await api.openWord(session, path, ctrl.signal)
      if (ctrl.signal.aborted) {
        if (result.ok) void api.abandonWord(session, result.value.key).catch(() => { /* Unused grants also expire on the Host. */ })
        return
      }
      if (!result.ok || !frame.current) { fail(!result.ok && result.error.code === 'document-edit/unsupported-presentation' ? 'slideUnsupported'
        : !result.ok && result.error.code === 'document-edit/unsupported-workbook' ? 'sheetUnsupported'
          : !result.ok && result.error.code === 'document-edit/read-only' ? 'denied' : presentation ? 'slideUnavailable' : workbook ? 'sheetUnavailable' : 'wordUnavailable'); return }
      info.current = result.value
      mountWord(frame.current, result.value, ctrl.signal, (connected) => {
        engine.current = connected; connectedOnce.current = true; setReady(true); setNotice(presentation ? 'slideReady' : workbook ? 'sheetReady' : 'wordReady')
        if (latest.current.kind === 'renderer') latest.current.loaded(result.value.version)
      }, () => { fail(presentation ? 'slideFailed' : workbook ? 'sheetFailed' : 'wordFailed') }, (url) => {
        void api.checkWord(session, result.value.key, ctrl.signal).then((checked) => {
          if (ctrl.signal.aborted) return
          if (!checked.ok) { fail('wordConflict'); return }
          setDownload(url); setNotice('wordExportReady')
        }).catch(() => { fail('wordFailed') })
      })
    }
    setNotice('load')
    void open().catch(() => { fail(presentation ? 'slideFailed' : workbook ? 'sheetFailed' : 'wordFailed') })
    return () => {
      ctrl.abort()
      if (info.current && !connectedOnce.current) {
        void api.abandonWord(session, info.current.key).catch(() => { /* Unused grants expire on the Host. */ })
      }
      engine.current = undefined; info.current = undefined; connectedOnce.current = false
    }
  }, [api, session, path, attempt, workbook, presentation])
  useEffect(() => {
    const launch = info.current
    const ctrl = live.current
    if (!launch || !ctrl || !engine.current) return
    void api.checkWord(session, launch.key, ctrl.signal).then((result) => {
      if (!ctrl.signal.aborted && !result.ok) { setNotice(presentation ? 'slideConflict' : workbook ? 'sheetConflict' : 'wordConflict'); setReady(false); setDownload('') }
    }).catch(() => { if (!ctrl.signal.aborted) { setReady(false); setNotice(presentation ? 'slideFailed' : workbook ? 'sheetFailed' : 'wordFailed') } })
  }, [revision, api, session, workbook, presentation])
  async function act(action: 'suggest' | 'accept' | 'reject' | 'export'): Promise<void> {
    const launch = info.current, connected = engine.current, ctrl = live.current
    if (!launch || !connected || !ctrl || pending.current || !ready) return
    pending.current = true; setBusy(true); setDownload('')
    try {
      const checked = await api.checkWord(session, launch.key, ctrl.signal)
      if (ctrl.signal.aborted) return
      if (!checked.ok) { setReady(false); setNotice('wordConflict'); return }
      if (action === 'suggest') {
        const name = ('DSH' + randomUUID().replaceAll('-', '')) as WordBookmarkId
        const selection = await connected.command({ name }, captureWord)
        if (!selection) { setNotice('wordSelect'); return }
        let kept = false
        try {
          const result = await api.suggestWord(
            session, launch.key, name, selection.before, selection.start, selection.end, instruction, ctrl.signal,
          )
          ctrl.signal.throwIfAborted()
          if (!result.ok) { setNotice(result.error.code === 'document-edit/conflict' ? 'wordConflict' : 'wordReviewFailed'); return }
          setReview({ ...selection, name, after: result.value }); kept = true
        } finally {
          if (!kept && live.current?.signal.aborted === false) await connected.command({ name }, discardWord)
        }
      } else if (action === 'export') {
        connected.download(); setNotice('wordExporting')
      } else if (review) {
        const decision = await api.decideWord(session, launch.key, review.name, action === 'accept', ctrl.signal)
        if (!decision.ok) { setNotice('wordConflict'); return }
        setReview(undefined)
        if (action === 'accept') {
          const applied = decision.value !== null && await connected.command({ ...review, after: decision.value }, acceptWord)
          if (!applied) {
            await connected.command({ name: review.name }, discardWord)
            setNotice('wordConflict')
            return
          }
        } else {
          await connected.command({ name: review.name }, discardWord)
        }
        setNotice('wordReady')
      }
    } catch { if (!ctrl.signal.aborted) setNotice('wordFailed') }
    finally { pending.current = false; if (!ctrl.signal.aborted) setBusy(false) }
  }
  return <section className={css.editor} aria-label={t(presentation ? 'slideTitle' : workbook ? 'sheetTitle' : 'wordTitle')}>
    <p role="status">{t(busy ? 'busy' : notice)}</p>
    {(notice === 'slideUnavailable' || (notice === 'slideFailed' && !connectedOnce.current) || notice === 'wordUnavailable' || notice === 'sheetUnavailable' || (notice === 'sheetFailed' && !connectedOnce.current) || (notice === 'wordFailed' && !connectedOnce.current)) && <div className={css.tools}><button onClick={() => { setAttempt(n => n + 1) }}>{t('wordRetry')}</button></div>}
    <iframe ref={frame} title={t(presentation ? 'slideTitle' : workbook ? 'sheetTitle' : 'wordTitle')} className={css.wordFrame} hidden={!ready && !connectedOnce.current}/>
    {ready && workbook && info.current && engine.current && live.current &&
      <WorkbookTools t={t} session={session} launch={info.current} engine={engine.current} api={api} signal={live.current.signal}/>}
    {ready && presentation && info.current && engine.current && live.current &&
      <SlideTools t={t} session={session} path={path} launch={info.current}
        engine={engine.current} api={api} signal={live.current.signal}/>}
    {ready && !workbook && !presentation && <>
      <label>{t('instruction')}<input value={instruction} onChange={(event) => { setInstruction(event.target.value) }}/></label>
      {review && <section className={css.review}><h3>{t('original')}</h3><pre><del>{review.before}</del></pre>
        <h3>{t('replacement')}</h3><pre><ins>{review.after}</ins></pre></section>}
      <div className={css.tools}>{review ? <>
        <button disabled={busy} onClick={() => void act('accept')}>{t('accept')}</button>
        <button disabled={busy} onClick={() => void act('reject')}>{t('reject')}</button>
      </> : <button disabled={busy || !instruction.trim()} onClick={() => void act('suggest')}>{t('suggest')}</button>}
      <button disabled={busy || !!review} onClick={() => void act('export')}>{t('wordExport')}</button>
      {download && <a href={download} download rel="noreferrer noopener" target="_blank">{t('wordDownload')}</a>}
      </div>
    </>}
  </section>
}
