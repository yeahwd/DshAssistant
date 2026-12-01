import { WorkplacePermissions, type WorkplacePermission } from './role-permissions.ts'
/** Registered destinations for the private workplace console. */
/** Action required to open a destination. */
export type PagePermission = 'company' | 'member' | 'audit' | 'operate' | 'inspect' | 'roles' | 'seats' | 'visibility' | `${string}.read` | `${string}.write` | `${string}.export` | `${string}.admin`
/** Built-in page actions checked on server-rendered visits. */
export const destinations = {
  overview: 'company',
  members: 'member',
  access: 'inspect',
  assistants: 'member',
  policy: 'company',
  controls: 'company',
  knowledge: 'member',
  usage: 'audit',
  delivery: 'member',
  audit: 'audit',
  operations: 'operate',
  account: 'member',
} as const satisfies Record<string, PagePermission>

/** Host-provided read-only page. Its required permission is checked on navigation and direct requests. */
export interface WorkplacePage {
  id: string
  title: { en: string; zh: string }
  permission: PagePermission
  /** @returns Whether the contributing provider is ready to serve this page. */
  available(): boolean
  /** Return localized text fields for a company within the caller's scope.
   * @param org Authorized company.
   * @param user Acting subject.
   * @param language Display locale.
   * @returns Read-only rows of labels and values.
   */
  read(org: string, user: string, language: 'en' | 'zh'): readonly (readonly [string, string])[]
}

/** Plugin contributions are installation-local and removed with their registering effect. */
export class WorkplaceConsolePages {
  constructor(private readonly permissions = new WorkplacePermissions()) {}

  /** Register an application's permissions through the provider's effect.
   * @param permission Localized action metadata enforced by the application owner with Directory.permitsModule.
   * @returns Disposer that immediately withdraws the permission.
   */
  registerPermission(permission: WorkplacePermission): () => void { return this.permissions.register(permission) }

  private readonly evidence = new Map<string,(org:string)=>{ records:number;events?:readonly { id:string;action:string;at:string }[] }>()

  /** Register a capability's company-scoped diagnostics and metadata-only audit events.
   * @param id Capability identifier.
   * @param read Query only this company's source ledger.
   * @returns Unregister this provider.
   */
  registerEvidence(id:string,read:(org:string)=>{ records:number;events?:readonly { id:string;action:string;at:string }[] }):()=>void {
    if (!/^[a-z][a-z0-9-]{0,63}$/u.test(id) || this.evidence.has(id)) throw new Error('Duplicate or invalid evidence provider')
    this.evidence.set(id,read)
    return ()=>{if (this.evidence.get(id)===read) this.evidence.delete(id)}
  }

  /** Read enabled capability diagnostics, including audit references only for employee audit requests.
   * @param org Authorized company.
   * @param events Include event references.
   * @returns Provider counts and requested event metadata.
   */
  diagnostics(org:string,events=false): { provider:string;records:number;events?:readonly { id:string;action:string;at:string }[] }[] {
    return Array.from(this.evidence,([provider,read])=>{
      const row=read(org)
      return { provider,records:row.records,...(events?{ events:row.events ?? [] }:{}) }
    })
  }

  private readonly pages = new Map<string, WorkplacePage>()

  /** Register a private console page.
   * @param page Unique ID, required action, availability and authorized read.
   * @returns Disposer for the contributing plugin.
   */
  register(page: WorkplacePage): () => void {
    if (!/^[a-z][a-z0-9-]{0,63}$/u.test(page.id) || this.pages.has(page.id) || Object.hasOwn(destinations, page.id))
      throw new Error('Invalid or duplicate workplace page')
    this.pages.set(page.id, page)
    let registered = true
    return () => {
      if (registered) this.pages.delete(page.id)
      registered = false
    }
  }

  /** List only available pages permitted in the current company context.
   * @param allowed Live server-side action check.
   * @returns Permitted page contributions.
   */
  visible(allowed: (permission: PagePermission) => boolean): WorkplacePage[] {
    return [...this.pages.values()].filter(page => allowed(page.permission) && page.available())
  }
}
