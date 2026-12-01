/** Identity-source synchronization and private application grants retain company boundaries. */
import { generateKeyPair, exportSPKI, SignJWT } from 'jose'
import { expect, it, vi, onTestFinished } from 'vitest'
import { integrationFixture, integrationUpstream } from './integration-fixture.ts'
import { integrationPage } from '../src/integration-page.ts'
import { mappedField } from '../src/integration-security.ts'

it('performs full and incremental sync, blocks deletion plans and retains local edits', async () => {
  let rows = [
    {
      id: 'external-a',
      departments: ['engineering'],
      attributes: {
        userId: 'external-a',
        name: 'Source employee',
        username: 'source.employee',
        email: '',
      },
    },
  ]
  const upstream = await integrationUpstream((req, res) => {
    expect(req.headers.authorization).toBe('Bearer fixture-secret')
    res.setHeader('content-type', 'application/json')
    res.end(
      JSON.stringify({
        complete: true,
        departments: [{ id: 'engineering', name: 'Source engineering' }],
        members: rows,
      }),
    )
  })
  const f = await integrationFixture([upstream]),
    input = f.sourceInput()
  const { id } = await f.integrations.sync.save(f.boss, 'north', input)
  expect(f.state().sources[0]?.secret).not.toContain('fixture-secret')
  expect(JSON.stringify(f.integrations.snapshot(f.boss, 'north'))).not.toContain('fixture-secret')
  await expect(f.integrations.sync.run(f.boss, 'north', id, 'incremental')).rejects.toMatchObject({
    reason: 'first-full-required',
  })
  const first = await f.integrations.sync.run(f.boss, 'north', id, 'full')
  expect(first.status).toBe('success')
  expect(first.rows.map(r => r.status)).toEqual(['success', 'success'])
  const user = first.rows.find(r => r.kind === 'member')!.local
  expect(f.directory.subjects().some(m => m.user === user && m.org === 'north')).toBe(true)
  f.reloadAccounts()
  const afterReload = await f.integrations.sync.run(f.boss, 'north', id, 'incremental')
  expect(afterReload.status).toBe('success')
  expect(afterReload.rows.map(r => r.status)).toEqual(['success', 'success'])
  rows = []
  expect((await f.integrations.sync.run(f.boss, 'north', id, 'incremental')).status).toBe('success')
  expect(f.directory.subjects().find(m => m.user === user)?.status).toBe('active')
  expect((await f.integrations.sync.run(f.boss, 'north', id, 'full')).status).toBe('protected')
  const changed = f.directory.enterprise()
  changed.people.find(p => p.user === user)!.name = 'Local edit'
  await f.directory.saveEnterprise(changed)
  rows = [
    {
      id: 'external-a',
      departments: ['engineering'],
      attributes: {
        userId: 'external-a',
        name: 'Remote edit',
        username: 'source.employee',
        email: '',
      },
    },
  ]
  const conflict = await f.integrations.sync.run(f.boss, 'north', id, 'incremental')
  expect(conflict.status).toBe('partial')
  expect(conflict.rows.find(r => r.kind === 'member')?.reason).toBe('locally-modified')
  expect(f.directory.enterprise().people.find(p => p.user === user)?.name).toBe('Local edit')
  await f.integrations.sync.remove(f.boss, 'north', id, 1)
  expect(f.directory.subjects().some(m => m.user === user)).toBe(true)
  await expect(f.integrations.sync.save(f.employee, 'north', f.sourceInput())).rejects.toMatchObject({ status: 403 })
  await expect(f.integrations.sync.save(f.foreign, 'north', f.sourceInput())).rejects.toMatchObject({ status: 403 })
})

