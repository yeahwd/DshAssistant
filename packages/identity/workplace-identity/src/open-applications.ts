/** Private OIDC applications, revocable grants and directory authorization. */
import { randomBytes, randomUUID } from 'node:crypto'
import { generateKeyPair, exportJWK } from 'jose'
import Provider, { type Adapter, type AdapterPayload, type Configuration } from 'oidc-provider'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { z } from 'zod'
import type { GroupOffice } from './group.ts'
import { departmentBranch, indexDepartments } from './departments.ts'
import { DirectoryVisibility } from './visibility.ts'
import { IntegrationStore } from './integration-store.ts'
import { openApplication, type OpenApplication, type IntegrationId } from './integration-state.ts'
import { IntegrationError, IntegrationVault, type IntegrationLimits } from './integration-security.ts'

const input = openApplication
  .omit({ org: true, updated: true, created: true, secret: true, actor: true, actorGeneration: true })
  .extend({ revision: z.int().nonnegative() })
const storedPayload = z
  .object({
    clientId: z.string().optional(),
    accountId: z.string().optional(),
    uid: z.string().optional(),
    userCode: z.string().optional(),
    grantId: z.string().optional(),
    consumed: z.number().optional(),
    _clientRevision: z.number().optional(),
    _memberGeneration: z.number().optional(),
  })
  .loose()
/** Current application credential authority, including an optional consenting employee. */
export interface OpenApplicationGrant {
  app: OpenApplication
  user?: string
  scopes: readonly string[]
}

/** Open applications have their own credentials and never accept a management-console bearer token. */
export class OpenApplications {
  private provider: Provider | undefined
  /** Private deployment origin set before protocol requests are served. */
  origin = ''
  constructor(
    private readonly store: IntegrationStore,
    private readonly group: GroupOffice,
    private readonly vault: IntegrationVault,
    private readonly limits: IntegrationLimits,
  ) {}

