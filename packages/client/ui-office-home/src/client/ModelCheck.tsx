/** Saved-route verification with model metadata and a visible ordinary task. */
import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelCatalog } from '@deepseek-ai/dsh-api-session-controller/types'
import type { ModelCheckOperations } from './model-check.ts'
import css from './ModelCheck.module.css'

/** Operations bound once by the office plugin, without exposing its services to the component. */
export interface ModelCheckFace {
  /** Saved-provider catalog and recorded test task operations. */
  checks: ModelCheckOperations
  /** Open the created task and dismiss this settings page. */
  openCheck: (sessionId: SessionId) => void
}

/**
 * Show declared capabilities and start a real, recorded connection check.
 * @param props - callbacks and localized office copy.
 * @returns the Models settings footer, including retryable load/preparation failures.
 */
export function ModelCheck({ checks, openCheck, t }: ModelCheckFace & PropsLocale<'officeHome'>) {
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null)
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const [failure, setFailure] = useState<'catalog' | 'create' | 'selection' | 'submission' | null>(null)
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [retained, setRetained] = useState<SessionId | undefined>(undefined)
  const alive = useRef(true)
  const id = useId()
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => {
    let current = true
    setLoading(true)
    setFailure(null)
    void checks.catalog().then((value) => {
      if (!current) return
      setCatalog(value)
      if (value === null) setFailure('catalog')
    }, () => { if (current) { setCatalog(null); setFailure('catalog') } }).finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [checks, revision])
  const models = catalog?.groups.flatMap(group => group.models.map(model => ({
    group, model, key: JSON.stringify([group.id, model.id]),
  }))) ?? []
  const choice = models.find(model => model.key === selected)
    ?? models.find(({ group, model }) => group.id === catalog?.default.provider && model.id === catalog.default.model)
    ?? models[0]
  const start = (): void => {
    if (choice === undefined || busy) return
    setBusy(true)
    setFailure(null)
    setRetained(undefined)
    void checks.start({ provider: choice.group.id, model: choice.model.id }, t('check.prompt')).then((result) => {
      if (!alive.current) return
      if (result.kind === 'started') openCheck(result.sessionId)
      else { setFailure(result.failure); setRetained(result.sessionId) }
    }, () => { if (alive.current) setFailure('submission') }).finally(() => { if (alive.current) setBusy(false) })
  }
  return <section className={css['check']} aria-labelledby={id}>
    <h3 id={id}>{t('check.title')}</h3>
    <p>{t('check.help')}</p>
    {loading ? <p role="status">{t('check.loading')}</p> : <>
      {models.length === 0 ? <p>{t('check.empty')}</p> : <>
        <label htmlFor={`${id}-model`}>{t('check.model')}</label>
        <select id={`${id}-model`} value={choice?.key} disabled={busy} onChange={(event) => { setSelected(event.target.value); setFailure(null) }}>
          {models.map(({ group, model, key }) => <option key={key} value={key}>{group.name} · {model.name}</option>)}
        </select>
        <p>{choice?.model.inputModalities === undefined ? t('check.imagesUnknown') : choice.model.inputModalities.includes('image') ? t('check.imagesYes') : t('check.imagesNo')}</p>
        <p>{choice?.model.contextWindow === undefined ? t('check.contextUnknown') : t('check.context').replace('{tokens}', String(choice.model.contextWindow))}</p>
        <p>{t('check.toolsUnknown')}</p>
      </>}
      {catalog?.failures.length ? <p role="status">{t('check.partial')}</p> : null}
      <div className={css['actions']}>
        <Button variant="primary" disabled={busy || choice === undefined} onClick={start}>{t(busy ? 'check.starting' : 'check.start')}</Button>
        <Button variant="outline" disabled={busy} onClick={() => { setRevision(value => value + 1) }}>{t('check.refresh')}</Button>
      </div>
    </>}
    {failure === null ? null : <p role="alert">{t(`check.failure.${failure}`)}</p>}
    {retained === undefined ? null : <Button variant="outline" onClick={() => { openCheck(retained) }}>{t('check.open')}</Button>}
  </section>
}
