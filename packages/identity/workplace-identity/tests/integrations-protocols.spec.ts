/** Local protocol servers exercise signed OIDC responses and one-time CAS tickets. */
import { generateKeyPair, exportJWK, SignJWT, exportSPKI } from 'jose'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { expect, it } from 'vitest'
import { integrationFixture, integrationUpstream } from './integration-fixture.ts'

it('checks OIDC issuer, audience, nonce, signature and PKCE before binding a local employee', async () => {
  const keys = await generateKeyPair('RS256'),
    jwk = await exportJWK(keys.publicKey)
  let issuer = '',
    nonce = '',
    corrupt = false
  const upstream = await integrationUpstream((request, response) => {
    void (async () => {
      response.setHeader('content-type', 'application/json')
      if (request.url === '/jwks') {
        response.end(
          JSON.stringify({
            keys: [{ ...jwk, kid: 'fixture', alg: 'RS256', use: 'sig' }],
          }),
        )
        return
      }
      if (request.url === '/userinfo') {
        response.end(JSON.stringify({ sub: 'employee', name: 'Employee' }))
        return
      }
      let body = ''
      for await (const chunk of request) body += String(chunk)
      const form = new URLSearchParams(body)
      if (form.get('code') !== 'one-use-code' || !form.get('code_verifier')) {
        response.writeHead(400)
        response.end('{}')
        return
      }
      const jwt = await new SignJWT({ nonce: corrupt ? 'wrong' : nonce })
        .setSubject('employee')
        .setAudience('corporate-client')
        .setIssuer(issuer)
        .setIssuedAt()
        .setExpirationTime('5m')
        .setProtectedHeader({ alg: 'RS256', kid: 'fixture' })
        .sign(keys.privateKey)
      response.end(
        JSON.stringify({
          access_token: 'fixture-access',
          token_type: 'Bearer',
          id_token: jwt,
        }),
      )
    })().catch(() => {
      response.statusCode = 500
      response.end('{}')
    })
  })
  issuer = upstream
  const f = await integrationFixture([upstream])
  const input = f.authInput(
    f.auth({
      provider: 'oidc',
      issuer,
      authorizationEndpoint: upstream + '/auth',
      tokenEndpoint: upstream + '/token',
      jwksUri: upstream + '/jwks',
      userinfoEndpoint: upstream + '/userinfo',
      secret: 'test',
    }),
  )
  const { id } = await f.integrations.identity.save(f.boss, 'north', input)
  const attempt = async () => {
    const pending = await f.integrations.identity.begin(id, 'http://127.0.0.1'),
      url = new URL(pending.location)
    nonce = url.searchParams.get('nonce') ?? ''
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    return f.integrations.identity.finish(
      id,
      pending.cookie,
      new URLSearchParams({
        state: url.searchParams.get('state') ?? '',
        code: 'one-use-code',
      }),
    )
  }
  expect(f.directory.self((await attempt()).session).user).toBe('employee')
  corrupt = true
  await expect(attempt()).rejects.toMatchObject({ status: 401 })
})

it('binds CAS tickets to their exact service and rejects replay and XML entities', async () => {
  let xml =
    '<cas:serviceResponse><cas:authenticationSuccess><cas:user>employee</cas:user></cas:authenticationSuccess></cas:serviceResponse>'
  let service = ''
  const upstream = await integrationUpstream((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    service = url.searchParams.get('service') ?? ''
    response.end(xml)
  })
  const f = await integrationFixture([upstream]),
    input = f.authInput(f.auth({ provider: 'cas', tokenEndpoint: upstream + '/validate' }))
  const { id } = await f.integrations.identity.save(f.boss, 'north', input)
  const attempt = async (ticket: string) => {
    const pending = await f.integrations.identity.begin(id, 'http://127.0.0.1')
    const callback = new URL(new URL(pending.location).searchParams.get('service') ?? '')
    callback.searchParams.set('ticket', ticket)
    return f.integrations.identity.finish(id, pending.cookie, callback.searchParams)
  }
  expect(f.directory.self((await attempt('ticket-one')).session).user).toBe('employee')
  expect(service).toContain('/identity/callback/' + id + '?state=')
  await expect(attempt('ticket-one')).rejects.toMatchObject({
    reason: 'assertion-replayed',
  })
  xml = '<!DOCTYPE x [<!ENTITY example SYSTEM "file:///private-data">]><x/>'
  await expect(attempt('ticket-two')).rejects.toMatchObject({ status: 401 })
})

