/** Private authorization exercises actual redirects, cookies, consent and PKCE over HTTP. */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from 'jose'
import { expect, it } from 'vitest'
import { integrationFixture } from './integration-fixture.ts'

function browser(origin: string) {
  const cookies = new Map<string, string>()
  return async (path: string, body?: URLSearchParams) => {
    const response = await fetch(new URL(path, origin), {
      redirect: 'manual',
      method: body ? 'POST' : 'GET',
      headers: {
        cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
        ...(body ? { 'content-type': 'application/x-www-form-urlencoded', origin } : {}),
      },
      ...(body ? { body } : {}),
    })
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';')[0] ?? '',
        index = pair.indexOf('=')
      cookies.set(pair.slice(0, index), pair.slice(index + 1))
    }
    return response
  }
}

async function authorization(origin: string, client: string, decision = 'approve', challenge = true) {
  const request = browser(origin),
    verifier = randomBytes(32).toString('base64url')
  const params = new URLSearchParams({
    client_id: client,
    redirect_uri: 'https://client.example/callback',
    response_type: 'code',
    prompt: 'consent',
    scope: 'openid profile directory.read offline_access',
    state: 'client-state',
    nonce: 'client-nonce',
    ...(challenge
      ? {
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      }
      : {}),
  })
  let response = await request('/open/oidc/auth?' + params.toString())
  for (let step = 0; step < 12; step++) {
    const location = response.headers.get('location')
    if (location?.startsWith('https://client.example/')) return { callback: new URL(location), verifier }
    if (location) {
      response = await request(location)
      continue
    }
    const html = await response.text(),
      csrf = html.match(/name="csrf" value="([^"]+)"/u)?.[1]
    expect(response.status, response.url + ': ' + html).toBe(200)
    if (!csrf) throw Error('Missing interaction form')
    const login = html.includes('name="password"')
    response = await request(
      '/open/interaction/' + csrf,
      new URLSearchParams({
        csrf,
        decision: decision === 'deny' ? 'deny' : login ? 'login' : 'approve',
        user: 'employee',
        password: 'fixture',
      }),
    )
  }
  throw Error('Authorization did not finish')
}

it('requires PKCE and consent, issues employee tokens and rotates and revokes refresh credentials', async () => {
  const f = await integrationFixture(),
    origin = await f.start()
  const input = f.appInput(
    f.app({
      grants: ['authorization_code', 'refresh_token'],
      redirects: ['https://client.example/callback'],
    }),
  )
  const app = await f.integrations.applications.save(f.boss, 'north', input)
  const token = async (params: Record<string, string>, endpoint = 'token') => {
    const response = await fetch(origin + '/open/oidc/' + endpoint, {
      method: 'POST',
      headers: {
        authorization: 'Basic ' + Buffer.from(`${app.id}:${app.secret ?? ''}`).toString('base64'),
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params),
    })
    const body = (await response.json()) as {
      access_token?: string
      refresh_token?: string
      id_token?: string
      error?: string
    }
    return { status: response.status, body }
  }
  expect((await authorization(origin, app.id, 'approve', false)).callback.searchParams.get('error')).toBe(
    'invalid_request',
  )
  expect((await authorization(origin, app.id, 'deny')).callback.searchParams.get('error')).toBe('access_denied')
  const authorized = await authorization(origin, app.id)
  expect(authorized.callback.searchParams.get('state')).toBe('client-state')
  const code = authorized.callback.searchParams.get('code')
  expect(code).toBeTruthy()
  const exchange = {
    grant_type: 'authorization_code',
    code: code ?? '',
    redirect_uri: input.redirects[0] ?? '',
    code_verifier: authorized.verifier,
  }
  const issued = await token(exchange)
  expect(issued.status, JSON.stringify(issued.body)).toBe(200)
  expect(issued.body.refresh_token).toBeTruthy()
  const jwks = (await (await fetch(origin + '/open/oidc/jwks')).json()) as JSONWebKeySet
  const claims = await jwtVerify(issued.body.id_token ?? '', createLocalJWKSet(jwks), {
    issuer: origin + '/open/oidc',
    audience: app.id,
  })
  expect(claims.payload.sub).toBe('employee')
  expect(claims.payload.nonce).toBe('client-nonce')
  expect((await token(exchange)).status).toBe(400)
  const current = await authorization(origin, app.id)
  const fresh = await token({
    ...exchange,
    code: current.callback.searchParams.get('code') ?? '',
    code_verifier: current.verifier,
  })
  const access = fresh.body.access_token ?? ''
  await expect(f.integrations.api.execute(access, 'GetCompany', {})).rejects.toMatchObject({
    reason: 'application-token-required',
  })
  await expect(f.integrations.api.execute(access, 'GetUser', { id: 'foreign' })).rejects.toMatchObject({ status: 403 })
  const refreshed = await token({
    grant_type: 'refresh_token',
    refresh_token: fresh.body.refresh_token ?? '',
  })
  expect(refreshed.status, JSON.stringify(refreshed.body)).toBe(200)
  expect(refreshed.body.refresh_token).not.toBe(fresh.body.refresh_token)
  expect(
    (
      await token({
        grant_type: 'refresh_token',
        refresh_token: fresh.body.refresh_token ?? '',
      })
    ).status,
  ).toBe(400)
  await f.integrations.applications.save(f.boss, 'north', {
    ...input,
    id: app.id,
    revision: 1,
    enabled: false,
  })
  await expect(f.integrations.applications.grant(refreshed.body.access_token ?? '')).rejects.toMatchObject({
    status: 403,
  })
  expect(
    (
      await token({
        grant_type: 'refresh_token',
        refresh_token: refreshed.body.refresh_token ?? '',
      })
    ).status,
  ).toBe(401)
})

