/** Enterprise navigation, underlying authorized destinations and corresponding operator manuals. */
import { consoleIcon } from './console-icons.ts'
import { escape as e } from './page.ts'
import type { destinations, PagePermission } from './console-pages.ts'

type Section = keyof typeof destinations
type Leaf = { id: string; zh: string; en: string; view: Section; manual: number | null; permission?: PagePermission }
type Entry = {
  zh: string
  en: string
  icon: Parameters<typeof consoleIcon>[0]
  direct?: boolean
  beta?: boolean
  pages: readonly Leaf[]
}
/** Permission-owning module for existing private console pages.
 * @param id Console page identifier.
 * @returns Owning module, or undefined for employee and deployment-only pages.
 */
export function tenantModule(id: string): string | undefined {
  const owners: Record<string, string> = {
    agents: 'resources', models: 'models', skills: 'resources', suites: 'resources', playbooks: 'resources', experts: 'resources', instructions: 'resources', connectors: 'resources', 'buddy-apps': 'applications',
    branding: 'client', landing: 'client', channels: 'client', sharing: 'client', 'client-features': 'client',
    security: 'security', endpoint: 'security', company: 'settings', meter: 'settings',
    'member-usage': 'usage', 'org-usage': 'usage', 'app-usage': 'usage', ledger: 'usage', analytics: 'usage', breakdown: 'usage', monitor: 'usage', traces: 'usage', runtimes: 'usage', 'agent-sessions': 'usage',
    'admin-log': 'audit', 'dialogue-log': 'audit',
  }
  return owners[id]
}

function leaf<const Id extends string>(
  id: Id,
  zh: string,
  en: string,
  view: Section,
  manual: number | null,
  permission?: PagePermission,
) {
  const owner = tenantModule(id)
  const access: PagePermission | undefined = owner ? `${owner}.read` : permission
  return { id, zh, en, view, manual, ...(access ? { permission: access } : {}) }
}
/** Tenant navigation follows the company menu order and uses localized titles on every destination. */
export const tenantMenu = [
  {
    zh: '组织概览',
    en: 'Organization overview',
    icon: 'overview',
    direct: true,
    pages: [leaf('overview', '组织概览', 'Organization overview', 'overview', 140224)],
  },
  {
    zh: '企业智能体',
    en: 'Enterprise agents',
    icon: 'agent',
    beta: true,
    pages: [
      leaf('agents', '智能体管理', 'Agents', 'assistants', 140409),
      leaf('runtimes', '运行环境', 'Runtimes', 'usage', 140409),
      leaf('agent-sessions', '会话管理', 'Sessions', 'usage', 140409),
    ],
  },
  {
    zh: 'AI 资源管理',
    en: 'AI resources',
    icon: 'ai',
    pages: [
      leaf('models', '模型管理', 'Models', 'policy', 134418),
      leaf('playbooks', 'Playbook', 'Playbooks', 'assistants', 134451, 'company'),
      leaf('skills', '技能管理', 'Skills', 'policy', 134420),
      leaf('suites', '套件管理', 'Suites', 'policy', 140494),
      leaf('experts', '专家管理', 'Experts', 'assistants', 134421, 'company'),
      leaf('instructions', '自定义指令', 'Custom instructions', 'assistants', 134452, 'company'),
      leaf('connectors', '连接器管理', 'Connectors', 'policy', 134453),
      leaf('buddy-apps', 'Buddy 应用管理', 'Buddy apps', 'policy', 141165),
      leaf('knowledge', '知识资料', 'Knowledge library', 'knowledge', null),
    ],
  },
  {
    zh: '可观测中心',
    en: 'Observability',
    icon: 'pulse',
    pages: [
      leaf('monitor', '实时监控', 'Live monitoring', 'usage', 140274),
      leaf('traces', '会话追踪', 'Trace explorer', 'usage', 140275),
    ],
  },
  {
    zh: '客户端配置',
    en: 'Client configuration',
    icon: 'client',
    pages: [
      leaf('branding', '客户端定制', 'Client customization', 'delivery', 139908, 'company'),
      leaf('landing', '默认落地页', 'Default landing page', 'delivery', 139909, 'company'),
      leaf('channels', '助理设置', 'Assistant channels', 'delivery', 140225, 'company'),
      leaf('sharing', '分享与协作', 'Sharing and collaboration', 'delivery', 139910, 'company'),
      leaf('packages', '打包与升级', 'Packaging and upgrades', 'delivery', 140228, 'company'),
      leaf('client-features', '客户端功能管理', 'Client features', 'delivery', 140758, 'company'),
      leaf('downloads', '客户端获取', 'Client downloads', 'delivery', 140223),
    ],
  },
  {
    zh: '安全中心',
    en: 'Security center',
    icon: 'shield',
    pages: [
      leaf('security', '综合管理', 'Security policies', 'controls', 141073),
      leaf('endpoint', '客户端安全', 'Client security', 'controls', 141074),
    ],
  },
  {
    zh: '订阅与用量',
    en: 'Subscriptions and usage',
    icon: 'pending',
    pages: [
      leaf('subscription', '订阅管理', 'Subscription', 'overview', 139897),
      leaf('member-usage', '成员用量', 'Member usage', 'usage', 139896),
      leaf('org-usage', '组织用量', 'Organization usage', 'usage', 139890),
      leaf('app-usage', '应用用量', 'Application usage', 'usage', 139898),
      leaf('ledger', '用量明细', 'Usage details', 'usage', 139899),
    ],
  },
  {
    zh: '数据统计',
    en: 'Statistics',
    icon: 'usage',
    pages: [
      leaf('analytics', '研效看板', 'Activity dashboard', 'usage', 134450),
      leaf('breakdown', '明细数据', 'Detailed statistics', 'usage', 139911),
    ],
  },
  {
    zh: '开放与集成',
    en: 'Developer integrations',
    icon: 'integrate',
    pages: [leaf('applications', '自建应用', 'Custom applications', 'operations', 139913, 'company')],
  },
  {
    zh: '日志管理',
    en: 'Logs',
    icon: 'log',
    pages: [
      leaf('admin-log', '管理员日志', 'Administrator log', 'audit', 134425),
      leaf('dialogue-log', '对话日志', 'Conversation log', 'audit', 139912),
    ],
  },
  {
    zh: '组织与成员',
    en: 'Organization and members',
    icon: 'members',
    pages: [
      leaf('directory', '组织架构', 'Organization directory', 'members', 138246),
      leaf('sources', '数据源管理', 'Directory sources', 'access', 138250, 'company'),
      leaf('auth', '认证源管理', 'Authentication sources', 'access', 138265, 'company'),
      leaf('workbenches', '工作台', 'Workbenches', 'access', 140676, 'company'),
      leaf('visibility', '可见范围设置', 'Directory visibility', 'access', 140410, 'visibility'),
    ],
  },
  {
    zh: '角色管理',
    en: 'Role management',
    icon: 'role',
    direct: true,
    pages: [leaf('roles', '角色管理', 'Role management', 'access', 134412, 'roles')],
  },
  {
    zh: '席位管理',
    en: 'Seat management',
    icon: 'seat',
    direct: true,
    pages: [leaf('seats', '席位管理', 'Seat management', 'access', 138273, 'seats')],
  },
  {
    zh: '企业设置',
    en: 'Enterprise settings',
    icon: 'company',
    pages: [
      leaf('company', '企业信息', 'Company information', 'operations', 134608, 'company'),
      leaf('proxies', '系统代理设置', 'System proxies', 'operations', 138272),
      leaf('network', '网络设置', 'Network settings', 'operations', 134424),
      leaf('meter', '计量设置', 'Metering settings', 'operations', 139914, 'company'),
      leaf('operations', '部署运维', 'Deployment operations', 'operations', null),
    ],
  },
] as const satisfies readonly Entry[]

