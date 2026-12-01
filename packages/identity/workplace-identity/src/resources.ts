/** Company resource authoring, immutable publications and live employee admission. */
import { randomUUID } from 'node:crypto'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import type { Directory } from './access.ts'
import type { GroupOffice } from './group.ts'
import { resourceContent, resourceKind, resourceState, emptyResourceContent, type CompanyResource, type ResourceAudience, type ResourceContent, type ResourceState, type resourceDomain } from './resource-state.ts'
import { inspectResource, readResourcePackage, ResourceError } from './resource-packages.ts'

/** Effective employee access with the policy identifiers used in the decision. */
export interface ResourceDecision { allowed: boolean; reason: string; policies: string[]; installation: 'optional' | 'default' | 'mandatory' | 'mandatory-removable' }
/** Resource writes commit before becoming visible; every read rechecks live company membership. */
export class WorkplaceResources {
  private tail = Promise.resolve()
  private stopped = false
  constructor(private readonly db: Pick<Domain<typeof resourceDomain>, 'global'>, readonly directory: Directory, readonly group: GroupOffice, readonly maxBytes: number) {}
  private read(): ResourceState { return structuredClone(this.db.global.get()) }
  private manage(token: string, org: string, write = false): void {
    if (!this.directory.permitsModule(token, org, write ? 'resources.write' : 'resources.read')) throw new ResourceError('forbidden', 403)
  }
  private audience(form: URLSearchParams, org: string): ResourceAudience {
    const departments = form.get('departments')?.split(',').filter(Boolean) ?? [], users = form.get('users')?.split(',').filter(Boolean) ?? []
    if (departments.some(id => !this.group.hierarchy(org).departments.some(d => d.id === id))) throw new ResourceError('invalid-audience')
    return { all: form.get('all') === 'on', departments: [...new Set(departments)], users: [...new Set(users)].map((user) => {
      if (!this.directory.subjects().some(m => m.org === org && m.user === user && m.status === 'active')) throw new ResourceError('invalid-audience')
      return { user, generation: this.directory.enrolledMember(org, user).generation }
    }) }
  }
  private matches(audience: ResourceAudience, org: string, user: string): boolean {
    const generation = this.directory.enrolledMember(org, user).generation, departments = this.group.departmentsOf(org, user)
    const ancestors = new Set(departments), tree = this.group.hierarchy(org).departments
    for (const id of departments) {
      let parent = tree.find(d => d.id === id)?.parentId
      while (parent && !ancestors.has(parent)) { ancestors.add(parent); parent = tree.find(d => d.id === parent)?.parentId }
    }
    return (
      audience.all || audience.users.some(m => m.user === user && m.generation === generation) ||
      audience.departments.some(d => ancestors.has(d))
    )
  }
  private decide(state: ResourceState, row: CompanyResource, user: string): ResourceDecision {
    const result: ResourceDecision = { allowed: false, reason: 'unpublished', policies: [], installation: 'optional' }
    const member = this.directory.subjects().find(m => m.user === user && m.org === row.org && m.status === 'active')
    if (!member) return { ...result, reason: 'inactive' }
    if (row.deleted || !row.enabled || row.published === null) return result
    if (!this.matches(row.audience, row.org, user)) return { ...result, reason: 'outside-audience' }
    const category = state.categories.find(c => c.id === row.category && c.org === row.org)
    if (category && !this.matches(category.audience, row.org, user)) return { ...result, reason: 'category-denied' }
    const policies = state.policies.filter(p => p.org === row.org && p.kind === row.kind && this.matches(p.audience, row.org, user))
    result.policies = policies.map(p => p.id)
    if (policies.some(p => p.mode === 'deny' && p.resources.includes(row.id))) return { ...result, reason: 'policy-denied' }
    if (policies.some(p => p.mode === 'limit' && !p.resources.includes(row.id))) return { ...result, reason: 'policy-limited' }
    const selected = policies.filter(p => p.resources.includes(row.id))
    result.installation = selected.some(p => p.mode === 'mandatory') ? 'mandatory' : selected.some(p => p.mode === 'mandatory-removable') ? 'mandatory-removable' : selected.some(p => p.mode === 'default') ? 'default' : 'optional'
    return { ...result, allowed: true, reason: 'available' }
  }
  /** Read company authoring data without exposing another company's resources.
   * @param token Current management login.
   * @param org Selected company.
   * @returns Detached authoring state restricted to this company.
   */
  snapshot(token: string, org: string): ResourceState {
    this.manage(token, org)
    const s = this.read()
    return {
      ...s,
      resources: s.resources.filter(r => r.org === org),
      categories: s.categories.filter(r => r.org === org),
      policies: s.policies.filter(r => r.org === org),
      installations: s.installations.filter(r => r.org === org),
      history: s.history.filter(r => r.org === org),
    }
  }
  /** Explain the exact audience and policy decision for a member in the managed company.
   * @param token Management login.
   * @param org Selected company.
   * @param id Resource identity.
   * @param user Member being inspected.
   * @returns Live decision with matched policy identities.
   */
  explain(token: string, org: string, id: string, user: string): ResourceDecision {
    this.manage(token, org)
    const s = this.read(), row = s.resources.find(r => r.id === id && r.org === org)
    if (!row) throw new ResourceError('missing-resource', 409)
    return this.decide(s, row, user)
  }
  /** Discover current publications without returning instruction bodies until explicitly requested.
   * @param token Employee login.
   * @returns Authorized publication metadata and effective installation requirements.
   */
  catalog(token: string): { id: string; kind: CompanyResource['kind']; name: string; description: string; version: number; installed: boolean; decision: ResourceDecision }[] {
    const actor = this.directory.self(token)
    const state = this.read()
    const generation = this.directory.enrolledMember(actor.org, actor.user).generation
    const resources = state.resources.filter(r => r.org === actor.org)
    resources.sort((a, b) => Number(b.featured) - Number(a.featured) || a.order - b.order)
    return resources.flatMap((row) => {
      const decision = this.decide(state, row, actor.user), version = row.versions.find(v => v.number === row.published)
      if (!decision.allowed || !version) return []
      const installed = state.installations.find(i =>
        i.org === actor.org && i.user === actor.user && i.generation === generation && i.resource === row.id,
      )
      return [{ id: row.id, kind: row.kind, name: version.content.name, description: version.content.description, version: version.number, installed: decision.installation === 'mandatory' || (installed ? installed.installed : decision.installation !== 'optional'), decision }]
    })
  }
  /** Load an exact authorized publication and recheck every pinned dependency.
   * @param token Employee login.
   * @param id Resource identity.
   * @param version Explicit published version.
   * @returns The selected configuration and recursively admitted dependencies.
   */
  load(token: string, id: string, version: number): { id: string; version: number; content: ResourceContent }[] {
    const actor = this.directory.self(token)
    const s = this.read()
    const visited = new Set<string>()
    const output: { id: string; version: number; content: ResourceContent }[] = []
    const read = (key: string, number: number): void => {
      if (visited.has(key)) throw new ResourceError('dependency-cycle', 409)
      const row = s.resources.find(r => r.org === actor.org && r.id === key), fixed = row?.versions.find(v => v.number === number)
      if (!row || !fixed || row.published !== number || !this.decide(s, row, actor.user).allowed) throw new ResourceError('resource-denied', 403)
      visited.add(key)
      for (const ref of fixed.content.dependencies) read(ref.id, ref.version)
      output.push({ id: key, version: number, content: fixed.content }); visited.delete(key)
    }
    read(id, version)
    return output
  }
  /** Commit an employee installation preference while preserving mandatory policies.
   * @param token Employee login.
   * @param id Published resource.
   * @param installed Desired preference.
   */
  async install(token: string, id: string, installed: boolean): Promise<void> {
    await this.write((state) => {
      const actor = this.directory.self(token), row = state.resources.find(r => r.id === id && r.org === actor.org)
      if (!row || !this.decide(state, row, actor.user).allowed || row.published === null) throw new ResourceError('resource-denied', 403)
      if (!installed && this.decide(state, row, actor.user).installation === 'mandatory') throw new ResourceError('mandatory-install', 403)
      const generation = this.directory.enrolledMember(actor.org, actor.user).generation
      state.installations = state.installations.filter(i => !(i.org === actor.org && i.user === actor.user && i.resource === id))
      state.installations.push({ org: actor.org, user: actor.user, generation, resource: id, version: row.published, installed })
      this.audit(state, actor.org, actor.user, installed ? 'install' : 'uninstall', id)
    })
  }
  private audit(s: ResourceState, org: string, actor: string, action: string, target: string): void {
    s.history.push({ id: randomUUID(), org, actor, action, target, at: new Date().toISOString() })
  }
  private write(work: (state: ResourceState) => void): Promise<void> {
    const task = this.tail.then(async () => { if (this.stopped) throw new ResourceError('unavailable', 503); const next = this.read(); work(next); next.revision++; await this.db.global.set(resourceState.parse(next)) })
    this.tail = task.then(() => undefined, () => undefined)
    return task
  }
  /** Apply one optimistic authoring operation; publication never overwrites retained versions.
   * @param token Management login.
   * @param org Selected company.
   * @param form Submitted fields and ledger revision.
   */
  async change(token: string, org: string, form: URLSearchParams): Promise<void> {
    await this.write((s) => {
      this.manage(token, org, true)
      if (form.get('revision') !== String(s.revision)) throw new ResourceError('stale', 409)
      const operation = form.get('operation'), id = form.get('id') ?? '', actor = this.directory.self(token).user, kind = resourceKind.parse(form.get('kind'))
      const row = s.resources.find(r => r.org === org && r.id === id && r.kind === kind)
      let target = id
      if (operation === 'category') {
        const name = form.get('name')?.trim() ?? ''
        if (!name || name.length > 80 || s.categories.some(c => c.org === org && c.kind === kind && c.name === name)) throw new ResourceError('duplicate-name', 409)
        target = randomUUID(); s.categories.push({ id: target, org, kind, name, audience: this.audience(form, org) })
      } else if (operation === 'remove-category') {
        if (!s.categories.some(c => c.id === id && c.org === org && c.kind === kind)) throw new ResourceError('missing-resource', 409)
        if (s.resources.some(r => r.org === org && r.category === id && !r.deleted)) throw new ResourceError('category-in-use', 409)
        s.categories = s.categories.filter(c => c.id !== id)
      } else if (operation === 'policy') {
        const mode = form.get('mode'), resources = form.get('resources')?.split(',').filter(Boolean) ?? [], name = form.get('name')?.trim() ?? ''
        if (!name || !['limit','deny','default','mandatory','mandatory-removable'].includes(mode ?? '') || resources.some(key => !s.resources.some(r => r.org === org && r.kind === kind && r.id === key && !r.deleted))) throw new ResourceError('invalid-policy')
        const parsed = resourceState.shape.policies.element.parse({
          id: randomUUID(), org, kind, mode, name, resources, audience: this.audience(form, org),
        })
        target = parsed.id; s.policies.push(parsed)
      } else if (operation === 'remove-policy') {
        if (!s.policies.some(p => p.org === org && p.id === id && p.kind === kind)) throw new ResourceError('missing-resource', 409)
        s.policies = s.policies.filter(p => p.id !== id)
      } else if (operation === 'save' || operation === 'import-legacy') {
        if (id && !row) throw new ResourceError('missing-resource', 409)
        let content: ResourceContent = { ...emptyResourceContent(), name: form.get('name') ?? '', description: form.get('description') ?? '', instructions: form.get('instructions') ?? '', model: form.get('model') ?? '', welcome: form.get('welcome') ?? '', prompts: (form.get('prompts') ?? '').split('\n').filter(Boolean), expertType: form.get('expertType') === 'team' ? 'team' : 'single', context: { currentFile: form.get('currentFile') === 'on', knowledge: form.get('knowledge') === 'on' }, connector: { binding: form.get('binding') ?? '', action: form.get('action') ?? '' }, files: row?.versions.at(-1)?.content.files ?? [], packageName: row?.versions.at(-1)?.content.packageName ?? '', packageVersion: row?.versions.at(-1)?.content.packageVersion ?? '' }
        const refs = (form.get('dependencies') ?? '').split(',').filter(Boolean)
        content.dependencies = refs.map((key) => { const dependency = s.resources.find(r => r.org === org && r.id === key && !r.deleted && r.published !== null); if (!dependency || dependency.id === id || dependency.published === null) throw new ResourceError('invalid-dependency'); return { id: key, version: dependency.published } })
        content.steps = (form.get('steps') ?? '').split('\n').filter(Boolean).map((instruction, i) => ({ title: String(i + 1), instruction }))
        let legacy: string | undefined
        if (operation === 'import-legacy') {
          const old = this.group.resources().tenant?.manage(token, org).resources.find(r => r.id === form.get('legacy') && r.kind === kind)
          if (!old || s.resources.some(r => r.org === org && r.legacy === old.id)) throw new ResourceError('already-imported', 409)
          content = { ...emptyResourceContent(), name: old.name, instructions: old.body }; legacy = old.id
        }
        if (form.get('package')) content = { ...content, ...readResourcePackage(form.get('package') ?? '', kind, this.maxBytes) }
        const parsed = resourceContent.safeParse(content)
        if (!parsed.success || Buffer.byteLength(JSON.stringify(content)) > this.maxBytes) throw new ResourceError('invalid-content')
        if (s.resources.some(r => r.org === org && r.kind === kind && !r.deleted && r.id !== id && r.versions.at(-1)?.content.name === content.name)) throw new ResourceError('duplicate-name', 409)
        const category = form.get('category') ?? '', order = Number(form.get('order') ?? 0)
        if (!Number.isSafeInteger(order) || order < 0 || category && !s.categories.some(c => c.id === category && c.org === org && c.kind === kind)) throw new ResourceError('invalid-content')
        if (row?.versions.at(-1)?.content.packageName && content.packageName !== row.versions.at(-1)?.content.packageName) throw new ResourceError('package-identity')
        const next = { number: (row?.versions.length ?? 0) + 1, at: new Date().toISOString(), actor, content: parsed.data, findings: inspectResource([{ path: 'instructions.md', text: content.instructions }, ...content.files]) }
        if (row) { if (row.deleted) throw new ResourceError('missing-resource', 409); row.versions.push(next); row.revision++ }
        else { target = randomUUID(); s.resources.push({ id: target, org, kind, revision: 1, enabled: true, deleted: false, category, order, featured: form.get('featured') === 'on', audience: this.audience(form, org), published: null, versions: [next], ...(legacy ? { legacy } : {}) }) }
      } else if (row && !row.deleted) {
        const selected = row.versions.find(v => String(v.number) === form.get('version'))
        if (operation === 'publish' || operation === 'rollback') {
          if (!selected || selected.findings.length && !selected.review) throw new ResourceError('review-required', 409)
          const c = selected.content
          if (['agents','experts','playbooks','instructions'].includes(kind) && !c.instructions.trim()) throw new ResourceError('missing-instructions')
          if (kind === 'skills' && !c.files.some(f => f.path === 'SKILL.md') || kind === 'suites' && !c.packageName) throw new ResourceError('package-required')
          if (kind === 'connectors' && (!c.connector.binding || !c.connector.action)) throw new ResourceError('connection-required')
          for (const ref of c.dependencies) if (!s.resources.some(r => r.org === org && r.id === ref.id && r.published === ref.version && r.enabled && !r.deleted)) throw new ResourceError('invalid-dependency')
          row.published = selected.number; row.enabled = true
        } else if (operation === 'review') {
          const reason = form.get('reason')?.trim()
          if (!selected || !reason || reason.length > 500) throw new ResourceError('review-reason')
          selected.review = { actor, at: new Date().toISOString(), reason }
        } else if (operation === 'withdraw') row.enabled = false
        else if (operation === 'delete') { row.enabled = false; row.deleted = true }
        else if (operation === 'audience') { row.audience = this.audience(form, org); row.featured = form.get('featured') === 'on'; row.order = Number(form.get('order') ?? 0); if (!Number.isSafeInteger(row.order) || row.order < 0) throw new ResourceError('invalid-content') }
        else throw new ResourceError('invalid-operation')
        row.revision++
      } else throw new ResourceError('missing-resource', 409)
      this.audit(s, org, actor, operation ?? '', target)
    })
  }
  /** Retain department references until policies or publications have been updated.
   * @param org Company.
   * @param id Department being removed.
   * @returns Whether any current configuration references it.
   */
  referencesDepartment(org: string, id: string): boolean {
    const s = this.read()
    return [...s.resources.filter(r => !r.deleted), ...s.policies, ...s.categories].some(r =>
      r.org === org && r.audience.departments.includes(id),
    )
  }
  /** Close admission and drain every accepted write before storage closes. */
  async stop(): Promise<void> { this.stopped = true; await this.tail }
}
