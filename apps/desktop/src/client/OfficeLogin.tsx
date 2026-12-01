/** Workplace credentials are submitted only through the private native window. */
import { useState, type FormEvent } from 'react'
import type { OfficeLoginApi } from '../welcome-api.ts'

/** @param props.api Private native sign-in actions and deployment name. @returns The organization sign-in form. */
export function OfficeLogin({ api }: { api: OfficeLoginApi }) {
  const { messages: m } = api
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(api.verificationLost ? m.officeUnavailable : '')
  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const fields = new FormData(form)
    const user = fields.get('user')
    const password = fields.get('password')
    if (typeof user !== 'string' || typeof password !== 'string') return
    setBusy(true); setError('')
    try {
      const result = await api.signIn(user.trim(), password)
      if (result === 'accepted') { form.reset(); return }
      setError(result === 'denied' ? m.officeDenied : m.officeUnavailable)
    } catch { setError(m.officeUnavailable) }
    setBusy(false)
  }
  return <><div className="titlebar" /><main className="office-login">
    <header><h1>{m.officeLogin}</h1><p>{api.origin}</p></header>
    <form aria-busy={busy} onSubmit={(event) => { void submit(event) }}>
      <label>{m.officeUsername}<input name="user" autoComplete="username" autoFocus required maxLength={64} readOnly={busy} /></label>
      <label>{m.officePassword}<input name="password" type="password" autoComplete="current-password" required maxLength={1024} readOnly={busy} /></label>
      <p className="key-error" role="alert">{error}</p>
      <button className="primary" disabled={busy}>{busy ? m.officeOpening : m.welcomeSignIn}</button>
    </form>
  </main></>
}
