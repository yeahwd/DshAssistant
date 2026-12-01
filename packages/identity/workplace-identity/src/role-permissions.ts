/** Installation-local permission metadata contributed by service owners. */
export interface WorkplacePermission {
  id: string
  title: { en: string; zh: string }
  module: { id: string; en: string; zh: string }
  category: 'enterprise' | 'business' | 'extension'
  scope: 'company' | 'department'
  requires?: string
}
const moduleNames = {
  members: ['组织与成员', 'Organization and members'], departments: ['部门管理', 'Departments'], seats: ['席位管理', 'Seats'], visibility: ['可见范围', 'Directory visibility'],
  models: ['模型管理', 'Models'], resources: ['AI 资源管理', 'AI resources'], client: ['客户端配置', 'Client configuration'], security: ['安全中心', 'Security'], usage: ['订阅与用量', 'Usage'], audit: ['日志管理', 'Audit logs'], settings: ['企业设置', 'Enterprise settings'], applications: ['扩展应用分发', 'Application distribution'],
} as const
const actions: Record<string, string[]> = { members: ['read', 'write', 'export'], departments: ['read', 'write'], seats: ['read', 'write', 'export'], visibility: ['read', 'write'], models: ['read', 'write'], resources: ['read', 'write'], client: ['read', 'write'], security: ['read', 'write'], usage: ['read', 'export'], audit: ['read', 'export'], settings: ['read', 'write'], applications: ['read', 'write'] }
const labels = { read: { zh: '查看', en: 'View' }, write: { zh: '管理', en: 'Manage' }, export: { zh: '导出', en: 'Export' } }
/** Effect-owned extension permissions are unavailable immediately after their provider unregisters. */
export class WorkplacePermissions {
  private readonly entries = new Map<string, WorkplacePermission>()
  constructor() {
    for (const [id, names] of Object.entries(moduleNames)) for (const action of (actions[id] ?? [])) {
      this.entries.set(id + '.' + action, { id: id + '.' + action, title: labels[action as keyof typeof labels], module: { id, zh: names[0], en: names[1] }, category: ['models', 'resources', 'usage', 'applications'].includes(id) ? 'business' : 'enterprise', scope: ['members', 'seats'].includes(id) || id === 'departments' && action === 'read' ? 'department' : 'company', ...(action !== 'read' ? { requires: id + '.read' } : id === 'seats' ? { requires: 'members.read' } : {}) })
    }
  }

  /** Register one extension permission before publishing its consumers.
   * @param permission Localized owner metadata with an app-prefixed identifier.
   * @returns Unregister this exact contribution.
   */
  register(permission: WorkplacePermission): () => void {
    if (!/^app\.[a-z][a-z0-9-]*\.(?:read|write|export|admin)$/u.test(permission.id) || this.entries.has(permission.id) || permission.requires && !this.entries.has(permission.requires)) throw new Error('Invalid or duplicate extension permission')
    const stored = structuredClone(permission); this.entries.set(permission.id, stored)
    return () => { if (this.entries.get(permission.id) === stored) this.entries.delete(permission.id) }
  }

  /** Read detached permission metadata from currently installed owners.
   * @returns Localized permission definitions.
   */
  list(): WorkplacePermission[] {
    const available = (permission: WorkplacePermission, visited = new Set<string>()): boolean => {
      if (visited.has(permission.id)) return false
      visited.add(permission.id)
      const dependency = permission.requires && this.entries.get(permission.requires)
      return !permission.requires || !!dependency && available(dependency, visited)
    }
    return [...this.entries.values()].filter(p => available(p)).map(p => structuredClone(p))
  }
}
