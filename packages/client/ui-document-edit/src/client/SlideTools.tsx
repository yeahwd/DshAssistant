/** Owner review controls and disposable native slide preview. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { SlidePatch, WordBookmarkId, WordLaunch } from '@deepseek-ai/dsh-document-edit/types'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { mountWord, type WordEngine } from './word-engine.ts'
import { slideCommand, type SlideCapture, type SlideUndo } from './slide-command.ts'
import type { EditKey } from './locales.ts'
import css from './Editor.module.css'

type Props = PropsLocale<'documentEdit'> & {
  api: Context['remote']['documentEdit']
  session: SessionId
  launch: WordLaunch
  engine: WordEngine
  signal: AbortSignal
  path: string
}
type Review = { name: WordBookmarkId; capture: SlideCapture; edits: SlidePatch[] }

function Preview({ api, session, launch, path, review, report, t }:
  Pick<Props, 'api' | 'session' | 'launch' | 'path' | 't'> & { review: Review; report: (ready: boolean) => void }): ReactNode {
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    const controller = new AbortController(), { signal } = controller
    let key: WordLaunch['key'] | undefined
    const failed = () => { if (!signal.aborted) report(false) }
    async function open(): Promise<void> {
      const result = await api.openPresentation(session, path, true, signal)
      if (!result.ok) { failed(); return }
      key = result.value.key
      if (signal.aborted) { await api.abandonWord(session, key); return }
      if (!frame.current || result.value.version !== launch.version) { failed(); return }
      mountWord(frame.current, result.value, signal, (connected) => {
        void connected.command({ action: 'preview', capture: review.capture, edits: review.edits }, slideCommand).then((r) => {
          if (r.kind !== 'previewed') { failed(); return }
          requestAnimationFrame(() => { if (!signal.aborted) report(true) })
        }).catch(failed)
      }, failed, failed)
    }
    void open().catch(failed)
    return () => {
      controller.abort()
      if (key) void api.abandonWord(session, key).catch(() => { /* Disposable grants also expire on the server. */ })
    }
  }, [api, session, launch.version, path, review, report])
  return <div ref={(node) => { node?.setAttribute('inert', '') }}>
    <iframe ref={frame} tabIndex={-1} title={t('slidePreview')} className={css.slidePreview}/>
  </div>
}

/**
 * Preview selected changes and reverse only the approved drawing properties.
 * @param props Authorized primary editor and Session.
 * @returns The selection review and confirmed-download controls.
 */
