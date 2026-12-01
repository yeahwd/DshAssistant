/** Configured OAuth code-flow adapters using the maintained MCP client's OAuth primitives. */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { z } from 'zod'
import { startAuthorization, exchangeAuthorization, refreshAuthorization, type OAuthTokens } from '@modelcontextprotocol/client'
import { credentialKey, credentialRef, type CredentialRecord } from '@deepseek-ai/dsh-credentials'
import { connectorFailure, type ConnectorProvider, type ConnectorId, type ConnectorAccountId, type ConnectorOperationId } from '@deepseek-ai/dsh-connector'
import type {} from '@deepseek-ai/dsh-host-webserver'

/** Fixed provider action; model arguments cannot select a destination or request header. */
export interface ActionConfig {
  /** Tool action name, unique within this provider. */
  name: string
  /** Model-visible description of this action. */
  description: string
  /** Fixed absolute API path without a query or fragment. */
  path: string
  /** GET reads; POST writes require approval and a durable receipt. */
  method: 'GET' | 'POST'
  /** Allowed optional string arguments; all other input fields are rejected. */
  fields: string[]
  /** OAuth scope names requested or required by an action. */
  scopes: string[]
}
/** One administratively configured OAuth application and API origin. */
export interface ConnectionConfig {
  /** Lowercase credential identifier, at most 24 characters. */
  id: string
  /** Account management label. */
  title: string
  /** Expected authorization server issuer. */
  issuer: string
  /** Browser consent endpoint. */
  authorizationEndpoint: string
  /** Code exchange and refresh endpoint. */
  tokenEndpoint: string
  /** Endpoint accepting RFC 7009 token revocation requests. */
  revocationEndpoint: string
  /** Bearer-authenticated endpoint used to verify account identity. */
  userInfoEndpoint: string
  /** Fixed origin for every configured action. */
  apiOrigin: string
  /** Registered OAuth application identifier. */
  clientId: string
  /** Optional credential reference; omission uses a public client. */
  clientSecretRef?: string
  /** OAuth scope names requested or required by an action. */
  scopes: string[]
  /** User-info field containing a stable account id. */
  accountIdField: string
  /** User-info field containing a display label. */
  accountLabelField: string
  /** Explicitly admitted HTTP actions. */
  actions: ActionConfig[]
  /** Optional receipt lookup path; omission leaves unknown writes blocked. */
  reconcilePath?: string
}
/** Deployment-owned destinations, HTTP test opt-in and request limits. */
export interface Config {
  /** Administratively configured providers; an empty list registers none. */
  connections: ConnectionConfig[]
  /** Permit unencrypted loopback endpoints for controlled tests. */
  allowLoopbackHttp: boolean
  /** Positive per-request time budget in milliseconds. */
  requestTimeoutMs: number
  /** Positive end-to-end authorization budget in milliseconds. */
  attemptTimeoutMs: number
  /** Maximum buffered HTTP response size in bytes. */
  maxResponseBytes: number
}
/** Validate all endpoints at load; no callback is permitted to replace them. */
export const Config: Schema<Config> = Schema.object({
  connections: Schema.array(Schema.object({
    id: Schema.string().required(), title: Schema.string().required(), issuer: Schema.string().required(),
    authorizationEndpoint: Schema.string().required(),
    tokenEndpoint: Schema.string().required(), revocationEndpoint: Schema.string().required(),
    userInfoEndpoint: Schema.string().required(), apiOrigin: Schema.string().required(), clientId: Schema.string().required(),
    clientSecretRef: Schema.string(), scopes: Schema.array(String).required(),
    accountIdField: Schema.string().required(), accountLabelField: Schema.string().required(),
    actions: Schema.array(Schema.object({ name: Schema.string().required(), description: Schema.string().required(), path: Schema.string().required(), method: Schema.union(['GET', 'POST']).required(), fields: Schema.array(String).required(), scopes: Schema.array(String).required() })).required(),
    reconcilePath: Schema.string(),
  })).required(),
  allowLoopbackHttp: Schema.boolean().required(), requestTimeoutMs: Schema.number().step(1).min(1).required(),
  attemptTimeoutMs: Schema.number().step(1).min(1).required(), maxResponseBytes: Schema.number().step(1).min(1).required(),
})
/** Service owners used by all configured connections. */
export const inject = ['connectors', 'credentials', 'authorization', 'webServer']
const stored = z.object({
  version: z.literal(1), issuer: z.string(), clientId: z.string(), token: z.string().min(1), refreshToken: z.string().optional(),
  accountId: z.string().min(1), label: z.string(), scopes: z.array(z.string()), expiresAt: z.number().optional(),
})
type Grant = z.infer<typeof stored>