  /** Create or edit an application, invalidating issued grants when its configuration changes.
   * @param token Company administrator.
   * @param org Company.
   * @param value Reviewed settings.
   * @returns Identifier and a one-time secret only for new applications.
   */
  async save(token: string, org: string, value: unknown): Promise<{ id: IntegrationId; secret?: string }> {
    const parsed = input.safeParse(value)
    if (!parsed.success) throw new IntegrationError('invalid-configuration')
    const data = parsed.data
    if (
      (data.grants.includes('refresh_token') && !data.grants.includes('authorization_code')) ||
      (data.grants.includes('authorization_code') && !data.redirects.length)
    )
      throw new IntegrationError('callback-required')
    if (data.redirects.some(url => new URL(url).searchParams.has('code') || new URL(url).searchParams.has('state')))
      throw new IntegrationError('invalid-callback')
    return this.store.write((state) => {
      const actor = this.store.admin(token, org),
        prior = state.apps.find(a => a.id === data.id)
      if ((prior && (prior.org !== org || prior.revision !== data.revision)) || (!prior && data.revision !== 0))
        throw new IntegrationError('stale-configuration', 409)
      for (const scope of [data.directoryScope, data.visibleTo]) {
        if (
          scope.departments.some(id => !this.group.hierarchy(org).departments.some(d => d.id === id)) ||
          scope.users.some(
            id => !this.store.directory.subjects().some(m => m.org === org && m.user === id && m.status === 'active'),
          )
        )
          throw new IntegrationError('scope-member-missing')
      }
      const secret = randomBytes(32).toString('base64url')
      const next: OpenApplication = {
        ...data,
        org,
        revision: (prior?.revision ?? 0) + 1,
        updated: new Date().toISOString(),
        created: prior?.created ?? new Date().toISOString(),
        secret: prior?.secret ?? this.vault.seal(secret),
        actor,
        actorGeneration: this.store.directory.enrolledMember(this.store.directory.self(token).org, actor).generation,
      }
      state.apps = [...state.apps.filter(a => a !== prior), next]
      state.oauth = state.oauth.filter(r => r.payload.clientId !== data.id)
      this.store.audit(state, org, actor, prior ? 'update-application' : 'create-application', data.id)
      return { id: data.id, ...(!prior ? { secret } : {}) }
    })
  }
  /** Rotate a client credential and revoke all tokens from its previous revision.
   * @param token Administrator.
   * @param org Company.
   * @param id Application.
   * @param revision Reviewed revision.
   * @param remove Whether to delete the application instead of rotating its secret.
   * @returns One-time replacement secret for rotation.
   */
  async revoke(token: string, org: string, id: string, revision: number, remove = false): Promise<{ secret?: string }> {
    return this.store.write((state) => {
      const actor = this.store.admin(token, org),
        app = state.apps.find(a => a.org === org && a.id === id)
      if (!app || app.revision !== revision) throw new IntegrationError('stale-configuration', 409)
      const secret = randomBytes(32).toString('base64url')
      if (remove) state.apps = state.apps.filter(a => a !== app)
      else {
        app.secret = this.vault.seal(secret)
        app.revision++
        app.updated = new Date().toISOString()
      }
      state.oauth = state.oauth.filter(r => r.payload.clientId !== id)
      this.store.audit(state, org, actor, remove ? 'remove-application' : 'rotate-application-secret', id)
      return remove ? {} : { secret }
    })
  }
  private app(id: string): OpenApplication {
    const app = this.store.read().apps.find(a => a.id === id && a.enabled)
    if (!app) throw new IntegrationError('application-disabled', 401)
    const authority = this.store.authority(app.org, app.actor, app.actorGeneration)
    this.store.directory.logout(authority)
    return app
  }
  private selected(app: OpenApplication, selection: OpenApplication['directoryScope'], user: string): boolean {
    if (selection.all || selection.users.includes(user)) return true
    const tree = indexDepartments(this.group.hierarchy(app.org).departments)
    const departments = new Set(selection.departments.flatMap(id => [...departmentBranch(tree, id)]))
    return this.group.departmentsOf(app.org, user).some(d => departments.has(d))
  }
  /** Check live application visibility for a consenting employee.
   * @param app Application.
   * @param user Employee subject.
   * @returns Whether this employee can authorize this application.
   */
  visible(app: OpenApplication, user: string): boolean {
    return (
      this.store.directory.subjects().some(m => m.org === app.org && m.user === user && m.status === 'active') &&
      this.selected(app, app.visibleTo, user)
    )
  }
  /** List directory rows allowed by the token's grant type and current company rules.
   * @param grant Verified application or employee grant.
   * @returns Immutable employee identifiers visible to this token.
   */
  members(grant: OpenApplicationGrant): string[] {
    const visibility = new DirectoryVisibility(this.store.directory, this.group)
    return this.store.directory
      .subjects()
      .filter(
        m =>
          m.org === grant.app.org &&
          m.status !== 'closed' &&
          (grant.user
            ? visibility.decision(grant.app.org, grant.user, m.user).visible
            : this.selected(grant.app, grant.app.directoryScope, m.user)),
      )
      .map(m => m.user)
  }

