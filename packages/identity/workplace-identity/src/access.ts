/** Local workplace directory, durable administration and live session authority. */
import { createHash, createHmac, randomUUID, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { defineDomain, type Domain } from '@deepseek-ai/dsh-storage-domain'
import type { Branded } from '@deepseek-ai/dsh-brand'
import { SessionId } from '@deepseek-ai/dsh-session'

import {
  accountName,
  enterpriseSchema,
  initialEnterprise,
  passwordHash,
  type EnterpriseState,
  type CompanyAsset,
} from './enterprise-state.ts'
import { initialPolicy, policyRules } from './policy.ts'
import { memberAlias, memberAliases } from './member-profile.ts'

const identity = accountName
const userId = identity.transform(value => value as Branded<'WorkplaceUserId'>)
const orgId = identity.transform(value => value as Branded<'WorkplaceOrganizationId'>)
const seat = z.object({ user: userId, org: orgId, role: z.enum(['admin', 'member']) })
const member = seat.extend({ status: z.enum(['active', 'revoked', 'closed']) })
const record = z.object({
  org: orgId,
  actor: userId,
  subject: userId,
  action: z.enum(['revoke', 'restore', 'close', 'promote', 'demote']),
  time: z.iso.datetime(),
})
const policy = policyRules.extend({ org: orgId, revision: z.int().positive() })
const policyEvent = z.object({
  org: orgId,
  actor: userId,
  time: z.iso.datetime(),
  revision: z.int(),
  result: z.enum(['applied', 'denied', 'conflict']),
})
const directory = z
  .object({
    enterprise: enterpriseSchema.optional(),
    members: z.array(member),
    audit: z.array(record),
    policies: z.array(policy).optional(),
    policyAudit: z.array(policyEvent).optional(),
    bindings: z.array(z.object({ session: z.string().min(1), user: userId })),
  })
  .refine(
    state =>
      new Set(state.members.map(row => row.user)).size === state.members.length &&
      new Set(state.bindings.map(row => row.session)).size === state.bindings.length,
    'Duplicate workplace identity',
  )
const seed = seat
  .extend({
    keyDigest: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
    passwordHash: passwordHash.optional(),
  })
  .strict()
  .refine(account => !(account.keyDigest && account.passwordHash), 'Choose one login credential per account')

/** Bootstrap file entries. A subject belongs to one organization in the local directory. */
export const accountsSchema = z
  .array(seed)
  .min(1)
  .refine(
    accounts =>
      new Set(accounts.map(row => row.user)).size === accounts.length &&
      new Set(accounts.map(row => row.org)).size ===
        new Set(accounts.filter(row => row.role === 'admin').map(row => row.org)).size,
    'Each subject must be unique and each organization needs an administrator',
  )

/** One atomically replaced directory and audit trail. Sessions and access keys are never written here. */
export const workplaceDomain = defineDomain({
  name: 'workplace_accounts',
  version: 6,
  compatibleVersions: [1, 2, 3, 4, 5],
  tables: {},
  global: { schema: directory, initial: directory.parse({ members: [], audit: [], bindings: [] }) },
})

type Account = z.infer<typeof seed>
type Member = z.infer<typeof member>
type Rules = z.infer<typeof policyRules> & { revision: number }
type History = z.infer<typeof policyEvent>[]
type State = z.infer<typeof directory>
type Op = z.infer<typeof record>['action']

/** An adapter authenticates a credential and returns an immutable, pre-provisioned subject. */
export interface Authenticator {
  /** Authenticate credentials supplied through the local sign-in form.
   * @param login Claimed account name.
   * @param key Login credential.
   * @returns Verified directory subject or undefined.
   */
  authenticate(login: string, key: string, override?: string): Promise<string | undefined>
  /** Supports locally managed password verifiers. */
  local?: boolean
}

/** Hash a new private password with a fresh salt.
 * @param password Password supplied by the account owner or provisioning administrator.
 * @returns Encoded local verifier.
 */
export async function hashPassword(password: string): Promise<string> {
  if (password.length < 12 || Buffer.byteLength(password) > 1024) throw new AccessError(400)
  const salt = randomBytes(16)
  return 'scrypt-v1:' + salt.toString('hex') + ':' + (await passwordDigest(password, salt)).toString('hex')
}

function passwordDigest(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 }, (error, result) => {
      if (error) reject(error)
      else resolve(result)
    })
  })
}

/** Verify a provisioned salted password hash or a legacy high-entropy access key.
 * @param accounts Provisioned subjects and their private verification records.
 * @returns Identity adapter for this installation.
 */