/** Register configured providers; removing the plugin drains their callers before release.
 * @param ctx Host service context.
 * @param config Explicit OAuth destinations and bounds.
 */
export function apply(ctx: Context, config: Config): void {
  for (const connection of config.connections) {
    for (const value of [
      connection.issuer, connection.authorizationEndpoint, connection.tokenEndpoint,
      connection.revocationEndpoint, connection.userInfoEndpoint, connection.apiOrigin,
    ]) secureUrl(value, config.allowLoopbackHttp)
    if (new URL(connection.apiOrigin).pathname !== '/' || new URL(connection.apiOrigin).search) throw connectorFailure('invalid')
    for (const action of connection.actions) actionUrl(connection.apiOrigin, action.path)
    if (connection.reconcilePath !== undefined) actionUrl(connection.apiOrigin, connection.reconcilePath)
    if (connection.scopes.length === 0 || connection.scopes.some(scope => /\s/u.test(scope))) throw connectorFailure('invalid')
    ctx.effect(() => ctx.connectors.register(provider(ctx, connection, config)), 'connector OAuth: provider')
  }
}

function provider(ctx: Context, connection: ConnectionConfig, config: Config): ConnectorProvider {
  const id = connection.id as ConnectorId
  const key = credentialKey('connector-oauth', connection.id)
  const metadata = {
    issuer: connection.issuer, authorization_endpoint: connection.authorizationEndpoint, token_endpoint: connection.tokenEndpoint,
    response_types_supported: ['code'], code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: [connection.clientSecretRef === undefined ? 'none' : 'client_secret_post'],
  }
  const grant = (record: CredentialRecord | undefined): Grant | undefined => {
    if (record === undefined) return undefined
    if (record.kind !== 'grant') throw connectorFailure('invalid')
    const result = stored.safeParse(record.payload)
    if (!result.success || result.data.issuer !== connection.issuer || result.data.clientId !== connection.clientId) throw connectorFailure('expired')
    return result.data
  }
  const requireGrant = (record: CredentialRecord): Grant => {
    const value = grant(record)
    if (value === undefined) throw connectorFailure('expired')
    return value
  }
  const client = async () => {
    if (connection.clientSecretRef === undefined) return { client_id: connection.clientId }
    const secret = await ctx.credentials.resolve(credentialRef(connection.clientSecretRef))
    if (secret === undefined) throw connectorFailure('expired')
    return { client_id: connection.clientId, client_secret: secret.value }
  }
  const fetcher = (signal: AbortSignal) => async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input)
    if (url !== connection.tokenEndpoint) throw connectorFailure('invalid')
    return boundedFetch(url, init, signal, config, true)
  }
  const account = async (tokens: OAuthTokens, signal: AbortSignal, previous?: Grant): Promise<CredentialRecord> => {
    if (tokens.token_type.toLowerCase() !== 'bearer') throw connectorFailure('invalid')
    const response = await boundedFetch(connection.userInfoEndpoint, { headers: { authorization: `Bearer ${tokens.access_token}` } }, signal, config)
    const info = z.record(z.string(), z.unknown()).safeParse(await response.json())
    if (!info.success) throw connectorFailure('invalid')
    const identity = info.data[connection.accountIdField]
    const label = info.data[connection.accountLabelField]
    if ((typeof identity !== 'string' && typeof identity !== 'number') || typeof label !== 'string') throw connectorFailure('invalid')
    const scopes = tokens.scope === undefined ? previous?.scopes ?? connection.scopes : tokens.scope.split(/\s+/u).filter(Boolean)
    return { kind: 'grant', payload: stored.parse({ version: 1, issuer: connection.issuer, clientId: connection.clientId,
      token: tokens.access_token, refreshToken: tokens.refresh_token ?? previous?.refreshToken,
      accountId: String(identity), label, scopes,
      ...(tokens.expires_in === undefined ? {} : { expiresAt: Date.now() + tokens.expires_in * 1000 }),
    }) }
  }
  const revoke = async (record: CredentialRecord, signal: AbortSignal): Promise<{ references:string[] }> => {
    const current = requireGrant(record)
    const credentials = await client()
    const references:string[]=[]
    for (const token of [current.refreshToken, current.token]) {
      if (token === undefined) continue
      const body = new URLSearchParams({ token, ...credentials })
      const response=await boundedFetch(connection.revocationEndpoint, { method: 'POST', body }, signal, config)
      const reference=response.headers.get('x-request-id')
      if(reference)references.push(reference)
    }
    return { references }
  }
  return {
    id, title: connection.title, credentialKey: key,
    actions: connection.actions.map(action => ({
      name: action.name, description: action.description, write: action.method === 'POST', scopes: action.scopes,
      parameters: { type: 'object', properties: Object.fromEntries(action.fields.map(field => [field, { type: 'string' }])), additionalProperties: false },
      parse: (input) => {
        const parsed = z.record(z.string(), z.string()).safeParse(input)
        if (!parsed.success || Object.keys(parsed.data).some(field => !action.fields.includes(field))) throw connectorFailure('invalid')
        return parsed.data
      },
    })),
    identity: (record) => {
      const current = grant(record)
      return current === undefined ? undefined : {
        accountId: current.accountId as ConnectorAccountId, label: current.label, scopes: current.scopes,
        ...(current.expiresAt === undefined ? {} : { expiresAt: current.expiresAt }),
      }
    },
    secrets: (record) => {
      const current = requireGrant(record)
      return [current.token, ...current.refreshToken === undefined ? [] : [current.refreshToken]]
    },
    authorize: async (session) => {
      const signal = AbortSignal.any([session.signal, AbortSignal.timeout(config.attemptTimeoutMs)])
      const redirectUri = `${ctx.webServer.getOrigin()}/connectors/oauth/${id}`
      const state = randomBytes(32).toString('base64url')
      const credentials = await client()
      const { authorizationUrl, codeVerifier } = await startAuthorization(connection.issuer, { metadata, clientInformation: credentials, redirectUrl: redirectUri, scope: connection.scopes.join(' '), state })
      const callback = Promise.withResolvers<{ code: string; issuer?: string }>()
      void callback.promise.catch((_error: unknown) => { /* The awaiting authorization flow owns callback rejection. */ })
      let consumed = false
      const abort = () => { callback.reject(connectorFailure('cancelled')) }
      const dispose = ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: `/connectors/oauth/${id}`, handler: (request, response) => {
        const url = new URL(request.url ?? '/', ctx.webServer.getOrigin())
        const received = url.searchParams.get('state') ?? ''
        const valid = Buffer.byteLength(received) === Buffer.byteLength(state) && timingSafeEqual(Buffer.from(received), Buffer.from(state))
        if (request.method !== 'GET' || !valid || url.searchParams.getAll('state').length !== 1) { response.writeHead(400).end(); return }
        if (consumed || signal.aborted) { response.writeHead(410).end(); return }
        if (url.searchParams.has('error')) {
          consumed = true; callback.reject(connectorFailure('cancelled')); response.writeHead(204, { 'cache-control': 'no-store' }).end(); return
        }
        const code = url.searchParams.get('code'); const issuer = url.searchParams.get('iss')
        if (!code || url.searchParams.getAll('code').length !== 1 || url.searchParams.getAll('iss').length > 1) { response.writeHead(400).end(); return }
        consumed = true
        callback.resolve({ code, ...(issuer === null ? {} : { issuer }) })
        response.writeHead(204, { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end()
      } }), 'connector OAuth: callback')
      signal.addEventListener('abort', abort, { once: true })
      try {
        signal.throwIfAborted()
        session.notify({ message: 'Continue authorization in your browser', url: authorizationUrl.href })
        const received = await callback.promise
        signal.throwIfAborted()
        const tokens = await exchangeAuthorization(connection.issuer, {
          metadata, clientInformation: credentials, authorizationCode: received.code,
          ...(received.issuer === undefined ? {} : { iss: received.issuer }), codeVerifier, redirectUri, fetchFn: fetcher(signal) })
        const record = await account(tokens, signal)
        signal.throwIfAborted()
        await session.commit(record)
      } finally { signal.removeEventListener('abort', abort); await dispose() }
    },
    refresh: async (record, signal) => {
      const current = requireGrant(record)
      if (current.refreshToken === undefined) throw connectorFailure('expired')
      const tokens = await refreshAuthorization(connection.issuer, {
        metadata, clientInformation: await client(), refreshToken: current.refreshToken, fetchFn: fetcher(signal),
      })
      const next = await account(tokens, signal, current)
      if (grant(next)?.accountId !== current.accountId) throw connectorFailure('scope')
      return next
    },
    revoke,
    execute: async (name, input, record, signal, operationId) => {
      const action = connection.actions.find(candidate => candidate.name === name)
      if (action === undefined) throw connectorFailure('invalid')
      const args = z.record(z.string(), z.string()).parse(input)
      const url = actionUrl(connection.apiOrigin, action.path)
      if (action.method === 'GET') for (const [key, value] of Object.entries(args)) url.searchParams.set(key, value)
      const response = await boundedFetch(url.href, { method: action.method, headers: { authorization: `Bearer ${requireGrant(record).token}`,
        ...(action.method === 'POST' ? { 'content-type': 'application/json' } : {}), ...(operationId === undefined ? {} : { 'idempotency-key': operationId }) },
      ...(action.method === 'POST' ? { body: JSON.stringify(args) } : {}) }, signal, config)
      return z.json().parse(await response.json())
    },
    reconcile: async (operationId: ConnectorOperationId, record, signal) => {
      if (connection.reconcilePath === undefined) return 'unknown'
      const url = actionUrl(connection.apiOrigin, connection.reconcilePath); url.searchParams.set('operation_id', operationId)
      const response = await boundedFetch(url.href, { headers: { authorization: `Bearer ${requireGrant(record).token}` } }, signal, config)
      return z.object({ status: z.enum(['succeeded', 'absent', 'unknown']) }).parse(await response.json()).status
    },
  }
}