it('rejects incomplete full snapshots and overlap before directory writes', async () => {
  let entered!: () => void, release!: () => void
  const called = new Promise<void>((resolve) => {
      entered = resolve
    }),
    gate = new Promise<void>((resolve) => {
      release = resolve
    })
  const upstream = await integrationUpstream((_req, res) => {
    entered()
    void gate.then(() => {
      res.end(JSON.stringify({ complete: false, departments: [], members: [] }))
    })
  })
  const f = await integrationFixture([upstream]),
    { id } = await f.integrations.sync.save(f.boss, 'north', f.sourceInput())
  const running = f.integrations.sync.run(f.boss, 'north', id, 'full')
  await called
  try {
    expect(() => f.integrations.sync.run(f.boss, 'north', id, 'full')).toThrow()
  } finally {
    release()
  }
  expect((await running).reason).toBe('incomplete-directory')
  expect(f.directory.subjects()).toHaveLength(4)
})

it('verifies JWT nonce, signature and replay before binding a member; disabling rejects pending logins', async () => {
  const upstream = await integrationUpstream((_req, res) => res.end()),
    f = await integrationFixture([upstream])
  const { publicKey, privateKey } = await generateKeyPair('RS256'),
    input = f.authInput(f.auth({ publicKey: await exportSPKI(publicKey) }))
  const { id } = await f.integrations.identity.save(f.boss, 'north', input)
  const sign = async (nonce: string, jti: string) =>
    new SignJWT({ nonce })
      .setSubject('employee')
      .setIssuer(input.issuer)
      .setAudience(input.clientId)
      .setIssuedAt()
      .setExpirationTime('5m')
      .setJti(jti)
      .setProtectedHeader({ alg: 'RS256' })
      .sign(privateKey)
  const begin = await f.integrations.identity.begin(id, 'http://127.0.0.1'),
    start = new URL(begin.location),
    token = await sign(start.searchParams.get('nonce')!, 'once')
  const params = new URLSearchParams({
    state: start.searchParams.get('state')!,
    token,
  })
  const result = await f.integrations.identity.finish(id, begin.cookie, params)
  expect(f.directory.self(result.session).user).toBe('employee')
  expect(f.directory.enterprise().people.find(p => p.user === 'employee')?.firstLogin).toBeDefined()
  await expect(f.integrations.identity.finish(id, begin.cookie, params)).rejects.toMatchObject({ status: 401 })
  const next = await f.integrations.identity.begin(id, 'http://127.0.0.1'),
    nextUrl = new URL(next.location)
  await expect(
    f.integrations.identity.finish(
      id,
      next.cookie,
      new URLSearchParams({
        state: nextUrl.searchParams.get('state')!,
        token: await sign(nextUrl.searchParams.get('nonce')!, 'once'),
      }),
    ),
  ).rejects.toMatchObject({ reason: 'assertion-replayed' })
  const pending = await f.integrations.identity.begin(id, 'http://127.0.0.1')
  await f.integrations.identity.save(f.boss, 'north', {
    ...input,
    id,
    revision: 1,
    enabled: false,
  })
  await expect(f.integrations.identity.finish(id, pending.cookie, params)).rejects.toMatchObject({ status: 401 })
})

it('issues scoped application tokens, separates management sessions and invalidates rotated secrets', async () => {
  const f = await integrationFixture(),
    origin = await f.start(),
    input = f.appInput()
  const app = await f.integrations.applications.save(f.boss, 'north', input)
  const issue = (secret: string) =>
    fetch(origin + '/open/oidc/token', {
      method: 'POST',
      headers: {
        authorization: 'Basic ' + Buffer.from(app.id + ':' + secret).toString('base64'),
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        scope: 'directory.read',
      }),
    })
  const response = await issue(app.secret!)
  const body = (await response.json()) as {
    access_token: string
    error?: string
  }
  expect(response.status, JSON.stringify(body)).toBe(200)
  const read = (token: string, operation: string, payload: object = {}) =>
    fetch(origin + '/open/directory/' + operation, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
    })
  const users = (await (await read(body.access_token, 'SearchUsers')).json()) as { data: { items: { id: string }[] } }
  expect(users.data.items.map(m => m.id)).toEqual(['employee'])
  expect((await read(body.access_token, 'GetUser', { id: 'foreign' })).status).toBe(403)
  expect((await read(f.boss, 'SearchUsers')).status).toBe(403)
  const reset = await f.integrations.applications.revoke(f.boss, 'north', app.id, 1)
  expect((await read(body.access_token, 'SearchUsers')).status).toBe(403)
  expect((await issue(app.secret!)).status).toBe(401)
  expect((await issue(reset.secret!)).status).toBe(200)
})

