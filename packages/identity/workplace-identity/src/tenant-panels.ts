import { resourcePage } from './resource-page.ts'
import { resourceKind } from './resource-state.ts'
/** Company overview, resource lists, settings and access administration in the tenant console. */
import { seatPage } from './seat-page.ts'
import { visibilityPage } from './visibility-page.ts'
import { escape as e } from './page.ts'
import { tenantModule, tenantPage, type TenantScreen } from './tenant-menu.ts'
import { tenantReport, tenantTable, reportStart, measuredTokens } from './tenant-report.ts'
import type { Directory } from './access.ts'
import type { GroupOffice } from './group.ts'
import type { EnterpriseOffice } from './enterprise.ts'
import { governancePanels } from './governance-page.ts'
import { rolePage } from './role-page.ts'
import { integrationPage } from './integration-page.ts'

const hidden = (k: string, v: string) => '<input type="hidden" name="' + k + '" value="' + e(v) + '">'
const box = (title: string, content: string) =>
  '<section class="panel"><h2>' + e(title) + '</h2>' + content + '</section>'
const input = (k: string, title: string, value = '', max = 80, required = false) =>
  '<label>' +
  e(title) +
  '<input name="' +
  k +
  '" maxlength="' +
  String(max) +
  '" value="' +
  e(value) +
  '"' +
  (required ? ' required' : '') +
  '></label>'
const option = (v: string, s: string, current: string) =>
  '<option value="' + e(v) + '"' + (current === v ? ' selected' : '') + '>' + e(s) + '</option>'
type Form = (path: string, body: string, caption: string, style?: string, attrs?: string) => string
interface Context {
  id: TenantScreen
  en: boolean
  org: string
  company: string
  token: string
  directory: Directory
  group: GroupOffice
  office: EnterpriseOffice
  form: URLSearchParams
  act: Form
  link: (page: TenantScreen, label: string, fields?: string) => string
  legacy: (
    view: 'overview' | 'access' | 'knowledge' | 'account' | 'assistants' | 'controls' | 'usage',
    label: string,
    fields?: string,
  ) => string
  review: (operation: string, fields: string, caption: string) => string
  receipt?: string | undefined
}
/** Render a screen with data from the selected company and its registered providers.
 * @param ctx Company-scoped services, navigation and mutation controls.
 * @returns Page content, or undefined for screens rendered by their existing service owner.
 */