  private adapter(model: string): Adapter {
    const load = (
      predicate: (row: ReturnType<IntegrationStore['read']>['oauth'][number]) => boolean,
    ): AdapterPayload | undefined => {
      const row = this.store.read().oauth.find(r => r.model === model && r.expires > Date.now() && predicate(r))
      if (!row) return undefined
      const payload = storedPayload.parse(row.payload)
      try {
        if (payload.clientId && this.app(payload.clientId).revision !== payload._clientRevision) return undefined
        if (payload.accountId) {
          const member = this.store.directory.subjects().find(m => m.user === payload.accountId && m.status === 'active')
          if (!member || this.store.directory.enrolledMember(member.org, member.user).generation !== payload._memberGeneration)
            return undefined
          if (payload.clientId && !this.visible(this.app(payload.clientId), payload.accountId)) return undefined
        }
      } catch (_error) {
        return undefined
      }
      return payload
    }
    return {
      find: (id) => {
        if (model !== 'Client') return Promise.resolve(load(r => r.id === id))
        let app: OpenApplication
        try {
          app = this.app(id)
        } catch (_error) {
          return Promise.resolve(undefined)
        }
        return Promise.resolve({
          client_id: app.id,
          client_name: app.name,
          client_secret: this.vault.open(app.secret),
          grant_types: app.grants,
          response_types: app.grants.includes('authorization_code') ? ['code'] : [],
          redirect_uris: app.redirects,
          post_logout_redirect_uris: app.logoutRedirects,
          token_endpoint_auth_method: 'client_secret_basic',
          scope: [...app.scopes, ...(app.grants.includes('refresh_token') ? ['offline_access'] : [])].join(' '),
          ...(app.backchannelLogout
            ? { backchannel_logout_uri: app.backchannelLogout, backchannel_logout_session_required: true }
            : {}),
        })
      },
      findByUid: uid => Promise.resolve(load(r => r.payload.uid === uid)),
      findByUserCode: userCode => Promise.resolve(load(r => r.payload.userCode === userCode)),
      upsert: async (id, payload, expiresIn) => {
        await this.store.write((state) => {
          const data = storedPayload.parse(payload)
          if (data.clientId) data._clientRevision = this.app(data.clientId).revision
          if (data.accountId) {
            const member = this.store.directory.subjects().find(m => m.user === data.accountId && m.status === 'active')
            if (!member) throw new IntegrationError('account-revoked', 401)
            data._memberGeneration = this.store.directory.enrolledMember(member.org, member.user).generation
          }
          state.oauth = state.oauth.filter(r => r.expires > Date.now() && !(r.model === model && r.id === id))
          state.oauth.push({
            model,
            id,
            payload: data,
            expires: Date.now() + (expiresIn ?? Math.ceil(this.limits.authTtlMs / 1000)) * 1000,
          })
        })
      },
      consume: async (id) => {
        await this.store.write((state) => {
          const row = state.oauth.find(r => r.model === model && r.id === id && r.expires > Date.now())
          if (!row || row.payload.consumed) throw new IntegrationError('authorization-replayed', 401)
          row.payload.consumed = Math.floor(Date.now() / 1000)
        })
      },
      destroy: async (id) => {
        await this.store.write((state) => {
          state.oauth = state.oauth.filter(r => !(r.model === model && r.id === id))
        })
      },
      revokeByGrantId: async (grantId) => {
        await this.store.write((state) => {
          state.oauth = state.oauth.filter(r => r.payload.grantId !== grantId && !(r.model === 'Grant' && r.id === grantId))
        })
      },
    }
  }