it('keeps failed configuration writes invisible and maps only bounded own fields', async () => {
  const f = await integrationFixture()
  f.failWrites(true)
  await expect(f.integrations.applications.save(f.boss, 'north', f.appInput())).rejects.toThrow('Storage unavailable')
  f.failWrites(false)
  expect(f.state().apps).toHaveLength(0)
  expect(
    mappedField({ person: { name: ' Demo ' } }, { path: 'person.name', transform: 'trim', prefix: '(', suffix: ')' }),
  ).toBe('(Demo)')
  expect(
    mappedField(
      {},
      {
        path: '__proto__.toString',
        transform: 'string',
        prefix: '',
        suffix: '',
      },
    ),
  ).toBe('')
})

it('renders separate source, identity, workbench and application editors without exporting credentials', async () => {
  const f = await integrationFixture()
  const pages = ['sources', 'auth', 'workbenches', 'applications'] as const
  const html = pages.map(page => integrationPage(page, 'zh', f.directory, f.group, f.integrations, f.boss, 'north'))
  await expect(
    html.join('\n').replaceAll(f.boss, 'review-session').replaceAll(f.department, 'review-department'),
  ).toMatchFileSnapshot('./expected/integrations-a2.html')
})

it('runs a configured schedule and stops further imports after the source is disabled', async () => {
  const upstream = await integrationUpstream((_req, res) =>
    res.end(JSON.stringify({ complete: true, departments: [], members: [] })),
  )
  const f = await integrationFixture([upstream])
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  onTestFinished(() => { vi.useRealTimers() })
  const input = f.sourceInput(f.source({ fullIntervalMinutes: 1 }))
  await f.integrations.sync.save(f.boss, 'north', input)
  await f.integrations.sync.start()
  await vi.advanceTimersByTimeAsync(60000)
  await expect.poll(() => f.state().runs.at(-1)?.status).toBe('success')
  expect(f.state().runs[0]?.trigger).toBe('scheduled')
  await f.integrations.sync.save(f.boss, 'north', {
    ...input,
    revision: 1,
    enabled: false,
  })
  const count = f.state().runs.length
  await vi.advanceTimersByTimeAsync(120000)
  await f.integrations.quiesce()
  expect(f.state().runs).toHaveLength(count)
})

it('revokes removed members within an approved deletion limit and invalidates their sessions', async () => {
  let members = [
    {
      id: 'external-delete',
      departments: [],
      attributes: {
        userId: 'external-delete',
        name: 'Removed employee',
        username: 'removed.employee',
      },
    },
  ]
  const upstream = await integrationUpstream((_req, res) =>
    res.end(JSON.stringify({ complete: true, departments: [], members })),
  )
  const f = await integrationFixture([upstream]),
    input = f.sourceInput(f.source({ deletionLimit: 1 }))
  const { id } = await f.integrations.sync.save(f.boss, 'north', input)
  const first = await f.integrations.sync.run(f.boss, 'north', id, 'full'),
    user = first.rows[0]!.local
  const session = f.directory.openSession(user)
  members = []
  const removed = await f.integrations.sync.run(f.boss, 'north', id, 'full')
  expect(removed.status).toBe('success')
  expect(removed.rows[0]).toMatchObject({
    action: 'delete',
    status: 'success',
    local: user,
  })
  expect(f.directory.subjects().find(m => m.user === user)?.status).toBe('revoked')
  expect(() => f.directory.self(session)).toThrow()
})
