/** Tenant-owned resource publications, portal settings and their administrative history. */
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import type { Branded } from '@deepseek-ai/dsh-brand'
import { AccessError, type Directory } from './access.ts'

const kind = z.enum(['playbooks', 'experts', 'instructions', 'suites'])
const destination = z.enum(['assistants', 'knowledge', 'account'])
const rule = z.object({
  id: z.uuidv4(),
  priority: z.int().positive(),
  scope: z.enum(['department', 'member']),
  target: z.string().min(1),
  landing: destination,
})
/** Partner-owned licenses imported by the deployment operator. */
export const partnerApplication = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/u),
    org: z.string().min(1),
    name: z.string().min(1).max(80),
    provider: z.string().min(1).max(80),
    url: z.url({ protocol: /^https$/u }).refine((v) => {
      const u = URL.parse(v)
      return !!u && !u.username && !u.password
    }),
    licensed: z.boolean(),
    seats: z.array(z.object({ user: z.string().min(1), generation: z.int().nonnegative() }).strict()).optional(),
  })
  .strict()
const distribution = z.object({ id: z.string(), department: z.uuidv4().optional(), enabled: z.boolean() })
const resource = z.object({
  id: z.uuidv4(),
  kind,
  name: z.string().min(1).max(80),
  body: z.string().min(1).max(2500),
  department: z.uuidv4().optional(),
  link: z
    .url({ protocol: /^https$/u })
    .max(1024)
    .refine((v) => {
      const u = URL.parse(v)
      return u !== null && !u.username && !u.password
    })
    .optional(),
  revision: z.int().positive(),
  active: z.boolean(),
  updated: z.iso.datetime(),
  actor: z.string(),
})
const settings = z.object({
  name: z.string().max(80),
  contact: z.string().max(120),
  industry: z.string().max(80),
  sharing: z.boolean().default(true),
  assistants: z.boolean().default(true),
  welcome: z.string().max(160),
  landing: destination,
  rules: z.array(rule).default([]),
  apps: z.array(distribution).default([]),
  billingDay: z.int().min(1).max(28),
})
const event = z.object({
  id: z.uuidv4(),
  actor: z.string(),
  at: z.iso.datetime(),
  action: z.string(),
  target: z.string(),
})
const state = z.object({
  revision: z.int().nonnegative(),
  settings,
  resources: z.array(resource),
  history: z.array(event),
})
type State = z.infer<typeof state>
type Portal = Pick<State['settings'], 'name'|'welcome'|'landing'> & {
  apps: Pick<z.infer<typeof partnerApplication>,'id'|'name'|'provider'|'url'>[]
  resources: Omit<z.infer<typeof resource>,'actor'>[]
}
type Org = Branded<'TenantConsoleCompany'>
/** Company portal resources and the settings used by the employee portal and period reports. */
export const tenantConsoleDomain = defineDomain({
  name: 'workplace_tenant_console',
  version: 1,
  layout: 'per-record',
  tables: { companies: domainTable<Org, State>(state) },
})

const fresh = (): State => ({
  revision: 0,
  settings: {
    sharing: true,
    assistants: true,
    name: '',
    contact: '',
    industry: '',
    welcome: '',
    landing: 'assistants',
    rules: [],
    apps: [],
    billingDay: 1,
  },
  resources: [],
  history: [],
})
const text = (f: URLSearchParams, k: string) => f.get(k)?.trim() ?? ''