export function localAuthenticator(accounts: readonly Account[]): Authenticator {
  const digests = new Map<string, Buffer>()
  const passwords = new Map<string, { salt: Buffer; digest: Buffer; failures: number; retryAfter: number }>()
  for (const account of accounts) {
    if (account.passwordHash) {
      const [, salt = '', digest = ''] = account.passwordHash.split(':')
      passwords.set(account.user, {
        salt: Buffer.from(salt, 'hex'),
        digest: Buffer.from(digest, 'hex'),
        failures: 0,
        retryAfter: 0,
      })
    } else if (account.keyDigest) digests.set(account.user, Buffer.from(account.keyDigest, 'hex'))
    else throw new Error('Local accounts require keyDigest or passwordHash')
  }
  let pending = 0
  const overrides = new Map<string, { encoded: string; record: NonNullable<ReturnType<typeof passwords.get>> }>()
  return {
    local: true,
    async authenticate(login, key, override) {
      let record = passwords.get(login)
      if (override) {
        let saved = overrides.get(login)
        if (saved?.encoded !== override) {
          const [, salt = '', digest = ''] = override.split(':')
          saved = {
            encoded: override,
            record: { salt: Buffer.from(salt, 'hex'), digest: Buffer.from(digest, 'hex'), failures: 0, retryAfter: 0 },
          }
          overrides.set(login, saved)
        }
        record = saved.record
      }
      if (record) {
        if (!key || Buffer.byteLength(key) > 1024 || record.retryAfter > Date.now()) return undefined
        if (pending >= 2) throw new AccessError(429)
        pending++
        try {
          if (timingSafeEqual(record.digest, await passwordDigest(key, record.salt))) {
            record.failures = 0
            record.retryAfter = 0
            return login
          }
          if (++record.failures >= 5) {
            record.retryAfter = Date.now() + 60_000
            record.failures = 0
          }
          return undefined
        } finally {
          pending--
        }
      }
      const expected = digests.get(login)
      if (!/^[a-f0-9]{64}$/u.test(key) || !expected) return undefined
      return timingSafeEqual(expected, createHash('sha256').update(key).digest()) ? login : undefined
    },
  }
}

/** Failures returned to the organization client without private directory data. */
export class AccessError extends Error {
  constructor(readonly status: 400 | 401 | 403 | 409 | 429 | 503) {
    super('Workplace operation refused')
  }
}

import { WorkplacePermissions } from './role-permissions.ts'
import type { DirectorySeats } from './seats.ts'

interface Login {
  user: Member['user']
  ends: number
  cancel: AbortController
  timer: NodeJS.Timeout
}

/** Resource methods derive identity from live sessions. Only trusted host consumers bind an agent. */
export class Directory {
  private readonly reviewKey = randomBytes(32)
  private readonly sessions = new Map<string, Login>()
  private readonly agents = new Map<SessionId, string>()
  private readonly observers = new Set<{ org: string; update: () => void }>()
  private tail = Promise.resolve()
  private stopped = false

  constructor(
    private readonly db: Pick<Domain<typeof workplaceDomain>, 'global'>,
    private readonly auth: Authenticator,
    private readonly ttl: number,
    private readonly limit: number,
    readonly governed = false,
    private readonly delegated?: (member: Readonly<Member>, org: string) => boolean,
    private readonly groupBaseline?: (org: string) => z.infer<typeof policyRules> | undefined,
    private readonly auditReader?: (actor: Readonly<Member>) => boolean,
    private readonly admission?: (org: string, user: string) => boolean,
    private readonly requiresHandover?: (org: string, user: string) => boolean,
    private readonly invitationPolicy?: (org: string) => boolean,
    private readonly seatOwner?: () => DirectorySeats | undefined,
    private readonly visible?: (org: string, viewer: string, target: string) => boolean,
    private readonly memberWriter?: (token: string, org: string, target: string) => boolean,
    readonly permissions = new WorkplacePermissions(),
    private readonly moduleAccess?: (token: string, org: string, permission: string) => boolean,
  ) {}

  /** Check a registered module permission at the live service owner.
   * @param token Login session.
   * @param org Company.
   * @param permission Registered module action.
   * @returns Whether this actor has an unrestricted company grant.
   */
  permitsModule(token: string, org: string, permission: string): boolean {
    return this.permissions.list().some(p => p.id === permission) &&
      (this.managesCompany(token, org) || !!this.moduleAccess?.(token, org, permission))
  }

  /** Check an explicit module role independently of the built-in administrator.
   * @param token Current login.
   * @param org Company.
   * @param permission Registered module action.
   * @returns Whether a custom role grants the company action.
   */
  rolePermits(token: string, org: string, permission: string): boolean {
    return this.permissions.list().some(p => p.id === permission) && !!this.moduleAccess?.(token, org, permission)
  }

  /** Check whether the company permits issuing or accepting new document invitations.
   * @param org Resource owner's company.
   * @returns Effective sharing policy.
   */
  allowsInvitations(org: string): boolean {
    return this.invitationPolicy?.(org) ?? true
  }

  /** Seed the directory on its first open.
   * @param accounts Initial members.
   * @returns Resolves after durable initialization.
   */
  async bootstrap(accounts: readonly Account[]): Promise<void> {
    if (!this.governed && this.db.global.get().policies?.length)
      throw new Error('Enable governance to reopen this workplace directory')
    if (this.db.global.get().members.length) return
    await this.db.global.set({
      members: accounts.map(({ user, org, role }) => ({ user, org, role, status: 'active' })),
      audit: [],
      bindings: [],
    })
  }

