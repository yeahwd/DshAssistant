/** Independent authentication sources, account association and workbench entry points. */
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { GroupOffice } from './group.ts'
import { EnterpriseOffice } from './enterprise.ts'
import { IntegrationStore } from './integration-store.ts'
import {
  authenticationSource,
  workbenchEntry,
  type AuthenticationSource,
  type IntegrationId,
} from './integration-state.ts'
import { AuthenticationProtocols, type IdentityChallenge, type VerifiedIdentity } from './authentication-providers.ts'
import {
  IntegrationError,
  IntegrationVault,
  integrationDigest,
  mappedField,
  integrationEndpoint,
  type IntegrationLimits,
} from './integration-security.ts'
import { memberAlias } from './member-profile.ts'

const sourceInput = authenticationSource
  .omit({
    org: true,
    updated: true,
    bindings: true,
    actor: true,
    actorGeneration: true,
  })
  .extend({ revision: z.int().nonnegative() })
const benchInput = workbenchEntry.omit({ org: true, updated: true }).extend({ revision: z.int().nonnegative() })
type Pending = {
  source: IntegrationId
  revision: number
  challenge: IdentityChallenge
  workbench?: {
    id: IntegrationId
    revision: number
    landing: 'assistants' | 'knowledge' | 'account'
  }
}

/** Public callbacks consume challenges once and recheck provider state before issuing a local session. */
export class IdentityConnections {
  private readonly pending = new Map<string, Pending>()
  private associations = Promise.resolve()
  /** Protocol clients share this owner's pending login lifetime. */
  readonly protocols: AuthenticationProtocols
  constructor(
    private readonly store: IntegrationStore,
    private readonly group: GroupOffice,
    private readonly vault: IntegrationVault,
    private readonly limits: IntegrationLimits,
  ) {
    this.protocols = new AuthenticationProtocols(limits)
  }

