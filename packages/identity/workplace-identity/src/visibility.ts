/** Live directory filtering with explicit restriction precedence and multi-department identities. */
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { AccessError, type Directory } from './access.ts'
import type { GroupOffice } from './group.ts'
import { directorySelector, visibilityRule } from './visibility-state.ts'
import { indexDepartments, departmentBranch } from './departments.ts'
import { CompanyRoles } from './roles.ts'

type Selector = z.infer<typeof directorySelector>
const change = z.intersection(z.object({ revision: z.int().nonnegative(), requestId: z.uuidv4() }), z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('save'), rule: visibilityRule.omit({ org: true }) }),
  z.object({ operation: z.literal('delete'), id: z.uuidv4() }),
]))
/** Rules are evaluated at every directory read; removing a role or rule takes effect immediately. */
export class DirectoryVisibility {
  constructor(private readonly directory: Directory, private readonly group: Pick<GroupOffice, 'hierarchy' | 'departmentOf' | 'departmentsOf'>) {}

  private departments(org: string, selector: Selector): Set<string> {
    const tree = indexDepartments(this.group.hierarchy(org).departments)
    return selector.all ? new Set(tree.byId.keys()) : new Set(selector.departments.flatMap(id => [...departmentBranch(tree, id)]))
  }

  private matches(org: string, selector: Selector, user: string): boolean {
    return selector.all || selector.users.includes(user) ||
      this.group.departmentsOf(org, user).some(id => this.departments(org, selector).has(id))
  }

  /** Evaluate an employee directory lookup without granting resource access.
   * @param org Company.
   * @param viewer Active reader.
   * @param target Active employee being looked up.
   * @returns Visibility and the rule category deciding it.
   */
  decision(org: string, viewer: string, target: string): { visible: boolean; reason: string } {
    this.directory.enrolledMember(org, viewer); this.directory.enrolledMember(org, target)
    if (viewer === target) return { visible: true, reason: 'self' }
    const rules = this.directory.enterprise().visibility?.filter(r => r.org === org) ?? []
    const own = this.group.departmentsOf(org, viewer), identities = this.group.departmentsOf(org, target)
    const all = rules.filter(r => r.kind === 'all' && this.matches(org, r.targets, viewer) && !this.matches(org, r.exempt, viewer))
    if (all.length) return { visible: all.every(r => this.matches(org, r.allowed, target)), reason: 'all' }
    const outside = rules.filter(r => r.kind === 'outside' && !this.matches(org, r.exempt, viewer) && (r.targets.all || r.targets.users.includes(viewer) || (own.length > 0 && own.every(id => this.departments(org, r.targets).has(id)))))
    const tree = indexDepartments(this.group.hierarchy(org).departments)
    const related = new Set(own.flatMap((id) => {
      const path = [id]
      let parent = tree.byId.get(id)?.parentId
      while (parent) { path.push(parent); parent = tree.byId.get(parent)?.parentId }
      return path
    }))
    if (!outside.every(r => identities.some(id => related.has(id)) || this.matches(org, r.allowed, target))) return { visible: false, reason: 'outside' }
    const hidden = rules.filter(r => r.kind === 'hidden' && !this.matches(org, r.exempt, viewer))
    if (hidden.some(r => r.targets.all || r.targets.users.includes(target))) return { visible: false, reason: 'hidden-member' }
    const visible = !identities.length ||
      identities.some(id => own.includes(id) || hidden.every(r => !this.departments(org, r.targets).has(id)))
    return { visible, reason: visible ? 'visible' : 'hidden-department' }
  }

  /** Read the company-wide rule editor, restricted to an unrestricted visibility grant.
   * @param token Live administrator.
   * @param org Company.
   * @returns Persisted rules and reviewed revision.
   */
  snapshot(token: string, org: string): { revision: number; rules: z.infer<typeof visibilityRule>[]; canWrite: boolean } {
    const roles = new CompanyRoles(this.directory, this.group)
    if (!roles.allowsAll(token, org, 'visibility.read')) throw new AccessError(403)
    const ledger = this.directory.enterprise()
    return { revision: ledger.revision, rules: ledger.visibility?.filter(r => r.org === org) ?? [], canWrite: roles.allowsAll(token, org, 'visibility.write') }
  }

  /** Save or delete a visibility rule atomically with its retry receipt.
   * @param token Live administrator.
   * @param org Company.
   * @param input Wire command.
   * @returns Durable receipt identifier.
   */
  change(token: string, org: string, input: unknown): Promise<{ id: string }> {
    return this.directory.serialize(async () => {
      if (!new CompanyRoles(this.directory, this.group).allowsAll(token, org, 'visibility.write')) throw new AccessError(403)
      const parsed = change.safeParse(input); if (!parsed.success) throw new AccessError(400)
      const cmd = parsed.data, ledger = this.directory.enterprise(), actor = this.directory.self(token).user
      const fingerprint = createHash('sha256').update(JSON.stringify(cmd)).digest('hex')
      const prior = ledger.changes.find(c => c.org === org && c.actor === actor && c.action === 'visibility' && c.details?.requestId === cmd.requestId)
      if (prior) { if (prior.details?.fingerprint !== fingerprint) throw new AccessError(409); return { id: prior.id } }
      if (ledger.revision !== cmd.revision) throw new AccessError(409)
      if (cmd.operation === 'save') {
        for (const selector of [cmd.rule.targets, cmd.rule.allowed, cmd.rule.exempt]) {
          if (selector.departments.some(id => !this.group.hierarchy(org).departments.some(d => d.id === id))) throw new AccessError(400)
          for (const user of selector.users) this.directory.enrolledMember(org, user)
        }
        if (!cmd.rule.targets.all && !cmd.rule.targets.users.length && !cmd.rule.targets.departments.length) throw new AccessError(400)
      }
      const target = cmd.operation === 'save' ? cmd.rule.id : cmd.id
      ledger.visibility = (ledger.visibility ?? []).filter(r => r.org !== org || r.id !== target)
      if (cmd.operation === 'save') ledger.visibility.push({ ...cmd.rule, org })
      const id = randomUUID()
      ledger.changes.push({ id, org, actor, target, action: 'visibility', details: { requestId: cmd.requestId, fingerprint }, reason: cmd.operation, time: new Date().toISOString(), revision: ++ledger.revision })
      await this.directory.saveEnterprise(ledger)
      return { id }
    })
  }
}
