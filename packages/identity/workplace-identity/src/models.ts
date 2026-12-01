/** Server-owned model catalog, scoped inference grants and optimistic administrator writes. */
import { createHash, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { z } from 'zod'
import { AccessError, type Directory } from './access.ts'
import type { GroupOffice } from './group.ts'

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/u)
const text = z.string().trim().min(1).max(200).regex(/^[^\p{Cc}]+$/u)
const endpoint = z.string().max(2048).refine((value) => {
  const url = URL.parse(value)
  return !!url && !url.username && !url.password && !url.search && !url.hash &&
    (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))
})
const model = z.object({
  scope: z.string(), id, name: text, upstream: text, base: endpoint, key: z.string().max(4096).regex(/^[!-~]*$/u),
  published: z.boolean(), contextWindow: z.int().min(1024).max(4000000), maxTokens: z.int().positive().max(1000000),
}).strict().refine(row => row.maxTokens <= row.contextWindow)
const store = z.object({ revision: z.int().nonnegative(), models: z.array(model) }).strict()
type Model = z.infer<typeof model>
type CatalogEntry = Pick<Model, 'id' | 'name' | 'contextWindow' | 'maxTokens'>
type AccessReason = 'available' | 'inactive' | 'unpublished' | 'groupDenied' | 'companyDenied' | 'missingEligibility'
interface ModelDecision {
  id: string
  name: string
  reason: AccessReason
  catalogRevision: number
  policyRevision: number
  accessRevision: number
}
type Management = { revision: number; models: (Omit<Model, 'key'> & { hasKey: boolean })[] }
type Mapping = GroupOffice['mapping']

/** A model installation belongs to one standalone organization or to the mapped group. */
export class WorkplaceModels {
  private pending = Promise.resolve()
  private readonly grants = new Map<string, string>()
  private readonly issued = new Map<string, string>()
  private constructor(private readonly file: string, private state: z.infer<typeof store>, private readonly mapping: Mapping) {}