  /** Whether the configured authenticator accepts local password provisioning. */
  get localPasswords(): boolean {
    return this.auth.local === true
  }

  /** Bind a preview to this installation process and its reviewed policy state.
   * @param input Canonical proposed change and authorization revisions.
   * @returns Opaque review identifier.
   */
  reviewId(input: string): string {
    return createHmac('sha256', this.reviewKey).update(input).digest('hex')
  }

  /** Current revision of the account and entitlement ledger. */
  get accessRevision(): number {
    return this.db.global.get().enterprise?.revision ?? 0
  }

  /** Serialize directory and department writes against the same reviewed membership.
   * @param write Operation that rechecks authorization before committing.
   * @returns The result or the original failure.
   */
  serialize<T>(write: () => Promise<T>): Promise<T> {
    const result = this.tail.then(write)
    this.tail = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  /** Read detached private provisioning state for the host's identity services.
   * @returns Current records, with an empty ledger on legacy installations.
   */
  enterprise(): EnterpriseState {
    return structuredClone(this.db.global.get().enterprise ?? initialEnterprise())
  }

  /** Read immutable identifiers and statuses for the trusted company authorization service.
   * @returns Detached members across the installation.
   */
  subjects(): Member[] {
    return this.db.global.get().members.map(row => ({ ...row }))
  }

  /** Commit provisioning and new members in the caller's serialized write.
   * @param enterprise Reviewed and updated private ledger.
   * @param additions Validated members to provision.
   */
  async saveEnterprise(enterprise: EnterpriseState, additions: { user: string; org: string }[] = []): Promise<void> {
    const state = this.db.global.get()
    const added = additions.map(row => member.parse({ ...row, role: 'member', status: 'active' }))
    this.seatOwner?.()?.prepare(enterprise, [...state.members, ...added])
    await this.db.global.set({ ...state, members: [...state.members, ...added], enterprise })
  }

  /** Commit reviewed administrator changes with the role ledger in the caller's serialized write.
   * @param enterprise Updated role definitions, assignments and audit receipt.
   * @param org Target company.
   * @param actor Authenticated company administrator.
   * @param grants Active accounts gaining the built-in administrator role.
   * @param removals Active accounts losing the built-in administrator role.
   */
  async saveRoleAdministrators(
    enterprise: EnterpriseState, org: string, actor: string, grants: string[], removals: string[],
  ): Promise<void> {
    const state = this.db.global.get()
    const members = state.members.map(row => row.org !== org ? row : {
      ...row,
      role: grants.includes(row.user) ? 'admin' as const : removals.includes(row.user) ? 'member' as const : row.role,
    })
    if (!members.some(row => row.org === org && row.status === 'active' && row.role === 'admin')) throw new AccessError(409)
    const changes = [
      ...grants.map(subject => ({ subject, action: 'promote' as const })),
      ...removals.map(subject => ({ subject, action: 'demote' as const })),
    ]
    await this.db.global.set({
      ...state, enterprise, members,
      audit: [...state.audit, ...changes.map(change => record.parse({ ...change, org, actor, time: new Date().toISOString() }))],
    })
    for (const watch of this.observers) if (watch.org === org) watch.update()
  }

  /** Resolve the registered custodian without changing the backing object's identity.
   * @param org Resource company.
   * @param kind Company resource type.
   * @param origin Original document owner or assistant requester.
   * @param id Immutable resource identifier.
   * @returns Current custody record if registered.
   */
  custody(org: string, kind: CompanyAsset['kind'], origin: string, id: string): CompanyAsset | undefined {
    const row = this.db.global
      .get()
      .enterprise?.assets?.find(a => a.org === org && a.kind === kind && a.origin === origin && a.id === id)
    return row && { ...row }
  }

  /** Read the department assigned when an account was first provisioned.
   * @param user Stable employee account.
   * @returns Initial department identifier.
   */
  initialDepartment(user: string): string | undefined {
    return this.db.global.get().enterprise?.people.find(row => row.user === user)?.department
  }

  /** Resolve current employee eligibility, preserving existing active accounts on migration.
   * @param user Stable subject.
   * @returns Whether the account can consume company model grants.
   */
  entitled(user: string): boolean {
    const state = this.db.global.get()
    const row = state.enterprise?.people.find(person => person.user === user)
    return (
      state.members.some(person => person.user === user && person.status === 'active') &&
      (this.seatOwner?.()?.eligible(user) ?? row?.entitled ?? !row?.created)
    )
  }

  /** Record the first completed upstream response for an enrolled employee.
   * @param user Previously authorized employee.
   */
  async recordFirstCall(user: string): Promise<void> {
    if (this.db.global.get().enterprise?.people.find(row => row.user === user)?.firstCall) return
    await this.serialize(async () => {
      const state = this.enterprise(),
        person = state.people.find(row => row.user === user)
      if (person?.firstCall) return
      const firstCall = new Date().toISOString()
      if (person) person.firstCall = firstCall
      else state.people.push({ user, firstCall })
      await this.saveEnterprise(state)
    })
  }

  /** Invalidate all current workplace sessions for one stable account.
   * @param user Subject whose credentials or status changed.
   */
  invalidate(user: string): void {
    for (const [key, session] of this.sessions) if (session.user === user) this.logout(key)
  }

  private loginSubject(login: string, org?: string): string {
    if (!this.localPasswords) return login
    const state = this.db.global.get(),
      profiles = state.enterprise?.people ?? []
    const exact = state.members.find(member => member.user === login && (!org || member.org === org))
    if (exact) return exact.user
    const matches = state.members.filter(
      m =>
        (!org || m.org === org) &&
        (m.user === login ||
          memberAliases(profiles.find(p => p.user === m.user)?.details).includes(memberAlias(login))),
    )
    const [match] = matches
    if (matches.length !== 1 || !match) throw new AccessError(401)
    return match.user
  }

  /** Replace a temporary password before the user's first private login.
   * @param user Account name.
   * @param temporary Administrator-issued password.
   * @param password New password chosen by the employee.
   * @param org Optional company scope for otherwise ambiguous login aliases.
   */
  async activate(user: string, temporary: string, password: string, org?: string): Promise<void> {
    user = this.loginSubject(user, org)
    const credential = this.enterprise().people.find(row => row.user === user && row.temporary)?.credential
    if (!this.localPasswords || !credential || !(await this.auth.authenticate(user, temporary, credential)))
      throw new AccessError(401)
    if (password === temporary) throw new AccessError(400)
    const digest = await hashPassword(password)
    await this.serialize(async () => {
      const state = this.enterprise(),
        person = state.people.find(row => row.user === user)
      if (
        !person?.temporary ||
        person.credential !== credential ||
        !this.subjects().some(row => row.user === user && row.status === 'active')
      )
        throw new AccessError(401)
      person.credential = digest
      person.temporary = false
      await this.saveEnterprise(state)
      this.invalidate(user)
    })
  }

  /** Open a time-limited session for an active member.
   * @param name Claimed account.
   * @param key Login credential.
   * @param org Optional company scope for otherwise ambiguous login aliases.
   * @returns Opaque session handle.
   */
  async login(name: string, key: string, org?: string): Promise<string> {
    name = this.loginSubject(name, org)
    const profile = this.enterprise().people.find(row => row.user === name)
    if (profile?.created && !profile.credential) throw new AccessError(401)
    const verified = await this.auth.authenticate(name, key, profile?.credential)
    if (!verified) throw new AccessError(401)
    return this.serialize(async () => {
      const person = this.enterprise().people.find(row => row.user === verified)
      if (person?.credential !== profile?.credential || person?.temporary) throw new AccessError(401)
      return this.recordLogin(verified)
    })
  }

  /** Complete a verified enterprise sign-in using the same login and seat policies as local credentials.
   * @param subject Immutable local employee verified by an installed identity provider.
   * @param current Recheck the provider and its grant immediately before and after persistence.
   * @returns Current workplace session; a revoked provider cannot retain the issued session.
   */
  async verifiedLogin(subject: string, current: () => void): Promise<string> {
    return this.serialize(async () => {
      current()
      const token = await this.recordLogin(subject)
      try { current(); return token }
      catch (error) { this.logout(token); throw error }
    })
  }

  private async recordLogin(verified: string): Promise<string> {
    if (!this.governed) return this.openSession(verified)
    const state = this.db.global.get(), enterprise = this.enterprise(), person = enterprise.people.find(row => row.user === verified)
    const token = this.openSession(verified), time = new Date().toISOString()
    try {
      if (person) { person.firstLogin ??= time; person.lastLogin = time }
      else enterprise.people.push({ user: verified, firstLogin: time, lastLogin: time })
      this.seatOwner?.()?.prepare(enterprise, state.members, verified)
      await this.db.global.set({ ...state, enterprise })
      return token
    } catch (error) { this.logout(token); throw error }
  }

  /** Issue a session after a trusted identity adapter verifies the pre-provisioned subject.
   * @param subject Verified local subject.
   * @returns Opaque workplace session handle.
   */
  openSession(subject: string | undefined): string {
    if (this.stopped) throw new AccessError(503)
    const user = this.db.global.get().members.find(row => row.user === subject && row.status === 'active')
    if (!user) throw new AccessError(401)
    if (this.admission && !this.admission(user.org, user.user)) throw new AccessError(403)
    if (this.sessions.size >= this.limit) throw new AccessError(429)
    const token = randomBytes(32).toString('hex')
    const timer = setTimeout(() => {
      this.logout(token)
    }, this.ttl)
    this.sessions.set(token, {
      user: user.user,
      ends: Date.now() + this.ttl,
      cancel: new AbortController(),
      timer: timer.unref(),
    })
    return token
  }

  /** Count employee logins that a reviewed company departure would invalidate.
   * @param token Current company administrator.
   * @param org Employee company.
   * @param user Employee whose access will end.
   * @returns Unexpired active logins.
   */
  affectedSessions(token: string, org: string, user: string): number {
    if (!this.managesCompany(token, org) || !this.subjects().some(m => m.org === org && m.user === user))
      throw new AccessError(403)
    return Array.from(this.sessions.values()).filter(s => s.user === user && s.ends > Date.now()).length
  }

  /** End the session and abort its streams.
   * @param token Session handle.
   */
  logout(token: string): void {
    const session = this.sessions.get(token)
    if (!session) return
    this.sessions.delete(token)
    clearTimeout(session.timer)
    for (const [id, bound] of this.agents) if (bound === token) this.agents.delete(id)
    session.cancel.abort()
  }

  private session(token: string): Login {
    const session = this.sessions.get(token)
    if (this.stopped || !session || session.ends <= Date.now()) throw new AccessError(401)
    return session
  }

  /** Read the live account.
   * @param token Session handle.
   * @returns Current active membership.
   */
  self(token: string): Readonly<Member> {
    const { user } = this.session(token)
    const actor = this.db.global.get().members.find(row => row.user === user && row.status === 'active')
    if (!actor || (this.admission && !this.admission(actor.org, actor.user))) throw new AccessError(403)
    return { ...actor }
  }

  /** Resolve a previously enrolled account for background delivery and device authentication.
   * @param org Original organization.
   * @param user Original subject.
   * @returns Active member and generation invalidated by revocation or closure.
   */
  enrolledMember(org: string, user: string): { member: Readonly<Member>; generation: number } {
    const state = this.db.global.get()
    const member = state.members.find(row => row.org === org && row.user === user && row.status === 'active')
    if (this.stopped || !member) throw new AccessError(403)
    return {
      member: { ...member },
      generation: state.audit.filter(
        row => row.org === org && row.subject === user && (row.action === 'revoke' || row.action === 'close'),
      ).length,
    }
  }

  /** Check whether a suspended enrollment still matches its departure, including after a later rehire.
   * @param org Company.
   * @param user Departed employee.
   * @param generation Enrollment generation immediately before suspension.
   * @returns Whether this is the same suspension.
   */
  departedEnrollment(org: string, user: string, generation: number): boolean {
    const state = this.db.global.get()
    return (
      state.members.some(r => r.org === org && r.user === user && r.status !== 'active') &&
      state.audit.filter(r => r.org === org && r.subject === user && (r.action === 'revoke' || r.action === 'close'))
        .length ===
        generation + 1
    )
  }

  /** Resolve a device, publication or job principal against its current migration admission.
   * @param org Original company.
   * @param user Enrolled employee.
   * @returns Current enrollment and revocation generation.
   */
  admittedEnrollment(org: string, user: string): { member: Readonly<Member>; generation: number } {
    const result = this.enrolledMember(org, user)
    if (this.admission && !this.admission(org, user)) throw new AccessError(403)
    return result
  }

  private scope(token: string, org: string): Readonly<Member> {
    const actor = this.self(token)
    if (actor.org !== org) throw new AccessError(403)
    return actor
  }

  /** Resolve the current administrator role and any explicit, unexpired company delegation.
   * @param token Live login.
   * @param org Target company.
   * @returns Whether this account may administer the company.
   */
  managesCompany(token: string, org: string): boolean {
    const actor = this.self(token)
    return actor.role === 'admin' && (actor.org === org || this.delegated?.(actor, org) === true)
  }

  private managementScope(token: string, org: string): Readonly<Member> {
    const actor = this.self(token)
    if (actor.org !== org && !this.managesCompany(token, org)) throw new AccessError(403)
    return actor
  }

  /** List the visible members of one organization.
   * @param token Session handle.
   * @param org Requested organization.
   * @returns Authorized membership records.
   */
  roster(token: string, org: string): readonly Readonly<Member>[] {
    const actor = this.managementScope(token, org)
    return this.db.global
      .get()
      .members.filter(row => row.org === org && (row.status === 'active' || actor.role === 'admin') && (this.managesCompany(token, org) || this.visible?.(org, actor.user, row.user) !== false))
      .map(row => ({ ...row }))
  }

  /** Resolve display names for members visible in the current directory.
   * @param token Authenticated session.
   * @param org Requested company.
   * @returns Stable account IDs and their directory display names.
   */
  memberNames(token: string, org: string): Map<string, string> {
    const visible = new Set<string>(this.roster(token, org).map(row => row.user))
    const names = new Map<string, string>()
    for (const row of this.db.global.get().enterprise?.people ?? [])
      if (row.name && visible.has(row.user)) names.set(row.user, row.name)
    return names
  }

  /** Read current rules for a trusted resource owner.
   * @param org Organization derived from current membership or a persisted job.
   * @returns Latest revision and rules.
   */
  rules(org: string): Rules {
    const local = this.localPolicy(org),
      baseline = this.groupBaseline?.(org)
    const admittedModels = (routes: string[] | null) =>
      routes === null ? null : routes.filter(route => this.companyAdmits(org, route))
    if (!baseline) return { ...local, models: admittedModels(local.models) }
    const allowed = (key: 'connectors' | 'models') => {
      const cap = baseline[key],
        routes = local[key]
      if (cap === null) return routes
      return routes === null ? [...cap] : routes.filter(route => cap.includes(route))
    }
    const limit = (key: 'maxActiveJobs' | 'retentionDays') => {
      const cap = baseline[key],
        value = local[key]
      return cap === null ? value : value === null ? cap : Math.min(value, cap)
    }
    return {
      revision: local.revision,
      connectors: allowed('connectors'),
      models: admittedModels(allowed('models')),
      maxActiveJobs: limit('maxActiveJobs'),
      retentionDays: limit('retentionDays'),
    }
  }

  /** Check the group ceiling on a centrally hosted model.
   * @param org Target company.
   * @param route Provider and model route.
   * @returns Whether the group admits the route for this company.
   */
  companyAdmits(org: string, route: string): boolean {
    const ceiling = this.db.global.get().enterprise?.ceilings?.find(row => row.org === org)
    return !route.startsWith('workplace ') || !ceiling || ceiling.routes.includes(route)
  }

  private localPolicy(org: string): Rules {
    return structuredClone(this.db.global.get().policies?.find(item => item.org === org) ?? initialPolicy)
  }

  /** Read scoped policy and administration outcomes.
   * @param token Administrator session.
   * @param org Organization to inspect.
   * @returns Current rules and redacted policy changes in commit order.
   */
  administration(token: string, org: string): { policy: Rules; effective?: Rules; history: History } {
    if (!this.governed || !['security.read', 'models.read'].some(p => this.permitsModule(token, org, p))) throw new AccessError(403)
    return {
      policy: this.localPolicy(org),
      ...(this.groupBaseline?.(org) ? { effective: this.rules(org) } : {}),
      history: structuredClone(this.db.global.get().policyAudit?.filter(item => item.org === org) ?? []),
    }
  }

  /** Replace an organization's policy at the revision the administrator reviewed.
   * @param token Acting login.
   * @param org Target organization.
   * @param revision Reviewed policy revision.
   * @param rules Validated resource settings.
   * @param groupGrant Optional ceiling change checked by the group catalog owner.
   */
  async setPolicy(
    token: string,
    org: string,
    revision: number,
    rules: z.infer<typeof policyRules>,
    groupGrant?: { route: string; allow: boolean },
  ): Promise<void> {
    const write = this.tail.then(async () => {
      const actor = this.managementScope(token, org)
      if (!this.governed) throw new AccessError(403)
      const state = this.db.global.get(),
        current = this.rules(org)
      const result = !this.permitsModule(token, org, 'security.write') && !(groupGrant && this.permitsModule(token, org, 'models.write')) ? 'denied' : current.revision !== revision ? 'conflict' : 'applied'
      const next = result === 'applied' ? current.revision + 1 : current.revision
      const targetOrg = orgId.parse(org)
      const entry = {
        org: targetOrg,
        actor: actor.user,
        result,
        revision: next,
        time: new Date().toISOString(),
      } as const
      const enterprise = this.enterprise()
      const ceiling = enterprise.ceilings?.find(row => row.org === org)
      if (groupGrant && ceiling && result === 'applied') {
        ceiling.routes = ceiling.routes.filter(route => route !== groupGrant.route)
        if (groupGrant.allow) ceiling.routes.push(groupGrant.route)
      }
      await this.db.global.set({
        ...state,
        ...(groupGrant && ceiling ? { enterprise } : {}),
        ...(result === 'applied'
          ? {
            policies: [
              ...(state.policies ?? []).filter(item => item.org !== org),
              { ...rules, org: targetOrg, revision: next },
            ],
          }
          : {}),
        policyAudit: [...(state.policyAudit ?? []), entry],
      })
      if (result !== 'applied') throw new AccessError(result === 'conflict' ? 409 : 403)
    })
    this.tail = write.catch(() => {
      /* The requester receives the failure. */
    })
    return write
  }

  /** Recheck the task's live membership and exact provider route at dispatch.
   * @param session Host-bound task identifier.
   * @param kind Resource allowlist.
   * @param route Registered connector ID or space-separated provider and model.
   * @returns Whether this dispatch is allowed.
   */
  permits(session: SessionId | undefined, kind: 'models' | 'connectors', route: string): boolean {
    if (!this.governed || !session || !this.hasAgent(session)) return false
    try {
      const actor = this.agentMember(session)
      if (kind === 'models' && (!this.entitled(actor.user) || !this.companyAdmits(actor.org, route))) return false
      const allowed = this.rules(actor.org)[kind]
      return allowed === null || allowed.includes(route)
    } catch (error) {
      if (error instanceof AccessError) return false
      throw error
    }
  }

  /** Read the company's redacted event metadata for a scoped auditor or administrator.
   * @param token Active reader.
   * @param org Requested company.
   * @returns Detached policy outcomes and membership events without resource contents.
   */
  auditRecords(token: string, org: string): { membership: State['audit']; policy: History } {
    const actor = this.self(token)
    if (!this.permitsModule(token, org, 'audit.read') && !(actor.org === org && this.auditReader?.(actor)))
      throw new AccessError(403)
    const state = this.db.global.get()
    return {
      membership: state.audit.filter(row => row.org === org).map(row => ({ ...row })),
      policy: (state.policyAudit ?? []).filter(row => row.org === org).map(row => ({ ...row })),
    }
  }

  /** Read an organization administration log.
   * @param token Administrator session.
   * @param org Requested organization.
   * @returns Scoped audit records.
   */
  audit(token: string, org: string): State['audit'] {
    if (!this.managesCompany(token, org)) throw new AccessError(403)
    return this.db.global
      .get()
      .audit.filter(row => row.org === org)
      .map(row => ({ ...row }))
  }

  /** Observe revocation, expiry, logout or disposal.
   * @param token Session handle.
   * @param org Requested organization.
   * @returns Signal for the current membership.
   */
  lifetime(token: string, org: string): AbortSignal {
    this.scope(token, org)
    return this.session(token).cancel.signal
  }

  /** Commit a membership change and its audit record together.
   * @param token Acting session.
   * @param org Requested organization.
   * @param target Affected member.
   * @param action Administrative change or self-closure.
   * @param confirm Account name typed for closure.
   * @param reviewed Optional impact review rechecked within the write.
   * @param request Optional batch retry receipt; permits authorized member administrators to act within their scope.
   * @returns Resolves after durable commit and session invalidation.
   */
  change(
    token: string,
    org: string,
    target: string,
    action: Op,
    confirm: string,
    reviewed?: (ledger: EnterpriseState) => EnterpriseState['changes'][number],
    request?: { id: string; fingerprint: string },
  ): Promise<void> {
    const write = this.tail.then(async () => {
      const actor = this.managementScope(token, org)
      const roleChange = action === 'promote' || action === 'demote'
      if (roleChange && !this.governed) throw new AccessError(403)
      const memberWrite = request && this.memberWriter?.(token, org, target) && !roleChange
      if (action === 'close' ? actor.user !== target && !(request && (memberWrite || this.managesCompany(token, org))) : actor.role !== 'admin' && !memberWrite) throw new AccessError(403)
      if (action === 'close' && confirm !== target) throw new AccessError(400)
      const state = this.db.global.get()
      const subject = state.members.find(row => row.org === org && row.user === target)
      if (!subject) throw new AccessError(403)
      const prior = request && state.enterprise?.changes.find(c => c.org === org && c.actor === actor.user && c.action === 'batch-member' && c.details?.requestId === request.id)
      if (prior) { if (prior.details?.fingerprint !== request.fingerprint) throw new AccessError(409); return }
      if (request && subject.role === 'admin' && !this.managesCompany(token, org)) throw new AccessError(403)
      const expected = action === 'restore' ? 'revoked' : action === 'close' && request && subject.status === 'revoked' ? 'revoked' : 'active'
      if (roleChange && subject.role === (action === 'promote' ? 'admin' : 'member')) throw new AccessError(409)
      if (subject.status !== expected) throw new AccessError(409)
      if (
        subject.role === 'admin' &&
        action !== 'restore' &&
        !state.members.some(
          row => row.org === org && row.role === 'admin' && row.status === 'active' && row.user !== target,
        )
      )
        throw new AccessError(409)
      if (!reviewed && (action === 'revoke' || action === 'close') && this.requiresHandover?.(org, target))
        throw new AccessError(409)
      const role = action === 'promote' ? 'admin' : action === 'demote' ? 'member' : subject.role
      const status = roleChange
        ? subject.status
        : action === 'restore'
          ? 'active'
          : action === 'close'
            ? 'closed'
            : 'revoked'
      const enterprise = this.enterprise()
      if (reviewed) {
        const event = reviewed(enterprise)
        enterprise.revision = event.revision
        enterprise.changes.push(event)
      }
      if (request) enterprise.changes.push({ id: randomUUID(), org, actor: actor.user, target, action: 'batch-member', reason: action, time: new Date().toISOString(), revision: ++enterprise.revision, details: { requestId: request.id, fingerprint: request.fingerprint } })
      if (action === 'close' || action === 'revoke') {
        const profile = enterprise.people.find(row => row.user === target)
        if (profile) profile.entitled = false
        else enterprise.people.push({ user: target, entitled: false })
      }
      await this.db.global.set({
        ...state,
        ...(this.governed ? { enterprise } : {}),
        members: state.members.map(row => (row.user === subject.user ? { ...row, status, role } : row)),
        audit: [
          ...state.audit,
          { org: subject.org, actor: actor.user, subject: subject.user, action, time: new Date().toISOString() },
        ],
      })
      if (action === 'close' || action === 'revoke')
        for (const [key, session] of this.sessions) if (session.user === target) this.logout(key)
      for (const watch of this.observers) if (watch.org === org) watch.update()
    })
    this.tail = write.catch((_error: unknown) => {
      /* The requester receives the failure; later calls recheck the directory. */
    })
    return write
  }

  /** Replay only a trusted source's subsequent membership denials against the matching company history.
   * @param token Authorized company administrator.
   * @param org Restored company.
   * @param source Frozen source membership journal.
   * @param closed Verify employee admission is still closed at commit.
   */
  async replayDenials(
    token: string,
    org: string,
    source: readonly { org: string; actor: string; subject: string; time: string; action: Op }[],
    closed: () => boolean,
  ): Promise<void> {
    await this.serialize(async () => {
      if (!this.managesCompany(token, org) || !closed()) throw new AccessError(403)
      const state = structuredClone(this.db.global.get()),
        previous = state.audit.filter(row => row.org === org)
      if (
        previous.length > source.length ||
        previous.some((r, i) => {
          const a = source[i]
          return (
            !a ||
            r.actor !== a.actor ||
            r.subject !== a.subject ||
            r.time !== a.time ||
            r.action !== a.action ||
            a.org !== org
          )
        })
      )
        throw new AccessError(409)
      const changes = source.slice(previous.length)
      if (!changes.length) return
      const enterprise = state.enterprise ?? initialEnterprise()
      for (const row of changes) {
        const member = state.members.find(m => m.org === org && m.user === row.subject)
        if (
          !member ||
          row.org !== org ||
          member.status !== 'active' ||
          !['revoke', 'close', 'demote'].includes(row.action)
        )
          throw new AccessError(409)
        if (
          member.role === 'admin' &&
          !state.members.some(
            m => m.org === org && m.status === 'active' && m.role === 'admin' && m.user !== member.user,
          )
        )
          throw new AccessError(409)
        if (row.action === 'demote') member.role = 'member'
        else {
          member.status = row.action === 'close' ? 'closed' : 'revoked'
          const profile = enterprise.people.find(p => p.user === member.user)
          if (profile) profile.entitled = false
          else enterprise.people.push({ user: member.user, entitled: false })
        }
        state.audit.push(record.parse(row))
      }
      await this.db.global.set({ ...state, enterprise })
      for (const row of changes) this.invalidate(row.subject)
    })
  }

  /** Prepare a background roster read with a fresh authorization check at execution.
   * @param token Session that owns the job.
   * @param org Organization requested when the job was submitted.
   * @returns A reader bound to the original session and organization.
   */
  exportReader(token: string, org: string): () => string {
    this.scope(token, org)
    return () => JSON.stringify(this.roster(token, org))
  }

  /** Subscribe to committed organization changes.
   * @param org Organization watched by an authorized stream.
   * @param update Consumer that reads through live authorization.
   * @returns Subscription disposer.
   */
  onChange(org: string, update: () => void): () => void {
    const watch = { org, update }
    this.observers.add(watch)
    return () => {
      this.observers.delete(watch)
    }
  }

  /** Bind a host-owned agent Session to its original subject.
   * @param id Trusted agent Session identity.
   * @param token Authenticated workplace session.
   * @returns Disposer for the live binding.
   */
  async bindAgent(id: SessionId, token: string): Promise<() => void> {
    const write = this.tail.then(async () => {
      const actor = this.self(token)
      const state = this.db.global.get()
      const binding = state.bindings.find(row => row.session === id)
      if (this.agents.has(id) || (binding && binding.user !== actor.user)) throw new AccessError(403)
      if (!binding)
        await this.db.global.set({ ...state, bindings: [...state.bindings, { session: id, user: actor.user }] })
      this.self(token)
      this.agents.set(id, token)
    })
    this.tail = write.catch((_error: unknown) => {
      /* Failed bindings remain unavailable to tool calls. */
    })
    await write
    let active = true
    return () => {
      if (active && this.agents.get(id) === token) this.agents.delete(id)
      active = false
    }
  }

  /** List the original account’s host-bound Sessions, including inactive bindings.
   * @param token Current workplace login.
   * @returns Session IDs whose saved usage this account can inspect.
   */
  usageSessions(token: string): SessionId[] {
    const actor = this.self(token)
    return this.db.global
      .get()
      .bindings.filter(binding => binding.user === actor.user)
      .map(binding => SessionId(binding.session))
  }

  /** Reauthorize a Session against the workplace login bound by the host.
   * @param id Executing Agent Session.
   * @returns Currently active member.
   */
  agentMember(id: SessionId): Readonly<Member> {
    const token = this.agents.get(id)
    if (!token) throw new AccessError(403)
    return this.self(token)
  }

  /** Check tool admission.
   * @param id Executing Session.
   * @returns Whether it currently has a binding.
   */
  hasAgent(id: SessionId): boolean {
    return this.agents.has(id)
  }

  /** Reauthorize a tool execution using its host-bound Session.
   * @param id Executing Session.
   * @returns Visible membership records.
   */
  readForAgent(id: SessionId): readonly Readonly<Member>[] {
    const token = this.agents.get(id)
    if (!token) throw new AccessError(403)
    return this.roster(token, this.self(token).org)
  }

  /** Stop admission and drain admitted writes.
   * @returns Resolves after session and write cleanup.
   */
  async stop(): Promise<void> {
    this.stopped = true
    for (const token of this.sessions.keys()) this.logout(token)
    await this.tail
  }
}