/** Only current company administrators can change published resources or portal preferences. */
export class TenantCatalog {
  constructor(
    private readonly db: Domain<typeof tenantConsoleDomain>,
    private readonly directory: Directory,
    private readonly department: (org: string, user: string) => string | undefined,
    private readonly validDepartment: (org: string, id: string) => boolean,
    private readonly partners: readonly z.infer<typeof partnerApplication>[],
    private readonly otherDepartments?: (org: string, user: string) => string[],
  ) {}
  private state(org: string) {
    return this.db.table('companies').get(org as Org) ?? fresh()
  }
  /** Hash existing company publications and settings for candidate migration checks.
   * @param org Source company.
   * @returns Digest when the company has saved data.
   */
  digest(org: string): string | undefined {
    const s = this.state(org)
    const partners = this.partners.filter(a => a.org === org)
    return s.revision || partners.length
      ? createHash('sha256')
        .update(JSON.stringify([s, partners]))
        .digest('hex')
      : undefined
  }
  /** Read the management ledger within the caller's current company scope.
   * @param token Management login.
   * @param org Selected company.
   * @returns Company settings, drafts, publications and audit events.
   */
  manage(token: string, org: string): State {
    if (!['resources.read', 'client.read', 'settings.read', 'applications.read', 'usage.read'].some(p => this.directory.permitsModule(token, org, p))) throw new AccessError(403)
    return structuredClone(this.state(org))
  }
  /** Check department references before the directory owner removes a node.
   * @param org Trusted company identifier.
   * @param department Department being removed.
   * @returns Whether an active resource, application or access rule retains the department.
   */
  referencesDepartment(org: string, department: string): boolean {
    const state = this.state(org)
    return state.resources.some(r => r.department === department && r.active) || state.settings.rules.some(r => r.scope === 'department' && r.target === department) || state.settings.apps.some(r => r.department === department && r.enabled)
  }
  /** Resolve company preferences used by the office portal and library.
   * @param org Resource owner's company.
   * @returns Effective preferences.
   */
  preferences(org: string): Pick<State['settings'],'name'|'assistants'|'sharing'> {
    const { name,assistants,sharing }=this.state(org).settings
    return { name,assistants,sharing }
  }
  /** Read company administration events without resource or instruction text.
   * @param token Administrator or auditor login.
   * @param org Selected company.
   * @returns Scoped audit entries.
   */
  audit(token: string, org: string): State['history'] {
    this.directory.auditRecords(token, org)
    return structuredClone(this.state(org).history)
  }
  /** Read the start day used for reports after verifying company audit access.
   * @param token Reporting login.
   * @param org Selected company.
   * @returns First UTC day of the billing cycle.
   */
  cycle(token: string, org: string): number {
    this.directory.auditRecords(token, org)
    return this.state(org).settings.billingDay
  }
  /** Resolve the signed-in employee's portal and published company resources.
   * @param token Employee login.
   * @returns Portal preferences and currently published resources in the employee's own company.
   */
  portal(token: string): Portal {
    const owner = this.directory.self(token),
      s = this.state(owner.org)
    const dept = this.department(owner.org, owner.user)
    const departments = new Set([...(dept ? [dept] : []), ...this.otherDepartments?.(owner.org, owner.user) ?? []])
    const generation = this.directory.enrolledMember(owner.org, owner.user).generation
    const landing =
      s.settings.rules
        .filter(r => (r.scope === 'member' ? r.target === owner.user : departments.has(r.target)))
        .sort((a, b) => a.priority - b.priority)[0]?.landing ?? s.settings.landing
    const apps = this.partners
      .filter(
        app =>
          app.org === owner.org &&
          app.licensed &&
          (!app.seats || app.seats.some(s => s.user === owner.user && s.generation === generation)),
      )
      .flatMap((app) => {
        const policy = s.settings.apps.find(p => p.id === app.id)
        return policy?.enabled && (!policy.department || departments.has(policy.department))
          ? [{ id: app.id, name: app.name, provider: app.provider, url: app.url }]
          : []
      })
    return {
      name: s.settings.name,
      welcome: s.settings.welcome,
      landing,
      apps,
      resources: s.resources
        .filter(r => r.active && (!r.department || departments.has(r.department)))
        .map(({ actor: _actor, ...r }) => r),
    }
  }
  /** Commit one version-checked management action with its audit event.
   * @param token Company administrator.
   * @param org Company being edited.
   * @param form Submitted action and expected revision.
   */
  async change(token: string, org: string, form: URLSearchParams): Promise<void> {
    await this.directory.serialize(async () => {
      const s = this.manage(token, org)
      if (text(form, 'version') !== String(s.revision)) throw new AccessError(409)
      const actor = this.directory.self(token).user,
        at = new Date().toISOString(),
        op = text(form, 'operation')
      const permission = ['sharing', 'assistants', 'welcome', 'landing', 'add-landing-rule', 'remove-landing-rule'].includes(op) ? 'client.write' : op === 'partner-distribution' ? 'applications.write' : ['profile', 'billing'].includes(op) ? 'settings.write' : 'resources.write'
      if (!this.directory.permitsModule(token, org, permission)) throw new AccessError(403)
      let target = org
      if (op === 'sharing' || op === 'assistants') {
        const value = form.get('enabled')
        if (value !== 'on' && value !== 'off') throw new AccessError(400)
        s.settings[op] = value === 'on'
      } else if (op === 'partner-distribution') {
        const id = text(form, 'id'),
          department = text(form, 'department') || undefined,
          enabled = text(form, 'enabled')
        const partner = this.partners.find(app => app.id === id && app.org === org)
        if (!partner || !['off', 'on'].includes(enabled) || (department && !this.validDepartment(org, department)))
          throw new AccessError(400)
        if (enabled === 'on' && !partner.licensed) throw new AccessError(409)
        s.settings.apps = [...s.settings.apps.filter(p => p.id !== id), { id, department, enabled: enabled === 'on' }]
        target = id
      } else if (op === 'add-landing-rule') {
        const value = rule.safeParse({
          id: randomUUID(),
          scope: text(form, 'scope'),
          target: text(form, 'target'),
          priority: Number(text(form, 'priority')),
          landing: text(form, 'landing'),
        })
        if (!value.success) throw new AccessError(400)
        const r = value.data
        if (
          r.scope === 'department'
            ? !this.validDepartment(org, r.target)
            : !this.directory.subjects().some(m => m.org === org && m.user === r.target && m.status === 'active')
        )
          throw new AccessError(400)
        if (s.settings.rules.some(p => p.priority === r.priority)) throw new AccessError(409)
        s.settings.rules.push(r)
        target = r.id
      } else if (op === 'remove-landing-rule') {
        target = text(form, 'id')
        if (!s.settings.rules.some(r => r.id === target)) throw new AccessError(409)
        s.settings.rules = s.settings.rules.filter(r => r.id !== target)
      } else if (op === 'profile' || op === 'welcome' || op === 'landing' || op === 'billing') {
        const fields =
          op === 'profile'
            ? { name: text(form, 'name'), contact: text(form, 'contact'), industry: text(form, 'industry') }
            : op === 'welcome'
              ? { welcome: text(form, 'welcome') }
              : op === 'landing'
                ? { landing: text(form, 'landing') }
                : { billingDay: Number(text(form, 'billingDay')) }
        const next = settings.safeParse({ ...s.settings, ...fields })
        if (!next.success || (op === 'profile' && !next.data.name)) throw new AccessError(400)
        s.settings = next.data
      } else {
        const parsedKind = kind.safeParse(form.get('kind'))
        if (!parsedKind.success) throw new AccessError(400)
        const id = text(form, 'id'),
          row = s.resources.find(r => r.id === id && r.kind === parsedKind.data)
        if (id && !row) throw new AccessError(409)
        if (op === 'save') {
          const department = text(form, 'department') || undefined,
            link = text(form, 'link') || undefined
          if (department && !this.validDepartment(org, department)) throw new AccessError(400)
          const value = resource.safeParse({
            id: row?.id ?? randomUUID(),
            kind: parsedKind.data,
            name: text(form, 'name'),
            body: text(form, 'body'),
            department,
            link,
            revision: (row?.revision ?? 0) + 1,
            active: false,
            updated: at,
            actor,
          })
          if (!value.success) throw new AccessError(400)
          if (
            s.resources.some(r => r.kind === value.data.kind && r.name === value.data.name && r.id !== value.data.id)
          )
            throw new AccessError(409)
          if (row?.active) throw new AccessError(409)
          if (row) Object.assign(row, value.data)
          else s.resources.push(value.data)
          target = value.data.id
        } else if (row && (op === 'publish' || op === 'withdraw') && row.active !== (op === 'publish')) {
          row.active = op === 'publish'
          row.updated = at
          row.actor = actor
          row.revision++
          target = row.id
        } else throw new AccessError(409)
      }
      s.history.push({ id: randomUUID(), actor, at, action: op, target })
      s.revision++
      await this.db.table('companies').put(org as Org, s)
    })
  }
}
