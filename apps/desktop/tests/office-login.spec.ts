/** Private sign-in keeps the session bound to the issuing workplace. */
import { expect, it } from 'vitest'
import { officeOrigin, officeSignIn } from '../src/office-login.ts'

it('requires HTTPS or a loopback origin and rejects embedded credentials', async () => {
  expect(await officeOrigin('', 'http://127.0.0.1:17826/')).toBe('http://127.0.0.1:17826')
  for (const value of ['http://intranet', 'https://a:b@work.example', 'https://work.example/login', 'file:///tmp/test']) {
    await expect(officeOrigin('', value)).rejects.toThrow()
  }
})

it('uses the private login, checks membership and closes the same session', async () => {
  const calls: string[] = []
  const token = 'a'.repeat(64)
  let active = true
  let role = 'admin'
  const account = await officeSignIn('https://group.example', 'mei', 'a password', async (input, init) => {
    if (typeof input !== 'string') throw new Error('Expected a private workplace URL')
    const path = input.replace('https://group.example', '')
    calls.push(path)
    expect(init?.redirect).toBe('error')
    if (path === '/api/login') {
      expect(init?.body).toEqual(new URLSearchParams({ user: 'mei', key: 'a password' }))
      return Response.json({ session: token })
    }
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer ' + token)
    if (path === '/api/group-companies') return Response.json([{ org: 'south', name: 'Other' }, { org: 'north', name: 'North Division' }])
    if (path === '/api/model-access') return Response.json({ grant: 'b'.repeat(64), defaultModel: 'office-chat' })
    return path === '/api/logout' ? Response.json({}) : active
      ? Response.json({ user: 'mei', org: 'north', role, status: 'active' }) : new Response(null, { status: 401 })
  })
  if (typeof account === 'string') throw new Error(account)
  expect(account.member).toEqual({ user: 'mei', org: 'north', company: 'North Division', role: 'admin' })
  expect(await account.modelAccess()).toEqual({ origin: 'https://group.example', token: 'b'.repeat(64), defaultModel: 'office-chat' })
  role = 'member'
  expect(await account.active()).toBe(true)
  expect(account.member.role).toBe('member')
  active = false
  expect(await account.active()).toBe(false)
  await account.logout()
  expect(calls).toEqual(['/api/login','/api/self','/api/group-companies','/api/model-access','/api/self','/api/self','/api/logout'])
})

it('keeps invalid, redirected, disconnected and inactive sessions out of the workspace', async () => {
  for (const status of [401,403,429,302,503]) {
    expect(await officeSignIn('https://group.example', 'mei', 'x', async () => new Response(null, { status })))
      .toBe(status === 401 || status === 403 ? 'denied' : 'unavailable')
  }
  const send = async () => Response.json({ session: 'a'.repeat(64), user: 'other', org: 'east', status: 'active' })
  expect(await officeSignIn('https://group.example', 'mei', 'x', send)).toBe('unavailable')
  expect(await officeSignIn('https://group.example', 'mei', 'x', async () => { throw new Error('offline') })).toBe('unavailable')
})