  /** Open the installation’s private model catalog.
   * @param file Private server catalog path.
   * @param mapping Group administrative scope.
   * @returns The loaded catalog.
   */
  static async open(file: string, mapping: Mapping): Promise<WorkplaceModels> {
    let state: z.infer<typeof store> = { revision: 0, models: [] }
    try { state = store.parse(JSON.parse(await readFile(file, 'utf8'))) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Cannot load the private model catalog', { cause: error }) }
    return new WorkplaceModels(file, state, mapping)
  }

  private scope(org: string) {
    return this.mapping?.companies.some(company => company.org === org) ? 'group/' + this.mapping.headquarters : 'org/' + org
  }

  /** Check authority to manage the server-owned model configuration.
   * @param directory Live directory.
   * @param token Login session.
   * @returns Whether this user manages the upstream credentials.
   */
  canManage(directory: Directory, token: string): boolean {
    const actor = directory.self(token)
    return directory.permitsModule(token, actor.org, 'models.write') && (!this.mapping || this.mapping.headquarters === actor.org && (this.mapping.administrators.includes(actor.user) || directory.rolePermits(token, actor.org, 'models.write')))
  }

  /** Check redacted model catalog access without granting credential mutation.
   * @param directory Live directory.
   * @param token Current login.
   * @returns Whether the company owns this catalog and permits reading it.
   */
  canRead(directory: Directory, token: string): boolean {
    const actor = directory.self(token)
    return directory.permitsModule(token, actor.org, 'models.read') && (!this.mapping || this.mapping.headquarters === actor.org && (this.mapping.administrators.includes(actor.user) || directory.rolePermits(token, actor.org, 'models.read')))
  }

  /** Bind a migration to the same group deployment and model routes without exporting upstream keys.
   * @param org Company whose catalog is compared.
   * @returns Model configuration and credential presence.
   */
  migrationCatalog(org:string): (Management['models'][number] & { binding:string })[] {
    return this.state.models.filter(r=>r.scope===this.scope(org)).map(({ key,...row })=>({ ...row,hasKey:!!key,binding:createHash('sha256').update(key).digest('hex') })).sort((a,b)=>a.id.localeCompare(b.id))
  }

  /** Read the catalog without disclosing upstream secrets.
   * @param directory Live directory.
   * @param token Login session.
   * @returns Redacted configuration for the responsible administrator.
   */
  management(directory: Directory, token: string): Management {
    if (!this.canRead(directory, token)) throw new AccessError(403)
    const scope = this.scope(directory.self(token).org)
    return { revision: this.state.revision, models: this.state.models.filter(row => row.scope === scope)
      .map(({ key, ...row }) => ({ ...row, hasKey: !!key })) }
  }

  /** Persist a reviewed model configuration.
   * @param directory Live directory.
   * @param token Login session.
   * @param form Administrator fields.
   * @returns After the private file commits.
   */
  change(directory: Directory, token: string, form: URLSearchParams): Promise<void> {
    const run = directory.serialize(async () => {
      if (!this.canManage(directory, token)) throw new AccessError(403)
      const { revision } = this.management(directory, token)
      if (String(revision) !== form.get('modelRevision')) throw new AccessError(409)
      const scope = this.scope(directory.self(token).org), key = form.get('modelId')
      if (!id.safeParse(key).success) throw new AccessError(400)
      const previous = this.state.models.find(row => row.scope === scope && row.id === key)
      let models = this.state.models.filter(row => row !== previous)
      if (form.get('operation') === 'remove') {
        if (!previous) throw new AccessError(409)
      } else if (form.get('operation') === 'save') {
        const base = form.get('base')?.trim().replace(/\/+$/u, '')
        const credential = form.get('apiKey') || (base === previous?.base ? previous?.key : undefined)
        if (!credential && form.get('anonymous') !== 'on') throw new AccessError(400)
        const parsed = model.safeParse({ id: key, scope, name: form.get('name'), base, upstream: form.get('upstream'),
          key: form.get('anonymous') === 'on' ? '' : credential, published: form.get('published') === 'on',
          contextWindow: Number(form.get('contextWindow')), maxTokens: Number(form.get('maxTokens')) })
        if (!parsed.success) throw new AccessError(400)
        models = previous ? this.state.models.map(row => row === previous ? parsed.data : row) : [...models, parsed.data]
      } else throw new AccessError(400)
      const next = { revision: revision + 1, models }
      await writeFileAtomic(this.file, JSON.stringify(next), { mode: 0o600, dirMode: 0o700 })
      this.state = next
    })
    this.pending = run.catch(() => undefined)
    return run
  }

  /** List routes explicitly admitted to the group model baseline.
   * @param org Member company.
   * @returns Explicitly published group baseline routes.
   */
  published(org: string): string[] {
    return this.state.models.filter(row => row.scope === this.scope(org) && row.published).map(row => 'workplace ' + row.id)
  }

  /** List model grants available to this company administrator.
   * @param directory Live directory.
   * @param token Administrator.
   * @param org Selected company.
   * @returns Published choices and their current company authorization.
   */
  companyModels(directory: Directory, token: string, org: string): { id: string; name: string; allowed: boolean; admitted: boolean }[] {
    directory.administration(token, org)
    const policy = directory.rules(org)
    return this.state.models.filter(row => row.scope === this.scope(org) && row.published)
      .map(row => ({ id: row.id, name: row.name, admitted: directory.companyAdmits(org,'workplace '+row.id), allowed: directory.companyAdmits(org, 'workplace ' + row.id) && (policy.models === null || policy.models.includes('workplace ' + row.id)) }))
  }

  /** Apply a reviewed model grant to one company.
   * @param directory Live directory.
   * @param token Administrator.
   * @param org Selected company.
   * @param form Reviewed revision, model and company decision.
   * @returns After the company policy and its audit record commit.
   */
  async authorize(directory: Directory, token: string, org: string, form: URLSearchParams): Promise<void> {
    const { policy } = directory.administration(token, org)
    const selected = this.companyModels(directory, token, org).find(row => row.id === form.get('modelId'))
    if (!selected || !['grant','revoke'].includes(form.get('operation') ?? '')) throw new AccessError(400)
    if (form.get('revision') !== String(policy.revision)) throw new AccessError(409)
    const route = 'workplace ' + selected.id
    const central = !!this.mapping && this.canManage(directory, token)
    if (!central && form.get('operation') === 'grant' && !directory.companyAdmits(org, route)) throw new AccessError(403)
    if (!central && policy.models === null) throw new AccessError(400)
    const routes = policy.models?.filter(id => id !== route) ?? null
    if (form.get('operation') === 'grant') routes?.push(route)
    const { revision, ...rules } = policy
    await directory.setPolicy(token, org, revision, { ...rules, models: routes }, central ? { route, allow: form.get('operation') === 'grant' } : undefined)
  }

  /** Freeze each mapped company's pre-upgrade grants before the first administrative change.
   * @param directory Live identity and company policies.
   */
  async freezeCompanyGrants(directory: Directory): Promise<void> {
    const companies = this.mapping?.companies
    if (!companies) return
    await directory.serialize(async () => {
      const ledger = directory.enterprise()
      const missing = companies.filter(company => !ledger.ceilings?.some(row => row.org === company.org))
      if (!missing.length) return
      ledger.ceilings ??= []
      for (const { org } of missing) {
        const allowed = directory.rules(org).models
        ledger.ceilings.push({ org, routes: this.published(org).filter(route => allowed === null || allowed.includes(route)) })
      }
      await directory.saveEnterprise(ledger)
    })
  }

  private reason(directory: Directory, member: ReturnType<Directory['self']>, row: Model, eligible: boolean): AccessReason {
    if (member.status !== 'active') return 'inactive'
    if (!row.published) return 'unpublished'
    const route = 'workplace ' + row.id
    if (!directory.companyAdmits(member.org, route)) return 'groupDenied'
    const rules = directory.rules(member.org).models
    if (rules !== null && !rules.includes(route)) return 'companyDenied'
    return eligible ? 'available' : 'missingEligibility'
  }

  /** Explain effective model access for a subject already within the reader's inspection scope.
   * @param directory Identity and entitlement authority.
   * @param member Authorized subject.
   * @param eligible Proposed eligibility for an administrative preview.
   * @returns Redacted catalog decisions with the revisions used.
   */
  decisions(directory: Directory, member: ReturnType<Directory['self']>, eligible = directory.entitled(member.user)): ModelDecision[] {
    return this.state.models.filter(row => row.scope === this.scope(member.org)).map(row => ({
      id: row.id, name: row.name, reason: this.reason(directory, member, row, eligible), catalogRevision: this.state.revision,
      policyRevision: directory.rules(member.org).revision, accessRevision: directory.accessRevision,
    }))
  }

  private available(directory: Directory, token: string): Model[] {
    const member = directory.self(token)
    const eligible = directory.entitled(member.user)
    return this.state.models.filter(row => row.scope === this.scope(member.org) && this.reason(directory, member, row, eligible) === 'available')
  }

  /** Issue or reuse the inference grant for this login.
   * @param directory Live membership.
   * @param token Login session.
   * @returns A session-limited bearer accepted only on the model gateway.
   */
  issue(directory: Directory, token: string): { grant: string; defaultModel: string | null } {
    const signal = directory.lifetime(token, directory.self(token).org)
    let grant = this.issued.get(token)
    if (!grant) {
      const issued = randomBytes(32).toString('hex')
      grant = issued
      this.grants.set(issued, token)
      this.issued.set(token, issued)
      signal.addEventListener('abort', () => { this.grants.delete(issued); this.issued.delete(token) }, { once: true })
    }
    return { grant, defaultModel: this.available(directory, token)[0]?.id ?? null }
  }

  private session(grant: string) {
    const token = this.grants.get(grant)
    if (!token) throw new AccessError(403)
    return token
  }

  /** List models authorized for this employee.
   * @param directory Live membership.
   * @param grant Model-only bearer.
   * @returns Selectable models without upstream configuration.
   */
  catalog(directory: Directory, grant: string): CatalogEntry[] {
    return this.available(directory, this.session(grant))
      .map(({ id, name, contextWindow, maxTokens }) => ({ id, name, contextWindow, maxTokens }))
  }

  /** Authorize a new upstream request.
   * @param directory Live membership.
   * @param grant Model-only bearer.
   * @param selected Employee selection.
   * @returns Authorized upstream and session cancellation signal.
   */
  inference(directory: Directory, grant: string, selected: unknown): { row: Model; signal: AbortSignal; user: string; member: ReturnType<Directory['self']> } {
    const token = this.session(grant)
    const row = this.available(directory, token).find(item => item.id === selected)
    if (!row) throw new AccessError(403)
    const member = directory.self(token)
    return { row, signal: directory.lifetime(token, member.org), user:member.user, member }
  }

  /** Wait for pending administrative writes.
   * @returns After outstanding catalog writes have drained.
   */
  drain(): Promise<void> { return this.pending }
}