  /** Save an independent authentication source without returning its private credential.
   * @param token Company administrator.
   * @param org Company.
   * @param input Protocol endpoints, association rules and optional replacement secret.
   * @returns Source identifier and new revision.
   */
  async save(token: string, org: string, input: unknown): Promise<{ id: IntegrationId; revision: number }> {
    const parsed = sourceInput.safeParse(input)
    if (!parsed.success) throw new IntegrationError('invalid-configuration')
    const data = parsed.data
    if (data.enabled) {
      if (data.provider === 'wecom') throw new IntegrationError('provider-unavailable', 503)
      if (['feishu', 'dingtalk'].includes(data.provider) && !data.tenantId)
        throw new IntegrationError('tenant-required')
      if (data.unmatched === 'create' && !data.department) throw new IntegrationError('department-required')
      if (['ldap', 'ad'].includes(data.provider)) {
        const url = URL.parse(data.authorizationEndpoint)
        if (
          !url ||
          !['ldaps:', 'ldap:'].includes(url.protocol) ||
          !this.limits.allowedOrigins.includes(url.protocol + '//' + url.host)
        )
          throw new IntegrationError('endpoint-not-allowed')
        if (!data.clientId || !data.baseDN) throw new IntegrationError('invalid-configuration')
      } else {
        integrationEndpoint(data.authorizationEndpoint, this.limits)
        if (data.provider !== 'cas' && !data.clientId) throw new IntegrationError('invalid-configuration')
        if (['jwt', 'saml', 'oidc', 'entra'].includes(data.provider) && !data.issuer)
          throw new IntegrationError('invalid-configuration')
        if (['jwt', 'saml'].includes(data.provider) && !data.publicKey)
          throw new IntegrationError('public-key-required')
        if (['oidc', 'entra', 'oauth2', 'feishu', 'dingtalk', 'wecom', 'cas'].includes(data.provider))
          integrationEndpoint(data.tokenEndpoint, this.limits)
        if (['oidc', 'entra'].includes(data.provider)) {
          integrationEndpoint(data.jwksUri, this.limits)
          if (!data.scope.split(' ').includes('openid')) throw new IntegrationError('openid-required')
        }
        if (['oauth2', 'feishu', 'dingtalk', 'wecom'].includes(data.provider))
          integrationEndpoint(data.userinfoEndpoint, this.limits)
      }
    }
    return this.store.write((state) => {
      const actor = this.store.admin(token, org),
        prior = state.auth.find(s => s.id === data.id)
      if ((prior && (prior.org !== org || prior.revision !== data.revision)) || (!prior && data.revision !== 0))
        throw new IntegrationError('stale-configuration', 409)
      if (
        prior &&
        (prior.provider !== data.provider ||
          (prior.bindings.length > 0 &&
            (prior.issuer !== data.issuer || prior.clientId !== data.clientId || prior.tenantId !== data.tenantId)))
      )
        throw new IntegrationError('replace-source-required', 409)
      if (data.department && !this.group.hierarchy(org).departments.some(d => d.id === data.department))
        throw new IntegrationError('department-missing')
      if (
        data.enabled &&
        ['feishu', 'dingtalk', 'ldap', 'ad'].includes(data.provider) &&
        !data.secret &&
        (!prior || !this.vault.open(prior.secret))
      )
        throw new IntegrationError('credential-required')
      const next: AuthenticationSource = {
        ...data,
        org,
        secret: data.secret ? this.vault.seal(data.secret) : (prior?.secret ?? this.vault.seal('')),
        revision: (prior?.revision ?? 0) + 1,
        updated: new Date().toISOString(),
        bindings: prior?.bindings ?? [],
        actor,
        actorGeneration: this.store.directory.enrolledMember(this.store.directory.self(token).org, actor).generation,
      }
      state.auth = [...state.auth.filter(s => s.id !== data.id), next]
      this.store.audit(state, org, actor, 'save-authentication', next.id)
      for (const [cookie, pending] of this.pending) if (pending.source === next.id) this.pending.delete(cookie)
      return { id: next.id, revision: next.revision }
    })
  }
  /** Remove a source after its workbench consumers have been removed.
   * @param token Administrator.
   * @param org Company.
   * @param id Source identifier.
   * @param revision Reviewed revision.
   */
  async remove(token: string, org: string, id: string, revision: number): Promise<void> {
    await this.store.write((state) => {
      const actor = this.store.admin(token, org),
        source = state.auth.find(s => s.id === id && s.org === org)
      if (!source || source.revision !== revision) throw new IntegrationError('stale-configuration', 409)
      if (state.workbenches.some(b => b.source === id)) throw new IntegrationError('workbench-reference', 409)
      state.auth = state.auth.filter(s => s !== source)
      for (const [cookie, pending] of this.pending) if (pending.source === id) this.pending.delete(cookie)
      this.store.audit(state, org, actor, 'remove-authentication', id)
    })
  }
  /** Save a workbench using an existing authentication source and a local landing page.
   * @param token Administrator.
   * @param org Company.
   * @param input Workbench fields.
   * @returns Saved identifier.
   */
  async saveWorkbench(token: string, org: string, input: unknown): Promise<{ id: IntegrationId }> {
    const parsed = benchInput.safeParse(input)
    if (!parsed.success) throw new IntegrationError('invalid-configuration')
    const data = parsed.data
    return this.store.write((state) => {
      const actor = this.store.admin(token, org),
        prior = state.workbenches.find(b => b.id === data.id)
      if ((prior && (prior.org !== org || prior.revision !== data.revision)) || (!prior && data.revision !== 0))
        throw new IntegrationError('stale-configuration', 409)
      if (!state.auth.some(s => s.id === data.source && s.org === org && (!data.enabled || s.enabled)))
        throw new IntegrationError('authentication-source-required')
      state.workbenches = [
        ...state.workbenches.filter(b => b !== prior),
        {
          ...data,
          org,
          revision: (prior?.revision ?? 0) + 1,
          updated: new Date().toISOString(),
        },
      ]
      this.store.audit(state, org, actor, 'save-workbench', data.id)
      return { id: data.id }
    })
  }
  /** Remove a workbench and reject its pending sign-ins.
   * @param token Administrator.
   * @param org Company.
   * @param id Workbench.
   * @param revision Reviewed revision.
   */
  async removeWorkbench(token: string, org: string, id: string, revision: number): Promise<void> {
    await this.store.write((state) => {
      const actor = this.store.admin(token, org),
        entry = state.workbenches.find(b => b.id === id && b.org === org)
      if (!entry || entry.revision !== revision) throw new IntegrationError('stale-configuration', 409)
      state.workbenches = state.workbenches.filter(b => b !== entry)
      this.store.audit(state, org, actor, 'remove-workbench', id)
    })
  }
  private source(id: string, revision?: number): AuthenticationSource {
    const source = this.store.read().auth.find(s => s.id === id && s.enabled)
    if (!source || (revision !== undefined && source.revision !== revision))
      throw new IntegrationError('authentication-source-disabled', 401)
    return source
  }
  /** Start a source or workbench login without exposing its secret to the browser.
   * @param id Authentication source or workbench identifier.
   * @param origin Configured private origin.
   * @param workbench Whether the entry is a workbench.
   * @returns Cookie and upstream location; LDAP sources return a local password-form location.
   */
  async begin(
    id: string,
    origin: string,
    workbench = false,
  ): Promise<{ cookie: string; location: string; saml: boolean }> {
    for (const [cookie, row] of this.pending) if (row.challenge.expires <= Date.now()) this.pending.delete(cookie)
    if (this.pending.size >= this.limits.maxPending) throw new IntegrationError('too-many-logins', 429)
    const entry = workbench ? this.store.read().workbenches.find(b => b.id === id && b.enabled) : undefined
    if (workbench && !entry) throw new IntegrationError('workbench-disabled', 401)
    const source = this.source(entry?.source ?? id),
      callback = origin + '/identity/callback/' + source.id,
      cookie = randomBytes(32).toString('base64url')
    let challenge: IdentityChallenge, location: string
    if (source.provider === 'ldap' || source.provider === 'ad') {
      challenge = {
        state: randomBytes(24).toString('base64url'),
        nonce: '',
        verifier: '',
        callback,
        expires: Date.now() + this.limits.authTtlMs,
      }
      location = '/identity/password/' + source.id
    } else ({ challenge, location } = await this.protocols.begin(source, this.vault.open(source.secret), callback))
    this.source(source.id, source.revision)
    if (this.pending.size >= this.limits.maxPending) throw new IntegrationError('too-many-logins', 429)
    this.pending.set(cookie, {
      source: source.id,
      revision: source.revision,
      challenge,
      ...(entry
        ? {
          workbench: {
            id: entry.id,
            revision: entry.revision,
            landing: entry.landing,
          },
        }
        : {}),
    })
    return { cookie, location, saml: source.provider === 'saml' }
  }
  /** Read a pending LDAP form's CSRF challenge, requiring the same browser cookie.
   * @param id Source identifier.
   * @param cookie Opaque pending browser cookie.
   * @returns State to echo in the password form.
   */
  passwordState(id: string, cookie: string): string {
    const pending = this.pending.get(cookie)
    if (!pending || pending.source !== id || pending.challenge.expires <= Date.now())
      throw new IntegrationError('authentication-expired', 401)
    this.source(id, pending.revision)
    return pending.challenge.state
  }
  /** Consume and verify an external callback before associating it with one local account.
   * @param id Source identifier from the exact callback route.
   * @param cookie Bound browser cookie.
   * @param params Callback fields or LDAP username and password.
   * @returns Local session and selected local workbench landing page.
   */
  async finish(id: string, cookie: string, params: URLSearchParams): Promise<{ session: string; landing?: string }> {
    const pending = this.pending.get(cookie)
    this.pending.delete(cookie)
    if (!pending || pending.source !== id || pending.challenge.expires <= Date.now())
      throw new IntegrationError('authentication-expired', 401)
    const current = () => {
      this.source(id, pending.revision)
      const workbench = pending.workbench
      if (
        workbench &&
        !this.store
          .read()
          .workbenches.some(b => b.id === workbench.id && b.enabled && b.revision === workbench.revision)
      )
        throw new IntegrationError('workbench-disabled', 401)
    }
    current()
    const source = this.source(id),
      secret = this.vault.open(source.secret)
    let identity: VerifiedIdentity
    try {
      if (['ldap', 'ad'].includes(source.provider)) {
        if (params.get('state') !== pending.challenge.state) throw new IntegrationError('authentication-rejected', 401)
        identity = await this.protocols.password(
          source,
          secret,
          params.get('username') ?? '',
          params.get('password') ?? '',
        )
      } else identity = await this.protocols.finish(source, secret, pending.challenge, params)
    } catch (_error) {
      throw new IntegrationError('authentication-rejected', 401)
    }
    current()
    const result = this.associations.then(async () => {
      current()
      const replay = identity.replay
      if (replay)
        await this.store.write((state) => {
          state.replay = state.replay.filter(row => row.expires > Date.now())
          if (state.replay.some(row => row.key === identity.replay))
            throw new IntegrationError('assertion-replayed', 401)
          state.replay.push({
            key: replay,
            expires: Date.now() + (source.maxAgeSeconds + source.clockSkewSeconds) * 1000,
          })
        })
      const user = await this.associate(this.source(id), identity)
      return this.store.directory.verifiedLogin(user, current)
    })
    this.associations = result.then(
      () => undefined,
      () => undefined,
    )
    return {
      session: await result,
      ...(pending.workbench ? { landing: pending.workbench.landing } : {}),
    }
  }
  private async associate(source: AuthenticationSource, identity: VerifiedIdentity): Promise<string> {
    const directory = this.store.directory,
      bound = source.bindings.find(b => b.subject === identity.subject)
    if (bound) {
      if (directory.enrolledMember(source.org, bound.user).generation !== bound.generation)
        throw new IntegrationError('account-binding-revoked', 401)
      return bound.user
    }
    const state = directory.enterprise(),
      candidates = directory
        .subjects()
        .filter(m => m.org === source.org && m.status === 'active')
        .filter((member) => {
          const details = state.people.find(p => p.user === member.user)?.details
          return source.rules.some(group =>
            group.every((rule) => {
              const incoming = mappedField(identity.attributes, rule),
                local = rule.target === 'userId' ? (details?.userId ?? member.user) : details?.[rule.target]
              return !!incoming && !!local && memberAlias(incoming) === memberAlias(local)
            }),
          )
        })
    if (candidates.length > 1) throw new IntegrationError('ambiguous-account', 409)
    let user = candidates[0]?.user as string | undefined
    if (!user) {
      if (source.unmatched !== 'create' || !source.department) throw new IntegrationError('account-unmatched', 401)
      const token = this.store.authority(source.org, source.actor, source.actorGeneration)
      try {
        const form = new URLSearchParams({
          name: '',
          userId: '',
          username: '',
          phone: '',
          email: '',
          employeeNumber: '',
          position: '',
          joinedOn: '',
          department: source.department,
          otherDepartments: '',
          seat: 'keep',
          requestId: source.id,
        })
        for (const mapping of source.mapping) form.set(mapping.target, mappedField(identity.attributes, mapping))
        const digest = integrationDigest([source.id, identity.subject])
        form.set(
          'requestId',
          [
            digest.slice(0, 8),
            digest.slice(8, 12),
            '4' + digest.slice(13, 16),
            'a' + digest.slice(17, 20),
            digest.slice(20, 32),
          ].join('-'),
        )
        user = (await new EnterpriseOffice(directory, this.group).synchronizeMember(token, source.org, form)).user
      } finally {
        directory.logout(token)
      }
    }
    const local = user,
      generation = directory.enrolledMember(source.org, local).generation
    await this.store.write((next) => {
      const current = next.auth.find(s => s.id === source.id && s.revision === source.revision && s.enabled)
      if (!current) throw new IntegrationError('authentication-source-disabled', 401)
      if (current.bindings.some(b => b.subject === identity.subject || b.user === local))
        throw new IntegrationError('account-already-bound', 409)
      current.bindings.push({
        subject: identity.subject,
        user: local,
        generation,
      })
      this.store.audit(next, source.org, local, 'associate-authentication', source.id)
    })
    return local
  }
  /** Drain association writes and discard unused browser challenges. */
  async stop(): Promise<void> {
    this.pending.clear()
    await this.associations
    this.protocols.clear()
  }
}