  /** Mount a private OpenID provider with durable signing keys, adapters and mandatory PKCE.
   * @param origin Private console origin, also used by registered callbacks.
   */
  async start(origin: string): Promise<void> {
    this.origin = origin
    if (!this.store.read().signing) {
      const { privateKey } = await generateKeyPair('RS256', { extractable: true })
      const jwk = { ...(await exportJWK(privateKey)), use: 'sig', alg: 'RS256', kid: randomUUID() }
      await this.store.write((state) => {
        state.signing = this.vault.seal(JSON.stringify(jwk))
        state.cookies = this.vault.seal(randomBytes(32).toString('base64url'))
      })
    }
    const state = this.store.read()
    const config: Configuration = {
      adapter: name => this.adapter(name),
      jwks: { keys: [JSON.parse(this.vault.open(state.signing))] },
      cookies: { keys: [this.vault.open(state.cookies)], short: { sameSite: 'lax' }, long: { sameSite: 'lax' } },
      features: {
        devInteractions: { enabled: false },
        clientCredentials: { enabled: true },
        revocation: { enabled: true },
        introspection: { enabled: true },
        rpInitiatedLogout: { enabled: true },
      },
      claims: { openid: ['sub'], profile: ['name', 'preferred_username'], email: ['email'], phone: ['phone_number'] },
      scopes: ['openid', 'profile', 'email', 'phone', 'directory.read', 'directory.write', 'offline_access'],
      clientAuthMethods: ['client_secret_basic'],
      pkce: { required: () => true },
      rotateRefreshToken: true,
      issueRefreshToken: (_ctx, client, code) => client.grantTypeAllowed('refresh_token') && code.scopes.has('offline_access'),
      ttl: {
        AccessToken: (_ctx, _token, client) => this.app(client.clientId).accessTtl,
        ClientCredentials: (_ctx, _token, client) => this.app(client.clientId).accessTtl,
        IdToken: (_ctx, _token, client) => this.app(client.clientId).idTtl,
        RefreshToken: (_ctx, _token, client) => this.app(client.clientId).refreshTtl,
        Interaction: Math.ceil(this.limits.authTtlMs / 1000),
        AuthorizationCode: Math.ceil(this.limits.authTtlMs / 1000),
        Session: Math.ceil(this.limits.authTtlMs / 1000),
        Grant: (_ctx, grant) => {
          if (!grant.clientId) throw new IntegrationError('application-disabled', 401)
          return this.app(grant.clientId).refreshTtl
        },
      },
      interactions: { url: (_ctx, interaction) => '/open/interaction/' + interaction.uid },
      findAccount: (_ctx, user, token) => {
        const member = this.store.directory.subjects().find(m => m.user === user && m.status === 'active')
        if (!member || (token?.clientId && !this.visible(this.app(token.clientId), user))) return undefined
        const person = this.store.directory.enterprise().people.find(p => p.user === user)
        return {
          accountId: user,
          claims: () => ({
            sub: user,
            name: person?.name ?? user,
            preferred_username: person?.details?.username ?? user,
            ...(person?.details?.email ? { email: person.details.email } : {}),
            ...(person?.details?.phone ? { phone_number: person.details.phone } : {}),
          }),
        }
      },
      renderError: (ctx) => {
        ctx.type = 'application/json'
        ctx.body = { error: 'authorization_failed' }
      },
    }
    this.provider = new Provider(origin + '/open/oidc', config)
  }
  /** Access the active standards-based provider for its HTTP and interaction consumers.
   * @returns Initialized provider.
   */
  server(): Provider {
    if (!this.provider) throw new IntegrationError('authorization-unavailable', 503)
    return this.provider
  }
  /** Verify an opaque access token using the correct model and its live owner.
   * @param bearer Client-credentials or employee access token.
   * @param write Whether this operation changes directory state.
   * @returns Current scoped grant.
   */
  async grant(bearer: string, write = false): Promise<OpenApplicationGrant> {
    const provider = this.server()
    const token = (await provider.AccessToken.find(bearer)) ?? (await provider.ClientCredentials.find(bearer))
    if (!token?.isValid || !token.clientId || !token.scopes.has(write ? 'directory.write' : 'directory.read'))
      throw new IntegrationError('token-scope-denied', 403)
    const app = this.app(token.clientId),
      user = 'accountId' in token && typeof token.accountId === 'string' ? token.accountId : undefined
    if (write && user) throw new IntegrationError('application-token-required', 403)
    if (user && !this.visible(app, user)) throw new IntegrationError('application-not-visible', 403)
    return { app, scopes: [...token.scopes], ...(user ? { user } : {}) }
  }
  /** Resolve a consent interaction's application with current visibility.
   * @param request Original request carrying the provider's interaction cookie.
   * @param response Original response.
   * @returns Validated interaction details and application.
   */
  async interaction(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<{ details: Awaited<ReturnType<Provider['interactionDetails']>>; app: OpenApplication }> {
    const details = await this.server().interactionDetails(request, response)
    const app = this.app(z.string().parse(details.params.client_id))
    if (details.session?.accountId && !this.visible(app, details.session.accountId))
      throw new IntegrationError('application-not-visible', 403)
    return { details, app }
  }
}