it('does not turn a selected employee into department write authority', async () => {
  const f = await integrationFixture(),
    origin = await f.start()
  const input = f.appInput(f.app({ scopes: ['directory.read', 'directory.write'] }))
  const app = await f.integrations.applications.save(f.boss, 'north', input)
  const response = await fetch(origin + '/open/oidc/token', {
    method: 'POST',
    headers: {
      authorization: 'Basic ' + Buffer.from(`${app.id}:${app.secret ?? ''}`).toString('base64'),
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      scope: 'directory.read directory.write',
    }),
  })
  const token = (await response.json()) as { access_token: string }
  expect(response.status).toBe(200)
  await expect(
    f.integrations.api.execute(token.access_token, 'GetDepartment', {
      id: f.department,
    }),
  ).resolves.toMatchObject({
    name: 'Engineering',
  })
  await expect(
    f.integrations.api.execute(token.access_token, 'UpdateDepartment', {
      id: f.department,
      name: 'Changed',
      parentId: '',
      revision: f.group.hierarchy('north').revision,
      requestId: randomUUID(),
    }),
  ).rejects.toMatchObject({ status: 403 })
  expect(f.group.hierarchy('north').departments.find(d => d.id === f.department)?.name).toBe('Engineering')
})

it('exposes directory instructions and applies application directory writes with revisions and live revocation', async () => {
  const f = await integrationFixture(),
    origin = await f.start()
  const docs = await fetch(origin + '/open/docs')
  expect(docs.status).toBe(200)
  expect(await docs.text()).toContain('/open/directory/{operation}')
  const app = await f.integrations.applications.save(
    f.boss,
    'north',
    f.appInput(
      f.app({
        scopes: ['directory.read', 'directory.write'],
        directoryScope: { all: true, users: [], departments: [] },
      }),
    ),
  )
  const tokenResponse = await fetch(origin + '/open/oidc/token', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      authorization: 'Basic ' + Buffer.from(app.id + ':' + (app.secret ?? '')).toString('base64'),
    },
    body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'directory.read directory.write' }),
  })
  const token = (await tokenResponse.json()) as { access_token: string }
  const execute = (operation: string, payload: object) =>
    f.integrations.api.execute(token.access_token, operation, payload)
  const company = (await execute('GetCompany', {})) as { departmentRevision: number }
  const department = (await execute('CreateDepartment', {
    name: 'API department',
    parentId: '',
    leader: '',
    revision: company.departmentRevision,
    requestId: randomUUID(),
  })) as { id: string }
  expect(await execute('GetDepartment', { id: department.id })).toMatchObject({ name: 'API department' })
  await expect(
    execute('UpdateDepartment', {
      id: department.id,
      name: 'Stale',
      revision: company.departmentRevision,
      requestId: randomUUID(),
    }),
  ).rejects.toMatchObject({ status: 409 })
  const group = { id: randomUUID(), revision: 0, name: 'API group', description: '', users: ['employee'] }
  await execute('CreateGroup', group)
  expect(await execute('GetGroup', { id: group.id })).toMatchObject({ revision: 1, users: ['employee'] })
  await execute('UpdateGroup', { ...group, revision: 1, name: 'Updated group' })
  await expect(execute('DeleteGroup', { id: group.id, revision: 1 })).rejects.toMatchObject({ status: 409 })
  await execute('DeleteGroup', { id: group.id, revision: 2 })
  const session = f.directory.openSession('employee')
  expect(await execute('DisableUsers', { users: ['employee', 'protected'], requestId: randomUUID() })).toMatchObject({
    items: [
      { user: 'employee', status: 'success' },
      { user: 'protected', status: 'failed' },
    ],
  })
  expect(() => f.directory.self(session)).toThrow()
  expect(await execute('EnableUser', { users: ['employee'], requestId: randomUUID() })).toMatchObject({
    items: [{ user: 'employee', status: 'success' }],
  })
  expect(f.directory.subjects().find(m => m.user === 'employee')?.status).toBe('active')
})
