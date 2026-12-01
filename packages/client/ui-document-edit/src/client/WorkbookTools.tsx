/** Spreadsheet operations for one connected, owner-authorized working copy. */
import { useRef, useState, type ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { WordBookmarkId, WordLaunch, WorkbookSelection, WorkbookValue } from '@deepseek-ai/dsh-document-edit/types'
import type { WordEngine } from './word-engine.ts'
import { workbookCommand, type WorkbookAction } from './workbook-command.ts'
import type { EditKey } from './locales.ts'
import css from './Editor.module.css'

type Props = PropsLocale<'documentEdit'> & {
  api: Context['remote']['documentEdit']
  session: SessionId
  launch: WordLaunch
  engine: WordEngine
  signal: AbortSignal
}
type Review = { name: WordBookmarkId; before: WorkbookSelection; values: WorkbookValue[][] }
type Undo = { name: WordBookmarkId; before: WorkbookSelection; after: WorkbookSelection }
const inputs = (region: WorkbookSelection) =>
  region.cells.map(row => row.map(cell => cell.formula ? { formula: cell.formula } : cell.value))
const display = (value: WorkbookValue) => typeof value === 'object' ? value.formula : JSON.stringify(value)

function cellAddress(range: string, r: number, c: number): string {
  const start = /^\$?([A-Z]+)\$?(\d+)/.exec(range)
  if (!start?.[1]) return range
  let column = Array.from(start[1]).reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) + c
  let label = ''
  while (column > 0) { column--; label = String.fromCharCode(65 + column % 26) + label; column = Math.floor(column / 26) }
  return label + String(Number(start[2]) + r)
}

/**
 * Review changes by worksheet and address and download a confirmed XLSX copy.
 * @param props Owner Session and connected editor.
 * @returns Workbook controls.
 */