it('rejects incorrect JWT signatures and invalidates a workbench login after its entry is disabled', async () => {
  const upstream = await integrationUpstream((_request, response) => response.end())
  const f = await integrationFixture([upstream]),
    trusted = await generateKeyPair('RS256'),
    untrusted = await generateKeyPair('RS256')
  const input = f.authInput(f.auth({ publicKey: await exportSPKI(trusted.publicKey) }))
  const source = await f.integrations.identity.save(f.boss, 'north', input)
  const pending = await f.integrations.identity.begin(source.id, 'http://127.0.0.1'),
    url = new URL(pending.location)
  const token = await new SignJWT({ nonce: url.searchParams.get('nonce') })
    .setSubject('employee')
    .setIssuer(input.issuer)
    .setAudience(input.clientId)
    .setIssuedAt()
    .setExpirationTime('5m')
    .setJti('forged')
    .setProtectedHeader({ alg: 'RS256' })
    .sign(untrusted.privateKey)
  await expect(
    f.integrations.identity.finish(
      source.id,
      pending.cookie,
      new URLSearchParams({
        state: url.searchParams.get('state') ?? '',
        token,
      }),
    ),
  ).rejects.toMatchObject({ status: 401 })
  const bench = {
    id: randomUUID(),
    revision: 0,
    provider: 'jwt',
    source: source.id,
    name: 'Workbench',
    description: '',
    enabled: true,
    landing: 'account',
  }
  await f.integrations.identity.saveWorkbench(f.boss, 'north', bench)
  const opened = await f.integrations.identity.begin(bench.id, 'http://127.0.0.1', true)
  await expect(f.integrations.identity.remove(f.boss, 'north', source.id, 1)).rejects.toMatchObject({
    reason: 'workbench-reference',
  })
  await f.integrations.identity.saveWorkbench(f.boss, 'north', {
    ...bench,
    revision: 1,
    enabled: false,
  })
  await expect(f.integrations.identity.finish(source.id, opened.cookie, new URLSearchParams())).rejects.toMatchObject({
    reason: 'workbench-disabled',
  })
})

it.each(['feishu', 'dingtalk'] as const)(
  'uses the %s native exchange and rejects other enterprises and replay',
  async (provider) => {
    const ding = provider === 'dingtalk'
    let tenant = 'corporate-tenant'
    const requests: {
      path: string
      body: Record<string, string>
      header?: string
    }[] = []
    const upstream = await integrationUpstream((request, response) => {
      void (async () => {
        let raw = ''
        for await (const chunk of request) raw += String(chunk)
        requests.push({
          path: request.url ?? '',
          body: raw ? z.record(z.string(), z.string()).parse(JSON.parse(raw)) : {},
          header: ding ? String(request.headers['x-acs-dingtalk-access-token'] ?? '') : (request.headers.authorization ?? ''),
        })
        response.setHeader('content-type', 'application/json')
        response.end(
          JSON.stringify(
            request.url === '/token'
              ? ding
                ? { accessToken: 'native-access', corpId: tenant }
                : { code: 0, access_token: 'native-access' }
              : ding
                ? { unionId: 'employee', nick: 'Employee' }
                : {
                  code: 0,
                  data: {
                    open_id: 'employee',
                    name: 'Employee',
                    tenant_key: tenant,
                  },
                },
          ),
        )
      })().catch(() => {
        response.statusCode = 500
        response.end('{}')
      })
    })
    const f = await integrationFixture([upstream])
    const input = f.authInput(
      f.auth({
        provider,
        tenantId: tenant,
        issuer: '',
        tokenEndpoint: upstream + '/token',
        userinfoEndpoint: upstream + '/user',
        secret: 'native-fixture',
        scope: ding ? 'openid corpid' : 'contact:user.base:readonly',
      }),
    )
    const { id } = await f.integrations.identity.save(f.boss, 'north', input)
    const attempt = async (code: string) => {
      const pending = await f.integrations.identity.begin(id, 'http://127.0.0.1'),
        location = new URL(pending.location)
      expect(location.searchParams.get(ding ? 'corpId' : 'code_challenge_method')).toBe(
        ding ? 'corporate-tenant' : 'S256',
      )
      return f.integrations.identity.finish(
        id,
        pending.cookie,
        new URLSearchParams({
          state: location.searchParams.get('state') ?? '',
          [ding ? 'authCode' : 'code']: code,
        }),
      )
    }
    expect(f.directory.self((await attempt('first')).session).user).toBe('employee')
    expect(requests[0]?.body[ding ? 'clientSecret' : 'client_secret']).toBe('native-fixture')
    expect(requests[1]?.header).toBe(ding ? 'native-access' : 'Bearer native-access')
    if (!ding) expect(requests[0]?.body.code_verifier).toBeTruthy()
    await expect(attempt('first')).rejects.toMatchObject({
      reason: 'assertion-replayed',
    })
    tenant = 'another-enterprise'
    await expect(attempt('second')).rejects.toMatchObject({ status: 401 })
    await expect(
      f.integrations.identity.save(f.boss, 'north', {
        ...input,
        revision: 1,
        tenantId: tenant,
      }),
    ).rejects.toMatchObject({ reason: 'replace-source-required' })
  },
)

it('allows an unbound authentication draft to receive credentials and blocks unavailable native providers', async () => {
  const upstream = await integrationUpstream((_req, res) => res.end())
  const f = await integrationFixture([upstream]),
    keys = await generateKeyPair('RS256')
  const draft = f.authInput(f.auth({ enabled: false, issuer: '', clientId: '' }))
  await f.integrations.identity.save(f.boss, 'north', draft)
  await expect(
    f.integrations.identity.save(f.boss, 'north', {
      ...draft,
      revision: 1,
      enabled: true,
      clientId: 'new-client',
      issuer: upstream,
      publicKey: await exportSPKI(keys.publicKey),
    }),
  ).resolves.toMatchObject({ revision: 2 })
  await expect(
    f.integrations.identity.save(f.boss, 'north', f.authInput(f.auth({ provider: 'wecom' }))),
  ).rejects.toMatchObject({ reason: 'provider-unavailable' })
})