export function tenantPanels(ctx: Context): string | undefined {
  const { id, en, group, org, token, directory, office, act, link, legacy, form } = ctx,
    t = (z: string, a: string) => (en ? a : z)
  const service = group.resources(),
    admin = directory.managesCompany(token, org)
  const family = resourceKind.safeParse(id)
  if (family.success && service.companyResources) return resourcePage(service.companyResources, token, org, family.data, en ? 'en' : 'zh', form, act)
  const store = service.tenant,
    settings = admin || ['resources', 'client', 'settings', 'applications', 'usage'].includes(tenantModule(id) ?? '') && directory.permitsModule(token, org, (tenantModule(id) ?? '') + '.read') ? store?.manage(token, org) : undefined
  const page = tenantPage(id)
  if (!page) throw new Error('Unknown tenant management screen')
  const title = page[en ? 'en' : 'zh'],
    self = directory.self(token)
  const blank = t('暂无记录', 'No records'),
    save = t('保存', 'Save')
  const table = (cols: string[], rows: string[][]) => tenantTable(cols, rows, blank)
  const desc = (s: string) => '<p class="tenant-info">' + e(s) + '</p>'
  const change = (op: string, fields: string, label: string, style = '') =>
    act('tenant-change', hidden('operation', op) + hidden('version', String(settings?.revision)) + fields, label, style)
  const tag = (s: string, on: boolean) => '<span class="badge ' + (on ? 'live' : 'neutral') + '">' + e(s) + '</span>'
  const profile = settings?.settings
  const available = t('已接入', 'Connected'),
    unbound = t('未接入', 'Unavailable')
  const name = profile?.name || ctx.company
  const metric = (label: string, value: string) =>
    '<div><small>' + e(label) + '</small><strong>' + e(value) + '</strong></div>'
  const keyword = form.get('keyword')?.trim().toLowerCase() ?? ''
  const search = () =>
    '<div class="tenant-tools">' +
    act('console', input('keyword', t('搜索', 'Search'), keyword), t('查询', 'Search')) +
    '</div>'
  const matches = (...fields: string[]) => !keyword || fields.some(s => s.toLowerCase().includes(keyword))
  const department = (key: string) =>
    group.hierarchy(org).departments.find(d => d.id === key)?.name ?? t('未分配', 'Unassigned')
  const noContract = t('未录入合同', 'No contract on file')
  const quota = () => {
    const seats = office.settings(token, org)
    return (
      '<div class="tenant-kpis">' +
      metric(t('当前版本', 'Edition'), t('集团私有化版', 'Private enterprise')) +
      metric(t('已分配席位', 'Assigned seats'), String(seats.used)) +
      metric(
        t('剩余可分配席位', 'Available seats'),
        seats.limit === null ? t('未设上限', 'Uncapped') : String(Math.max(0, seats.limit - seats.used)),
      ) +
      metric(t('有效期至', 'Expires'), noContract) +
      '</div>'
    )
  }
  if (id === 'overview') {
    const seats = office.settings(token, org),
      s = service.reports?.report(token, org),
      start = reportStart('cycle', profile?.billingDay ?? 1, new Date())
    const count = s
      ? (measuredTokens(
        s.models.filter(row => Date.parse(row.at) >= start),
        s.models,
      )?.toLocaleString() ?? t('暂无计量', 'No measurements'))
      : t('暂无计量', 'No measurements')
    const work = s?.workers?.filter(r => r.at && Date.parse(r.at) >= start)
    const units =
      work?.length && work.every(r => r.units !== null)
        ? work.reduce((n, r) => n + (r.units ?? 0), 0).toLocaleString()
        : t('暂无计量', 'No measurements')
    const step = (n: number, label: string, description: string, action: string) =>
      '<article><span class="step">' +
      String(n) +
      '</span><div><h3>' +
      label +
      '</h3><p>' +
      description +
      '</p>' +
      action +
      '</div></article>'
    const updates = new Date().toISOString().slice(0, 19).replace('T', ' ') + ' UTC'
    const suites: [string, boolean, TenantScreen][] = [
      [t('部门助手', 'Department assistants'), !!service.library, 'agents'],
      [t('企业知识库', 'Company library'), !!service.library, 'knowledge'],
      [t('模型服务', 'Model services'), !!service.models, 'models'],
      [t('客户端分发', 'Client distribution'), !!service.delivery?.artifacts.length, 'packages'],
    ]
    const guide = form.get('guide') !== 'off'
    return (
      '<div class="tenant-overview-controls"><small>' +
      t('数据更新时间', 'Updated') +
      ' · ' +
      updates +
      '</small>' +
      link(
        'overview',
        guide ? t('收起快速上手', 'Hide quick start') : t('显示快速上手', 'Show quick start'),
        hidden('guide', guide ? 'off' : 'on'),
      ) +
      '</div>' +
      (guide
        ? box(
          t('快速上手', 'Quick start'),
          '<div class="quick-steps">' +
              step(
                1,
                t('导入成员', 'Import members'),
                t('建立公司通讯录', 'Build your company directory'),
                link('directory', t('添加成员', 'Add members')),
              ) +
              step(
                2,
                t('分配席位', 'Assign seats'),
                t('为员工开通使用资格', 'Grant employee access'),
                link('seats', t('立即分配', 'Assign seats')),
              ) +
              step(
                3,
                t('登录账号', 'Sign in'),
                t('从私有入口获取客户端', 'Get the client from your deployment'),
                link('downloads', t('登录引导', 'Client access')),
              ) +
              '</div>',
        )
        : '') +
      box(
        t('订阅', 'Subscription'),
        quota() +
          '<div class="actions">' +
          link('subscription', t('订阅管理', 'Manage subscription')) +
          link('seats', t('管理席位', 'Manage seats')) +
          '</div>',
      ) +
      box(
        t('用量概览', 'Usage overview'),
        '<div class="tenant-kpis">' +
          metric(t('本周期 Tokens', 'Tokens this cycle'), count) +
          metric(t('作业用量（内部单位）', 'Worker usage (internal units)'), units) +
          metric(t('席位上限', 'Seat limit'), seats.limit === null ? t('未设上限', 'Uncapped') : String(seats.limit)) +
          '</div>' +
          link('ledger', t('用量明细', 'Usage details')),
      ) +
      box(
        t('智能体套件', 'Agent suites'),
        table(
          [t('产品', 'Product'), t('权益', 'Entitlement'), t('状态', 'Status'), t('操作', 'Actions')],
          suites.map(([s, on, page]) => [
            e(s),
            t('私有部署', 'Private deployment'),
            tag(on ? available : unbound, on),
            link(page, t('管理', 'Manage')),
          ]),
        ),
      ) +
      legacy('overview', t('查看集团与公司运行概况', 'View group and company operations'), hidden('scope', 'group'))
    )
  }
  if (id === 'subscription')
    return (
      box(t('当前订阅', 'Current subscription'), quota() + link('seats', t('查看席位分配', 'View seat assignments'))) +
      box(
        t('合同及订单', 'Contracts and orders'),
        desc(
          t(
            '当前部署未接入商户或合同系统。套餐、到期日和 Credit 余额由合同系统提供。',
            'No contract or merchant system is connected. Plan expiry and Credit balances require contract data.',
          ),
        ),
      )
    )
  if (
    [
      'ledger',
      'member-usage',
      'org-usage',
      'app-usage',
      'monitor',
      'traces',
      'analytics',
      'breakdown',
      'dialogue-log',
      'agent-sessions',
      'runtimes',
    ].includes(id)
  ) {
    return (
      tenantReport({
        id,
        en,
        form,
        report: service.reports?.report(token, org),
        billingDay: service.tenant?.cycle(token, org) ?? 1,
        department,
        act,
        trace: key => link('traces', key, hidden('lookup', key) + hidden('period', form.get('period') ?? 'cycle')),
      }) + (service.reports && directory.permitsModule(token, org, 'usage.export')
        ? act('usage-export', '', t('导出用量明细', 'Export usage details')) : '') + (id === 'ledger' ? legacy('usage', t('查看完整对账单', 'View full reconciliation statement')) : '')
    )
  }
  if (id === 'roles') return rolePage(en ? 'en' : 'zh', directory, group, token, org, form.get('selectedRole') ?? '')
  if (id === 'seats') return seatPage(en ? 'en' : 'zh', directory, group, token, org, form.get('seatPolicy') ?? '', form.get('seatTab') ?? '')
  if (id === 'buddy-apps') {
    if (!profile) return desc(unbound)
    const apps = (group.mapping?.partnerApplications ?? []).filter(a => a.org === org && matches(a.name, a.provider))
    return box(
      t('应用列表', 'Applications'),
      search() +
        table(
          [
            t('应用', 'Application'),
            t('来源', 'Source'),
            t('授权状态', 'License'),
            t('客户端展示与可见范围', 'Visibility and audience'),
          ],
          apps.map((app) => {
            const policy = profile.apps.find(p => p.id === app.id)
            const fields =
              hidden('id', app.id) +
              '<select aria-label="' +
              t('客户端展示', 'Client visibility') +
              '" name="enabled">' +
              option('off', t('隐藏', 'Hidden'), policy?.enabled ? 'on' : 'off') +
              option('on', t('展示', 'Visible'), policy?.enabled ? 'on' : 'off') +
              '</select><select name="department" aria-label="' +
              t('可见范围', 'Audience') +
              '">' +
              option('', t('全公司', 'Company'), policy?.department ?? '') +
              group
                .hierarchy(org)
                .departments.map(d => option(d.id, d.name, policy?.department ?? ''))
                .join('') +
              '</select>'
            return [
              e(app.name),
              e(app.provider),
              tag(app.licensed ? t('已授权', 'Licensed') : t('未授权', 'Unlicensed'), app.licensed),
              change('partner-distribution', fields, save),
            ]
          }),
        ) +
        desc(
          t(
            '应用与席位取自部署方导入的合作方授权清单。成员须同时满足授权和展示范围。',
            'The deployment imports the partner license and seats. Employees must satisfy both the license and the distribution scope.',
          ),
        ),
    )
  }
  if (id === 'playbooks' || id === 'experts' || id === 'instructions' || id === 'suites') {
    if (!settings) return desc(unbound)
    const kind = hidden('kind', id),
      rows = settings.resources.filter(r => r.kind === id && matches(r.name, r.actor)),
      edit = settings.resources.find(r => r.kind === id && r.id === form.get('edit') && !r.active)
    const noun =
      id === 'playbooks'
        ? t('操作步骤', 'Steps')
        : id === 'instructions'
          ? t('指令内容', 'Instruction')
          : id === 'experts'
            ? t('专家说明', 'Expert guidance')
            : t('使用说明', 'User guide')
    const fields = (row: typeof edit) =>
      kind +
      (row ? hidden('id', row.id) : '') +
      input('name', t('名称', 'Name'), row?.name ?? '', 80, true) +
      '<label>' +
      noun +
      '<textarea name="body" required maxlength="2500" rows="4">' +
      e(row?.body ?? '') +
      '</textarea></label>' +
      '<label>' +
      t('可见范围', 'Audience') +
      '<select name="department">' +
      option('', t('全公司', 'Entire company'), row?.department ?? '') +
      group
        .hierarchy(org)
        .departments.map(d => option(d.id, d.name, row?.department ?? ''))
        .join('') +
      '</select></label>' +
      input(
        'link',
        t('应用或资料地址（HTTPS，可选）', 'Application or resource URL (HTTPS, optional)'),
        row?.link ?? '',
        1024,
      )
    return (
      box(
        title,
        search() +
          table(
            [
              t('名称', 'Name'),
              t('版本', 'Version'),
              t('状态', 'Status'),
              t('最近更新', 'Updated'),
              t('操作', 'Actions'),
            ],
            rows.map(r => [
              e(r.name),
              String(r.revision),
              tag(r.active ? t('已发布', 'Published') : t('草稿', 'Draft'), r.active),
              e(r.updated.slice(0, 10)),
              '<div class="actions">' +
                (r.active ? '' : link(id, t('编辑', 'Edit'), hidden('edit', r.id))) +
                change(
                  r.active ? 'withdraw' : 'publish',
                  kind + hidden('id', r.id),
                  r.active ? t('撤回', 'Withdraw') : t('发布', 'Publish'),
                ) +
                '</div>',
            ]),
          ),
      ) +
      '<details class="panel tenant-editor"' +
      (edit ? ' open' : '') +
      '><summary>' +
      (edit ? t('编辑资源', 'Edit resource') : t('新增资源', 'New resource')) +
      '</summary>' +
      desc(
        t(
          '发布后，同公司成员可在个人账号页查看内容。',
          'Published content appears on the account page for members of this company.',
        ),
      ) +
      change('save', fields(edit), t('保存草稿', 'Save draft'), 'primary') +
      '</details>'
    )
  }
  if (id === 'skills') {
    const skills = service.library?.skills?.(org)
    return box(
      title,
      search() +
        table(
          [t('已发布技能版本', 'Published skill version'), t('可用范围', 'Availability')],
          (skills ?? []).filter(s => matches(s)).map(s => [e(s), e(name)]),
        ) +
        link('agents', t('通过部门助手分发', 'Distribute through department agents')),
    )
  }
  const switchForm = (key: 'assistants' | 'sharing', label: string) =>
    profile
      ? change(
        key,
        '<label>' +
            label +
            '<select name="enabled">' +
            option('on', t('开启', 'Enabled'), profile[key] ? 'on' : 'off') +
            option('off', t('关闭', 'Disabled'), profile[key] ? 'on' : 'off') +
            '</select></label>',
        save,
        'primary',
      )
      : desc(unbound)
  if (id === 'connectors' || id === 'channels') {
    const bindings = (group.mapping?.connectorBindings ?? []).filter(
      b => b.org === org && matches(b.connector, b.user, b.action),
    )
    if (id === 'channels')
      return box(
        t('助理渠道', 'Assistant channels'),
        switchForm('assistants', t('通过办公助手分发部门智能体', 'Distribute department agents in the office portal')) +
          desc(
            t(
              '关闭后，本公司员工无法打开部门智能体及其资料。企业微信、飞书和钉钉渠道需要独立接入。',
              'Disabling distribution blocks access to department agents and their sources. Enterprise messaging platforms require separate integrations.',
            ),
          ),
      )
    return box(
      title,
      search() +
        table(
          [t('连接器', 'Connector'), t('绑定成员', 'Member'), t('授权动作', 'Action'), t('任职代次', 'Enrollment')],
          bindings.map(b => [e(b.connector), e(b.user), e(b.action), String(b.generation)]),
        ) +
        legacy('controls', t('管理公司连接器准入', 'Manage connector admission')),
    )
  }
  if ((id === 'sources' || id === 'auth' || id === 'workbenches' || id === 'applications') && service.integrations)
    return integrationPage(id, en ? 'en' : 'zh', directory, group, service.integrations, token, org)
  if (id === 'applications')
    return service.governance
      ? governancePanels({
        language: en ? 'en' : 'zh',
        directory,
        group,
        token,
        org,
        act,
        personal: false,
        applicationOnly: true,
        receipt: ctx.receipt,
      })
      : desc(unbound)
  if (id === 'company' || id === 'branding' || id === 'landing' || id === 'meter') {
    if (!profile) return desc(unbound)
    if (id === 'company')
      return box(
        t('基本信息', 'Company profile'),
        '<div class="tenant-key"><small>' +
          t('组织标识', 'Company ID') +
          '</small><b>' +
          e(org) +
          '</b></div>' +
          change(
            'profile',
            input('name', t('企业名称', 'Company name'), profile.name || name, 80, true) +
              input('industry', t('所属行业', 'Industry'), profile.industry) +
              input('contact', t('企业联系人', 'Company contact'), profile.contact, 120),
            save,
            'primary',
          ),
      )
    if (id === 'branding')
      return box(
        t('办公门户欢迎语', 'Employee portal greeting'),
        change('welcome', input('welcome', t('欢迎语', 'Greeting'), profile.welcome, 160), save, 'primary'),
      )
    if (id === 'landing') {
      const pages = {
        assistants: t('企业智能体', 'Enterprise agents'),
        knowledge: t('知识资料', 'Knowledge library'),
        account: t('个人账号', 'Account'),
      }
      const chooser = (name: string, values: [string, string][], current = '') =>
        '<select name="' + name + '">' + values.map(([k, v]) => option(k, v, current)).join('') + '</select>'
      const rules = profile.rules.toSorted((a, b) => a.priority - b.priority)
      const add = (scope: 'department' | 'member', choices: [string, string][]) =>
        choices.length
          ? change(
            'add-landing-rule',
            hidden('scope', scope) +
                '<label>' +
                t('配置对象', 'Applies to') +
                chooser('target', choices) +
                '</label><label>' +
                t('优先级', 'Priority') +
                '<input name="priority" type="number" min="1" required></label><label>' +
                t('落地页', 'Landing page') +
                chooser('landing', Object.entries(pages)) +
                '</label>',
            scope === 'member' ? t('添加成员规则', 'Add member rule') : t('添加部门规则', 'Add department rule'),
          )
          : ''
      return (
        box(
          t('成员默认落地页', 'Employee landing page'),
          change(
            'landing',
            '<label>' +
              t('登录后打开', 'Open after sign-in') +
              '<select name="landing">' +
              ([
                ['assistants', t('企业智能体', 'Enterprise agents')],
                ['knowledge', t('知识资料', 'Knowledge library')],
                ['account', t('个人账号', 'Account')],
              ] as const)
                .map(([v, s]) => option(v, s, profile.landing))
                .join('') +
              '</select></label>',
            save,
            'primary',
          ),
        ) +
        box(
          t('落地页规则', 'Landing rules'),
          desc(
            t('同时命中时，优先级数字最小的规则生效。', 'The matching rule with the lowest priority number applies.'),
          ) +
            table(
              [t('优先级', 'Priority'), t('配置对象', 'Applies to'), t('落地页', 'Landing page'), t('操作', 'Action')],
              rules.map(r => [
                String(r.priority),
                e(r.scope === 'department' ? department(r.target) : r.target),
                pages[r.landing],
                change('remove-landing-rule', hidden('id', r.id), t('移除', 'Remove')),
              ]),
            ) +
            '<details class="tenant-editor"><summary>' +
            t('新增规则', 'Add rule') +
            '</summary>' +
            add(
              'department',
              group.hierarchy(org).departments.map(d => [d.id, d.name]),
            ) +
            add(
              'member',
              office
                .members(token, org)
                .filter(r => r.status === 'active')
                .map(r => [r.user, r.name + ' · ' + r.user]),
            ) +
            '</details>',
        )
      )
    }
    return box(
      t('用量统计周期', 'Reporting cycle'),
      change(
        'billing',
        '<label>' +
          t('每月起始日（UTC）', 'First day of each month (UTC)') +
          '<input type="number" name="billingDay" min="1" max="28" required value="' +
          String(profile.billingDay) +
          '"></label>',
        save,
        'primary',
      ) + link('org-usage', t('查看组织用量', 'View organization usage')),
    )
  }
  if (id === 'sources' || id === 'auth') {
    const people = office.members(token, org)
    return id === 'sources'
      ? box(
        title,
        table(
          [t('数据源', 'Source'), t('成员数', 'Members')],
          [
            [
              t('部署目录', 'Provisioning directory'),
              String(people.filter(p => p.source === 'provisioned').length),
            ],
            [t('管理台导入', 'Console provisioning'), String(people.filter(p => p.source === 'console').length)],
          ],
        ) + link('directory', t('管理成员', 'Manage members')),
      )
      : box(
        title,
        table(
          [t('登录方式', 'Sign-in method'), t('归属', 'Owner')],
          [
            [
              directory.localPasswords
                ? t('本地账号密码', 'Private username and password')
                : t('企业身份提供方', 'Enterprise identity provider'),
              e(name),
            ],
          ],
        ),
      )
  }
  if (id === 'visibility') return visibilityPage(en ? 'en' : 'zh', directory, group, token, org)
  if (id === 'sharing')
    return box(
      title,
      switchForm('sharing', t('允许发出和接受新邀请', 'Allow new invitations and acceptance')) +
        desc(
          t(
            '关闭后保留已有访问权限，所有者仍可撤销访问。',
            'Existing grants remain active and owners can still revoke them.',
          ),
        ) +
        legacy('knowledge', t('查看我可访问的资料', 'View my authorized documents')) +
        legacy('account', t('管理我的审阅许可', 'Manage my review grants')),
    )
  if (id === 'downloads') {
    const d = service.delivery
    if (self.org !== org)
      return box(
        title,
        desc(
          t(
            '请使用所属公司的账号查看可下载的客户端。',
            'Sign in with an account in this company to see its eligible clients.',
          ),
        ),
      )
    const offers = [...new Set(d?.artifacts.map(r => r.platform))].flatMap((platform) => {
      const offer = d?.offer(token, platform)
      return offer
        ? [
          [
            e(platform),
            e(offer.version),
            e(offer.channel),
            act('desktop-download', hidden('id', offer.id) + hidden('platform', platform), t('下载', 'Download')),
          ],
        ]
        : []
    })
    return box(
      t('可下载的客户端', 'Available clients'),
      table([t('平台', 'Platform'), t('版本', 'Version'), t('渠道', 'Channel'), t('操作', 'Action')], offers),
    )
  }
  if (id === 'endpoint') {
    const receipts = service.delivery?.managed(token, org).receipts ?? []
    return box(
      t('终端上报', 'Device reports'),
      table(
        [t('成员', 'Member'), t('设备', 'Device'), t('回执', 'Receipt'), t('更新时间', 'Updated')],
        receipts.map(r => [e(r.user), e(r.device), e(r.kind), e(r.at)]),
      ) +
        desc(
          t(
            '安装与策略回执由客户端上报。风险检测和隔离需要接入终端安全服务。',
            'Clients report installation and policy receipts. Risk detection and isolation require an endpoint security provider.',
          ),
        ),
    )
  }
  if (id === 'client-features') {
    const delivery = service.delivery?.managed(token, org)
    return box(
      t('已下发的终端策略', 'Published endpoint policies'),
      table(
        [t('平台', 'Platform'), t('版本', 'Version'), t('部门', 'Department'), t('状态', 'Status')],
        (delivery?.history ?? [])
          .toReversed()
          .map(r => [
            e(r.artifact.platform),
            e(r.artifact.version),
            r.department ? e(department(r.department)) : e(name),
            tag(r.paused ? t('已暂停', 'Paused') : t('已发布', 'Published'), !r.paused),
          ]),
      ) +
        link('packages', t('管理发布策略', 'Manage release policies')) +
        desc(t('版本与缩放策略随客户端发布。电脑操控和浏览器操控的集中策略尚未接入。', 'Releases carry version and zoom policies. Central computer and browser control policies are unavailable.')),
    )
  }
  if (id === 'proxies' || id === 'network')
    return box(
      title,
      id === 'proxies'
        ? desc(t('此部署尚未接入代理注册与心跳服务。', 'Proxy enrollment and heartbeat services are unavailable in this deployment.'))
        : table(
          [t('服务', 'Service'), t('网络范围', 'Network scope')],
          [
            [
              t('集团账号入口', 'Group sign-in'),
              t(
                '本机回环监听，外部访问由部署反向代理提供',
                'Loopback listener; deployment reverse proxy for remote access',
              ),
            ],
            [
              t('模型出口', 'Model egress'),
              t('采用模型管理中的服务端地址', 'Server endpoint configured for each model'),
            ],
          ],
        ),
    )
  return undefined
}