export function WorkbookTools({ api, session, launch, engine, signal, t }: Props): ReactNode {
  const [notice, setNotice] = useState<EditKey>()
  const [instruction, setInstruction] = useState('')
  const [review, setReview] = useState<Review>()
  const [undo, setUndo] = useState<Undo>()
  const [charts, setCharts] = useState<{ sheet: string; names: string[] }>()
  const [download, setDownload] = useState('')
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const pending = useRef(false)
  const maxCells = launch.maxRangeCells ?? 0
  const command = (data: WorkbookAction) => engine.command(data, workbookCommand)

  async function run(action: () => Promise<void>): Promise<void> {
    if (pending.current || uncertain) return
    pending.current = true; setBusy(true); setNotice(undefined); setDownload('')
    try {
      signal.throwIfAborted()
      if (!(await api.checkWord(session, launch.key, signal)).ok) { setNotice('sheetConflict'); return }
      signal.throwIfAborted()
      await action()
    } catch { if (!signal.aborted) setNotice('sheetFailed') }
    finally { pending.current = false; if (!signal.aborted) setBusy(false) }
  }

  async function suggest(): Promise<void> {
    const name = ('DSHR' + randomUUID().replaceAll('-', '')) as WordBookmarkId
    const captured = await command({ action: 'capture', name, maxCells })
    if (captured.kind !== 'selection') { setNotice('sheetSelect'); return }
    let keep = false
    try {
      const result = await api.suggestWorkbook(session, launch.key, name, JSON.stringify(captured.selection), instruction, signal)
      signal.throwIfAborted()
      if (!result.ok) { setNotice(result.error.code === 'document-edit/conflict' ? 'sheetConflict' : 'sheetRejected'); return }
      const values = JSON.parse(result.value) as WorkbookValue[][]
      setReview({ name, before: captured.selection, values })
      keep = true
    } finally { if (!keep && !signal.aborted) await command({ action: 'release', name }) }
  }

  async function write(name: WordBookmarkId, expected: WorkbookSelection, values: WorkbookValue[][]):
  Promise<WorkbookSelection | undefined> {
    try {
      const outcome = await command({ action: 'write', name, expected, values, maxCells })
      if (outcome.kind === 'selection') return outcome.selection
      if (outcome.kind === 'conflict' || outcome.kind === 'unsupported') { setNotice('sheetConflict'); return }
    } catch { /* The command may have reached the editor before the connection failed. */ }
    setUncertain(true); setNotice('sheetUncertain')
  }

  async function decide(accept: boolean): Promise<void> {
    if (!review) return
    const decision = await api.decideWord(session, launch.key, review.name, accept, signal)
    if (!decision.ok) { setNotice('sheetConflict'); return }
    setReview(undefined)
    if (accept && decision.value !== null) {
      const after = await write(review.name, review.before, JSON.parse(decision.value) as WorkbookValue[][])
      if (after) {
        setUndo({ name: review.name, before: review.before, after })
        setNotice('sheetApplied')
        if (undo) await command({ action: 'release', name: undo.name })
        return
      }
    }
    await command({ action: 'release', name: review.name })
  }

  async function restore(): Promise<void> {
    if (!undo) return
    const restored = await write(undo.name, undo.after, inputs(undo.before))
    if (restored && JSON.stringify(restored.cells) !== JSON.stringify(undo.before.cells)) {
      setUncertain(true); setNotice('sheetUncertain'); return
    }
    if (restored) {
      await command({ action: 'release', name: undo.name }); setUndo(undefined); setNotice('sheetRestored')
    }
  }
  const locked = busy || uncertain
  return <>
    <label>{t('sheetInstruction')}<input value={instruction} onChange={(event) => { setInstruction(event.target.value) }}/></label>
    {review && <section className={css.review}>
      <h3>{review.before.sheet} · {review.before.address}</h3>
      <div className={css.sheetGrid}><table><thead><tr><th>{t('sheetCell')}</th><th>{t('sheetBefore')}</th><th>{t('sheetAfter')}</th></tr></thead>
        <tbody>{review.values.flatMap((row, r) => row.map((value, c) => {
          const cell = review.before.cells[r]?.[c]
          return <tr key={cellAddress(review.before.address, r, c)}><th scope="row">{cellAddress(review.before.address, r, c)}</th><td>{cell?.formula ?? JSON.stringify(cell?.value)}</td><td>{display(value)}</td></tr>
        }))}</tbody></table></div>
    </section>}
    {undo && !review && <div className={css.sheetGrid}><table>
      <caption>{undo.after.sheet} · {undo.after.address}</caption>
      <thead><tr><th>{t('sheetCell')}</th><th>{t('sheetValue')}</th></tr></thead>
      <tbody>{undo.after.cells.flatMap((row, r) => row.map((cell, c) =>
        <tr key={cellAddress(undo.after.address, r, c)}><th scope="row">{cellAddress(undo.after.address, r, c)}</th><td>{String(cell.value)}</td></tr>))}</tbody>
    </table></div>}
    <div className={css.tools}>
      {review ? <>
        <button disabled={locked} onClick={() => { void run(() => decide(true)) }}>{t('accept')}</button>
        <button disabled={locked} onClick={() => { void run(() => decide(false)) }}>{t('reject')}</button>
      </> : <button disabled={locked || !instruction.trim()} onClick={() => { void run(suggest) }}>{t('sheetSuggest')}</button>}
      <button disabled={locked || !undo || !!review} onClick={() => { void run(restore) }}>{t('sheetUndo')}</button>
      <button disabled={locked} onClick={() => { void run(async () => {
        const result = await command({ action: 'charts' })
        if (result.kind === 'charts') { setCharts(result); if (!result.names.length) setNotice('sheetNoCharts') }
      }) }}>{t('sheetCharts')}</button>
      {charts?.names.map((chart, index) => <button key={index} disabled={locked} onClick={() => { void run(async () => {
        const result = await command({ action: 'select-chart', sheet: charts.sheet, chart })
        if (result.kind !== 'done') setNotice('sheetConflict')
      }) }}>{chart}</button>)}
      <button disabled={locked || !!review} onClick={() => { void run(async () => {
        const result = await api.workbookExport(session, launch.key, signal)
        if (!result.ok) setNotice('sheetFailed')
        else if (!result.value) setNotice('sheetAwaitSave')
        else setDownload(result.value)
      }) }}>{t('sheetExport')}</button>
      {download && <a href={download} download rel="noreferrer">{t('sheetDownload')}</a>}
    </div>
    <p role="status">{busy ? t('busy') : notice ? t(notice) : ''}</p>
  </>
}