export function SlideTools({ api, session, launch, engine, signal, path, t }: Props): ReactNode {
  const [instruction, setInstruction] = useState('')
  const [review, setReview] = useState<Review>()
  const [previewed, setPreviewed] = useState(false), [checked, setChecked] = useState(false)
  const [undo, setUndo] = useState<{ slide: number; changes: SlideUndo[] }>()
  const [notice, setNotice] = useState<EditKey>(), [busy, setBusy] = useState(false), [uncertain, setUncertain] = useState(false)
  const [download, setDownload] = useState('')
  const running = useRef(false)
  const report = useCallback((ready: boolean) => {
    setPreviewed(ready); setChecked(false); setNotice(ready ? 'slideReviewLayout' : 'slidePreviewFailed')
  }, [])
  async function run(action: () => Promise<void>): Promise<void> {
    if (running.current || uncertain) return
    running.current = true; setBusy(true); setNotice(undefined); setDownload('')
    try {
      if (!(await api.checkWord(session, launch.key, signal)).ok) { setNotice('slideConflict'); return }
      signal.throwIfAborted()
      await action()
    } catch { if (!signal.aborted) setNotice('slideFailed') }
    finally { running.current = false; if (!signal.aborted) setBusy(false) }
  }
  async function suggest(): Promise<void> {
    const limits = launch.slideLimits
    if (!limits) { setNotice('slideFailed'); return }
    const found = await engine.command({ action: 'capture', maxElements: limits.elements, maxBytes: limits.bytes }, slideCommand)
    if (found.kind !== 'captured') { setNotice('slideSelect'); return }
    const name = ('DSHP' + randomUUID().replaceAll('-', '')) as WordBookmarkId
    const result = await api.suggestSlide(session, launch.key, name, JSON.stringify(found.capture.selected), instruction, signal)
    signal.throwIfAborted()
    if (!result.ok) { setNotice(result.error.code === 'document-edit/conflict' ? 'slideConflict' : 'slideRejected'); return }
    setPreviewed(false); setChecked(false); setNotice('slideRendering')
    setReview({ name, capture: found.capture, edits: JSON.parse(result.value) as SlidePatch[] })
  }
  async function mutate(action: 'accept' | 'undo'): Promise<void> {
    try {
      let result
      if (action === 'accept' && review && previewed && checked) {
        const consent = await api.decideWord(session, launch.key, review.name, true, signal)
        if (!consent.ok || consent.value !== JSON.stringify(review.edits)) { setNotice('slideConflict'); return }
        setReview(undefined)
        result = await engine.command({ action, capture: review.capture, edits: review.edits }, slideCommand)
        if (result.kind === 'applied') {
          setUndo({ slide: review.capture.selected.slide, changes: result.changes }); setNotice('slideApplied'); return
        }
      } else if (action === 'undo' && undo) {
        result = await engine.command({ action, slide: undo.slide, changes: undo.changes }, slideCommand)
        if (result.kind === 'restored') { setUndo(undefined); setNotice('slideRestored'); return }
      } else return
      if (result.kind === 'conflict' || result.kind === 'unsupported') { setNotice('slideConflict'); return }
    } catch { /* The editor may already have received the mutation. */ }
    setUncertain(true); setNotice('slideUncertain')
  }
  const slideFields = { text: t('slideText'), x: t('slideX'), y: t('slideY'), width: t('slideWidth'),
    height: t('slideHeight'), flipH: t('slideFlip'), accent: t('slideAccent') }
  const locked = busy || uncertain
  return <>
    <label>{t('slideInstruction')}<input value={instruction} onChange={(event) => { setInstruction(event.target.value) }}/></label>
    {review && <section className={css.review}>
      <h3>{t('slidePreview')} · {review.capture.selected.slide + 1}</h3>
      <Preview {...{ api, session, launch, path, t, review, report }}/>
      <ul>{review.edits.map(patch => <li key={patch.id}>{t('slideObject')} {patch.id} · {Object.entries(patch)
        .filter(([k]) => k !== 'id').map(([k, v]) => slideFields[k as keyof typeof slideFields] + ' ' + String(v)).join(' · ')}</li>)}</ul>
      <label className={css.layoutCheck}><input type="checkbox" disabled={!previewed || locked} checked={checked}
        onChange={(event) => { setChecked(event.target.checked) }}/>{t('slideLayoutChecked')}</label>
    </section>}
    <div className={css.tools}>
      {review ? <>
        <button disabled={locked || !checked || !previewed} onClick={() => { void run(() => mutate('accept')) }}>{t('accept')}</button>
        <button disabled={locked} onClick={() => { void run(async () => {
          const result = await api.decideWord(session, launch.key, review.name, false, signal)
          setReview(undefined); setNotice(result.ok ? undefined : 'slideConflict')
        }) }}>{t('reject')}</button>
      </> : <button disabled={locked || !instruction.trim()} onClick={() => { void run(suggest) }}>{t('slideSuggest')}</button>}
      <button disabled={locked || !undo || !!review} onClick={() => { void run(() => mutate('undo')) }}>{t('slideUndo')}</button>
      <button disabled={locked || !!review} onClick={() => { void run(async () => {
        const result = await api.slideExport(session, launch.key, signal)
        if (!result.ok) setNotice('slideFailed')
        else if (!result.value) setNotice('sheetAwaitSave')
        else setDownload(result.value)
      }) }}>{t('sheetExport')}</button>
      {download && <a download href={download} rel="noreferrer">{t('slideDownload')}</a>}
    </div>
    <p role="status">{busy ? t('busy') : notice ? t(notice) : ''}</p>
  </>
}
