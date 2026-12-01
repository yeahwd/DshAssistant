/** Feishu OAuth v3 protocol and scoped single-request execution. */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import type { Context } from '@deepseek-ai/cordis'
import { startAuthorization, exchangeAuthorization, refreshAuthorization, type OAuthTokens } from '@modelcontextprotocol/client'
import { credentialKey, credentialRef, type CredentialRecord } from '@deepseek-ai/dsh-credentials'
import { connectorFailure, type ConnectorProvider, type ConnectorId, type ConnectorAccountId } from '@deepseek-ai/dsh-connector'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { FeishuAction } from './actions.ts'
import { classify, request } from './http.ts'
import type { Config, ConnectionConfig } from './index.ts'

const grantSchema = z.object({
  version: z.literal(1), clientId: z.string().min(1), issuer: z.string(),
  accessToken: z.string().min(1), refreshToken: z.string().min(1).optional(),
  accountId: z.string().min(1), label: z.string(), scopes: z.array(z.string()), expiresAt: z.number(),
})
type Grant = z.infer<typeof grantSchema>

/** Create one provider; registration and disposal remain owned by the connection service.
 * @param ctx Plugin context retaining the callback registration.
 * @param config Feishu protocol destinations and limits.
 * @param connection One independently managed account family.
 * @param admitted Explicit read/write operations.
 * @returns Provider with no autonomous retries or credential persistence outside the credential owner.
 */
