/** Accounts, authorization progress and explicit recovery of uncertain writes. */
import { useEffect, useId, useRef, useState } from 'react'
import { Button, IconLinkOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ConnectorFailure, ConnectorId, ConnectorView } from '@deepseek-ai/dsh-connector/types'
import type { ConnectionOperations, ConnectionResult } from './operations.ts'
import type {} from './index.ts'
import css from './Connectors.module.css'

/** Plugin-owned operations and navigation. */
export interface ConnectionFace { operations: ConnectionOperations; back: () => void; mcp: () => void }
/** Navigation glyph.
 * @returns Shared connection icon.
 */
export function ConnectionIcon() { return <IconLinkOutlineRegular size={20} /> }
/** Display public metadata and retain failures until an explicit subsequent operation.
 * @param props Localized operations and navigation.
 * @returns Account management page.
 */
export function Connections({ operations, back, mcp, t }: ConnectionFace & PropsLocale<'connectors'>) {
  const [rows, setRows] = useState<ConnectorView[]>()
  const [error, setError] = useState<ConnectorFailure>()
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<ConnectorId>()
  const pending = useRef(false); const alive = useRef(true); const id = useId()
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => operations.subscribe(() => { setRevision(value => value + 1) }), [operations])
  useEffect(() => {
    let current = true
    void operations.list().then((result) => { if (!current) return; if (result.ok) setRows(result.value); else setError(result.error) })
    return () => { current = false }
  }, [operations, revision])
  const run = <T,>(operation: () => Promise<ConnectionResult<T>>) => {
    if (pending.current) return
    pending.current = true; setBusy(true); setError(undefined)
    void operation().then((result) => {
      if (!alive.current) return
      if (!result.ok) setError(result.error)
      else setConfirm(undefined)
      setRevision(value => value + 1)
    })
      .finally(() => { pending.current = false; if (alive.current) setBusy(false) })
  }
  return <section className={css.page} aria-labelledby={`${id}-title`}><div className={css.content}>
    <header className={css.header}><div><h1 id={`${id}-title`}>{t('title')}</h1><p>{t('subtitle')}</p></div><Button variant="outline" onClick={back}>{t('back')}</Button></header>
    <div className={css.actions}><Button variant="outline" disabled={busy} onClick={() => { setError(undefined); setRevision(value => value + 1) }}>{t('reload')}</Button><Button variant="outline" onClick={mcp}>{t('mcp')}</Button></div><p>{t('mcpHelp')}</p>
    {error === undefined ? null : <p role="alert" className={css.notice}>{t(`error.${error}`)}</p>}
    {rows === undefined && error === undefined ? <div className={css.skeleton} aria-busy="true" /> : null}
    {rows?.length === 0 ? <p>{t('empty')}</p> : null}
    <div className={css.grid}>{rows?.map(row => <article className={css.card} key={row.id}>
      <h2>{row.title}</h2><p>{t(`status.${row.status}`)}</p>
      {row.identity === undefined ? null : <><p>{t('account')}: {row.identity.label}</p><p>{t('scopes')}: {row.identity.scopes.join(', ')}</p></>}
      {row.operations.length === 0 ? null : <details><summary>{t('tools')}</summary><ul>{row.operations.map(action => <li key={action.name}>{action.name} · {t(action.write ? 'write' : 'read')}</li>)}</ul></details>}
      {row.authorization === undefined || row.authorization.phase === 'authorized' ? null : <p role="status">{t(`phase.${row.authorization.phase}`)}</p>}
      {row.authorization?.failure === undefined ? null : <p role="alert">{t(`error.${row.authorization.failure}`)}</p>}
      {row.authorization?.phase === 'waiting' ? <div className={css.actions}>{row.authorization.url === undefined ? null : <a href={row.authorization.url} target="_blank" rel="noreferrer">{t('open')}</a>}<Button variant="outline" disabled={busy} onClick={() => { run(() => operations.cancel(row.id)) }}>{t('cancel')}</Button></div> : null}
      {row.revocationPending ? <p role="alert">{t('revocationPending')}</p> : null}
      <div className={css.actions}>
        <Button variant="outline" disabled={busy || row.status === 'unavailable'} onClick={() => { run(() => operations.enable(row.id, !row.enabled)) }}>{t(row.enabled ? 'disable' : 'enable')}</Button>
        <Button variant="primary" disabled={busy || !row.enabled || row.revocationPending || row.status === 'unavailable' || row.authorization?.phase === 'waiting'} onClick={() => { run(() => operations.connect(row.id)) }}>{t('connect')}</Button>
        <Button variant="outline" disabled={busy || !row.enabled || row.status === 'revoked' || row.status === 'unavailable' || row.identity === undefined} onClick={() => { run(() => operations.refresh(row.id)) }}>{t('refresh')}</Button>
        <Button variant="outline" disabled={busy || row.status === 'unavailable' || row.identity === undefined} onClick={() => { setConfirm(row.id) }}>{t('revoke')}</Button>
      </div>
      {confirm !== row.id ? null : <div className={css.notice}><p>{t('revokeHelp')}</p><div className={css.actions}><Button variant="outline" disabled={busy} onClick={() => { run(() => operations.revoke(row.id)) }}>{t('confirm')}</Button><Button variant="outline" onClick={() => { setConfirm(undefined) }}>{t('keep')}</Button></div></div>}
      {row.pending.map(receipt => <div className={css.notice} key={receipt.id}><h2>{t('pending')}</h2><p>{receipt.operation}</p><p>{t('pendingHelp')}</p><Button variant="outline" disabled={busy || row.status !== 'ready'} onClick={() => { run(() => operations.reconcile(receipt.id)) }}>{t('check')}</Button></div>)}
    </article>)}</div>
  </div></section>
}