function secureUrl(value: string, loopback: boolean): URL {
  const url = new URL(value)
  if (url.username || url.password || url.hash || (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname)))) throw connectorFailure('invalid')
  return url
}
function actionUrl(origin: string, path: string): URL {
  const url = new URL(path, origin)
  if (!path.startsWith('/') || path.startsWith('//') || url.origin !== new URL(origin).origin || url.hash || url.search) throw connectorFailure('invalid')
  return url
}
async function boundedFetch(
  url: string, init: RequestInit | undefined, parent: AbortSignal, config: Config, tokenRequest = false,
): Promise<Response> {
  let response: Response
  try { response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.any([parent, AbortSignal.timeout(config.requestTimeoutMs)]) }) }
  catch (_error) { throw connectorFailure('network') }
  if (response.status === 429) { await response.body?.cancel(); throw connectorFailure('rate-limited') }
  if (response.status === 401) { await response.body?.cancel(); throw connectorFailure('expired') }
  if (response.status === 403) { await response.body?.cancel(); throw connectorFailure('scope') }

  const reader = response.body?.getReader(); const chunks: Uint8Array[] = []; let size = 0
  if (reader !== undefined) try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      size += next.value.byteLength
      if (size > config.maxResponseBytes) { await reader.cancel(); throw connectorFailure('invalid') }
      chunks.push(next.value)
    }
  } finally { reader.releaseLock() }
  const body = Buffer.concat(chunks)
  if (!response.ok) {
    if (tokenRequest) {
      let failure: unknown
      try { failure = JSON.parse(body.toString()) } catch (_error) { throw connectorFailure('network') }
      const parsed = z.object({ error: z.string() }).safeParse(failure)
      if (parsed.success && parsed.data.error === 'invalid_grant') throw connectorFailure('expired')
      if (parsed.success && parsed.data.error === 'invalid_scope') throw connectorFailure('scope')
    }
    throw connectorFailure('network')
  }
  return new Response(response.status === 204 ? null : body, { status: response.status, headers: response.headers })
}