export function provider(ctx: Context, config: Config, connection: ConnectionConfig, admitted: FeishuAction[]): ConnectorProvider {
  const scopes = [...new Set(['offline_access', ...admitted.flatMap(action => action.scopes)])]
  const metadata = {
    issuer: config.issuer, authorization_endpoint: config.authorizationEndpoint, token_endpoint: config.tokenEndpoint,
    response_types_supported: ['code'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['client_secret_post'],
  }
  function grant(record: CredentialRecord): Grant {
    if (record.kind !== 'grant') throw connectorFailure('invalid')
    const parsed = grantSchema.safeParse(record.payload)
    if (!parsed.success || parsed.data.clientId !== connection.clientId || parsed.data.issuer !== config.issuer) throw connectorFailure('expired')
    return parsed.data
  }
  async function client() {
    const secret = await ctx.credentials.resolve(credentialRef(connection.clientSecretRef))
    if (secret === undefined) throw connectorFailure('expired')
    return { client_id: connection.clientId, client_secret: secret.value }
  }
  const tokenFetch = (signal: AbortSignal) => async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const target = url instanceof Request ? url.url : String(url)
    if (target !== config.tokenEndpoint || !(init?.body instanceof URLSearchParams)) throw connectorFailure('invalid')
    const response = await request(target, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(Object.fromEntries(init.body)) }, signal, config)
    const data: unknown = await response.clone().json(); classify(data)
    return response
  }
  async function identify(tokens: OAuthTokens, signal: AbortSignal, previous?: Grant): Promise<CredentialRecord> {
    if (tokens.token_type.toLowerCase() !== 'bearer' || tokens.scope === undefined || tokens.expires_in === undefined) throw connectorFailure('invalid')
    const response = await request(config.userInfoEndpoint, { headers: { authorization: `Bearer ${tokens.access_token}` } }, signal, config)
    const data: unknown = await response.json(); classify(data)
    const user = z.object({ code: z.literal(0), data: z.object({
      open_id: z.string().min(1), tenant_key: z.string().min(1), name: z.string(),
    }) }).parse(data).data
    const accountId = `${user.tenant_key}:${user.open_id}`
    if (previous !== undefined && previous.accountId !== accountId) throw connectorFailure('scope')
    return { kind: 'grant', payload: grantSchema.parse({
      version: 1, clientId: connection.clientId, issuer: config.issuer, accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token, accountId, label: user.name, scopes: tokens.scope.split(/\s+/u).filter(Boolean),
      expiresAt: Date.now() + tokens.expires_in * 1000,
    }) }
  }
  return {
    id: connection.id as ConnectorId, title: connection.title, credentialKey: credentialKey('connector-feishu', connection.id), actions: admitted,
    identity(record) {
      if (record === undefined) return undefined
      const value = grant(record)
      return { accountId: value.accountId as ConnectorAccountId, label: value.label, scopes: value.scopes, expiresAt: value.expiresAt }
    },
    secrets(record) {
      const value = grant(record)
      return [value.accessToken, ...(value.refreshToken === undefined ? [] : [value.refreshToken])]
    },
    async authorize(session) {
      const signal = AbortSignal.any([session.signal, AbortSignal.timeout(config.attemptTimeoutMs)])
      const redirectUri = `${ctx.webServer.getOrigin()}/connectors/feishu/${connection.id}`
      const state = randomBytes(32).toString('base64url')
      const clientInformation = await client()
      const login = await startAuthorization(config.issuer, { metadata, clientInformation, redirectUrl: redirectUri, scope: scopes.join(' '), state })
      login.authorizationUrl.searchParams.set('prompt', 'consent')
      const callback = Promise.withResolvers<string>()
      void callback.promise.catch((_error: unknown) => { /* authorize awaits and owns rejection. */ })
      let consumed = false
      const abort = () => { callback.reject(connectorFailure('cancelled')) }
      const dispose = ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: `/connectors/feishu/${connection.id}`, handler(req, res) {
        const incoming = new URL(req.url ?? '/', ctx.webServer.getOrigin())
        const candidate = incoming.searchParams.get('state') ?? ''
        if (req.method !== 'GET' || incoming.searchParams.getAll('state').length !== 1 || Buffer.byteLength(candidate) !== Buffer.byteLength(state) || !timingSafeEqual(Buffer.from(candidate), Buffer.from(state))) { res.writeHead(400).end(); return }
        if (incoming.searchParams.has('iss') && (incoming.searchParams.getAll('iss').length !== 1 || incoming.searchParams.get('iss') !== config.issuer)) { res.writeHead(400).end(); return }
        if (consumed || signal.aborted) { res.writeHead(410).end(); return }
        if (incoming.searchParams.has('error')) { consumed = true; callback.reject(connectorFailure('cancelled')); res.writeHead(204, { 'cache-control': 'no-store' }).end(); return }
        const code = incoming.searchParams.get('code')
        if (!code || incoming.searchParams.getAll('code').length !== 1) { res.writeHead(400).end(); return }
        consumed = true; callback.resolve(code)
        res.writeHead(204, { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end()
      } }), 'Feishu: authorization callback')
      signal.addEventListener('abort', abort, { once: true })
      try {
        signal.throwIfAborted()
        session.notify({ message: connection.title, url: login.authorizationUrl.href })
        const code = await callback.promise
        signal.throwIfAborted()
        const tokens = await exchangeAuthorization(config.issuer, {
          metadata, clientInformation, authorizationCode: code, codeVerifier: login.codeVerifier, redirectUri, fetchFn: tokenFetch(signal),
        })
        const record = await identify(tokens, signal)
        signal.throwIfAborted()
        await session.commit(record)
      } finally { signal.removeEventListener('abort', abort); await dispose() }
    },
    async refresh(record, signal) {
      const previous = grant(record)
      if (previous.refreshToken === undefined) throw connectorFailure('expired')
      const tokens = await refreshAuthorization(config.issuer, {
        metadata, clientInformation: await client(), refreshToken: previous.refreshToken, fetchFn: tokenFetch(signal),
      })
      return identify(tokens, signal, previous)
    },
    async revoke(record, signal) {
      const value = grant(record)
      const credentials = await client()
      const references:string[]=[]
      for (const [token, hint] of [[value.refreshToken, 'refresh_token'], [value.accessToken, 'access_token']] as const) {
        if (token === undefined) continue
        const response = await request(config.revocationEndpoint, { method: 'POST', body: new URLSearchParams({ ...credentials, token, token_type_hint: hint }) }, signal, config)
        const body = await response.text()
        if (body) classify(JSON.parse(body))
        const reference=response.headers.get('x-tt-logid')
        if(reference) references.push(reference)
      }
      return { references }
    },
    async execute(name, input, record, signal, operationId) {
      const action = admitted.find(item => item.name === name)
      if (action === undefined) throw connectorFailure('invalid')
      const spec = action.compile(input, operationId)
      const url = new URL(spec.path, config.apiOrigin)
      for (const [key, value] of Object.entries(spec.query)) url.searchParams.set(key, value)
      const response = await request(url, { method: spec.method, headers: { authorization: `Bearer ${grant(record).accessToken}`, 'content-type': 'application/json' }, ...(spec.body === undefined ? {} : { body: JSON.stringify(spec.body) }) }, signal, config)
      const data: unknown = await response.json(); classify(data)
      if (name === 'list_attachments') {
        const message = z.object({ message_id: z.string(), msg_type: z.string(), body: z.object({ content: z.string() }) })
        const page = z.object({ data: z.object({
          items: z.array(message), has_more: z.boolean(), page_token: z.string().optional(),
        }) }).parse(data).data
        const items = page.items.filter(item => item.msg_type === 'file').map((item) => {
          const file = z.object({ file_name: z.string(), file_key: z.string() }).parse(JSON.parse(item.body.content))
          return { messageId: item.message_id, fileName: file.file_name, fileKey: file.file_key }
        })
        return { items, hasMore: page.has_more, ...(page.page_token ? { pageToken: page.page_token } : {}) }
      }
      return z.object({ code: z.literal(0), data: z.json() }).parse(data).data
    },
    reconciliationTarget(name, input) {
      if (name !== 'cancel_event') return undefined
      return z.strictObject({ resourceId: z.string(), eventId: z.string() }).parse(input)
    },
    async reconcile(_id, record, signal, operation) {
      const read = admitted.find(item => item.name === 'get_event')
      if (!read || operation.operation !== 'cancel_event' || !operation.target) return 'unknown'
      const value = grant(record)
      if (!read.scopes.every(scope => value.scopes.includes(scope))) throw connectorFailure('scope')
      const target = z.strictObject({ resourceId: z.string(), eventId: z.string() }).safeParse(operation.target)
      if (!target.success) return 'unknown'
      const spec = read.compile(target.data)
      const response = await request(new URL(spec.path, config.apiOrigin), { method: 'GET',
        headers: { authorization: `Bearer ${value.accessToken}` } }, signal, config)
      const data: unknown = await response.json()
      classify(data)
      const result = z.object({ code: z.literal(0), data: z.object({ event: z.object({
        event_id: z.literal(target.data.eventId), status: z.literal('cancelled'),
      }) }) }).safeParse(data)
      return result.success ? 'succeeded' : 'unknown'
    },
  }
}
