/** Feishu user-authorized calendar, document and group-message providers. */
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { actions, type Family } from './actions.ts'
import { endpoint } from './http.ts'
import { provider } from './provider.ts'

/** One separately managed Feishu resource family. */
export interface ConnectionConfig {
  /** Stable connection id, a lowercase letter followed by lowercase letters, digits or hyphens; at most 24 characters. */
  id: string
  /** Owner-visible connection title. */
  title: string
  /** Resource family exposed by this connection. */
  family: Family
  /** App ID for the dedicated Feishu application. */
  clientId: string
  /** Private credential reference containing the App Secret. */
  clientSecretRef: string
  /** Exact calendar, document or group ids admitted on every request. */
  resourceIds: string[]
  /** Expose supported mutations; each execution still requires task approval. */
  allowWrites: boolean
}
/** Explicit Feishu endpoints, account registrations and network bounds. */
export interface Config {
  /** Empty lists register no accounts. */
  connections: ConnectionConfig[]
  /** Expected authorization server issuer. */
  issuer: string
  /** Browser consent endpoint. */
  authorizationEndpoint: string
  /** OAuth v3 code exchange and refresh endpoint. */
  tokenEndpoint: string
  /** OAuth revocation endpoint. */
  revocationEndpoint: string
  /** Endpoint verifying the current user's open_id and tenant_key. */
  userInfoEndpoint: string
  /** Origin for the fixed resource API paths. */
  apiOrigin: string
  /** Permit HTTP only on explicit loopback test endpoints. */
  allowLoopbackHttp: boolean
  /** Positive per-request deadline in milliseconds. */
  requestTimeoutMs: number
  /** Positive total authorization deadline in milliseconds. */
  attemptTimeoutMs: number
  /** Maximum complete HTTP response size in bytes. */
  maxResponseBytes: number
}
/** Validate deployment choices before registering a provider. */
export const Config: Schema<Config> = Schema.object({
  connections: Schema.array(Schema.object({
    id: Schema.string().pattern(/^[a-z][a-z0-9-]{0,23}$/u).required(), title: Schema.string().required(),
    family: Schema.union(['calendar', 'documents', 'messaging']).required(), clientId: Schema.string().required(),
    clientSecretRef: Schema.string().required(), resourceIds: Schema.array(String).min(1).required(),
    allowWrites: Schema.boolean().required(),
  })).required(),
  issuer: Schema.string().required(), authorizationEndpoint: Schema.string().required(), tokenEndpoint: Schema.string().required(),
  revocationEndpoint: Schema.string().required(), userInfoEndpoint: Schema.string().required(), apiOrigin: Schema.string().required(),
  allowLoopbackHttp: Schema.boolean().required(), requestTimeoutMs: Schema.number().step(1).min(1).required(),
  attemptTimeoutMs: Schema.number().step(1).min(1).required(), maxResponseBytes: Schema.number().step(1).min(1).required(),
})
/** Shared credential, authorization and connection owners. */
export const inject = ['connectors', 'credentials', 'authorization', 'webServer']

/** Register fixed Feishu capabilities for the plugin lifetime.
 * @param ctx Owning plugin context.
 * @param config Validated destinations and admitted resources.
 */
export function apply(ctx: Context, config: Config): void {
  const destinations = [config.issuer, config.authorizationEndpoint, config.tokenEndpoint,
    config.revocationEndpoint, config.userInfoEndpoint, config.apiOrigin]
  for (const value of destinations) endpoint(value, config.allowLoopbackHttp)
  const origin = new URL(config.apiOrigin)
  if (origin.pathname !== '/' || origin.search) throw new Error('Feishu apiOrigin must contain only an origin.')
  for (const connection of config.connections) {
    if (connection.resourceIds.some(id => !id.trim() || /[\u0000-\u001f]/u.test(id))) throw new Error('Feishu resourceIds must contain nonempty resource ids.')
    const admitted = actions(connection.family, connection.resourceIds, connection.allowWrites)
    ctx.effect(() => ctx.connectors.register(provider(ctx, config, connection, admitted)), 'Feishu: connection registration')
  }
}