const auxiliaryPages = [
  leaf('provision', '添加与导入成员', 'Add and import members', 'access', 138246, 'company'),
] as const

/** Stable screen identifier used in authenticated navigation forms. */
export type TenantScreen = (typeof tenantMenu)[number]['pages'][number]['id'] | (typeof auxiliaryPages)[number]['id']
type ResolvedPage = Leaf & { id: TenantScreen }
const all: readonly ResolvedPage[] = [...tenantMenu.flatMap<ResolvedPage>(row => row.pages), ...auxiliaryPages]
/** Look up a management screen before evaluating its role and company scope.
 * @param id Submitted screen identifier.
 * @returns Destination and optional additional role requirement.
 */
export const tenantPage = (id: string): ResolvedPage | undefined => all.find(item => item.id === id)
/** Render the menu with native keyboard-accessible expansion and scoped form actions.
 * @param locale Selected language.
 * @param current Current screen.
 * @param visible Permission check for the current company.
 * @param link Session-bound navigation form.
 * @returns Menu rows available to the current login.
 */
export function tenantNavigation(
  locale: 'zh' | 'en',
  current: string,
  visible: (page: Leaf) => boolean,
  link: (page: Leaf, body: string, selected: boolean) => string,
): string {
  const active = current === 'provision' ? 'directory' : current
  return (tenantMenu as readonly Entry[])
    .map((row) => {
      const pages = row.pages.filter(visible)
      const first = pages[0]
      if (!first) return ''
      const title = consoleIcon(row.icon) + '<span>' + e(row[locale]) + '</span>'
      if (row.direct) return link(first, title, first.id === active)
      const selected = pages.some(p => p.id === active)
      return (
        '<details class="tenant-category"' +
        (selected ? ' open' : '') +
        '><summary data-menu-key="' + first.id + '-group">' +
        title +
        (row.beta ? '<small class="beta">Beta</small>' : '') +
        '<i aria-hidden="true"></i></summary><div>' +
        pages.map(p => link(p, '<span>' + e(p[locale]) + '</span>', p.id === active)).join('') +
        '</div></details>'
      )
    })
    .join('')
}
