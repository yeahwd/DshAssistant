/** Private console controls for machine credentials, owner consent and company cutover. */
import type { GroupOffice } from './group.ts'
import type { Directory } from './access.ts'
import type { WorkplaceConsolePages } from './console-pages.ts'
import { departureLabels } from './departure-page.ts'
import { escape as e } from './page.ts'

const zh = {
  access: '开放平台 · 服务账号',
  scope: '服务账号只能读取本公司的诊断计数。新密钥仅在签发或轮换时显示一次。',
  name: '账号名称',
  expires: '到期时间（UTC，例如 2027-01-01T00:00:00Z）',
  issue: '签发只读密钥',
  rotate: '轮换密钥',
  disable: '撤销账号',
  diagnostics: '能力诊断',
  records: '记录数',
  migration: '试点迁移与恢复',
  baseline: '导出本公司授权基线',
  unconfigured: '等待运维人员配置源端基线。',
  controllerOnly: '由指定的总部迁移负责人执行公司切换。',
  closed: '候选环境已关闭员工入口',
  pilot: '部门试点',
  company: '公司已切换',
  diff: '与源端基线的差异',
  added: '新增',
  removed: '缺失',
  changed: '变化',
  history: '成员撤权日志',
  same: '一致',
  different: '不同',
  start: '开放所选部门',
  promote: '切换整家公司',
  pause: '暂停本公司入口',
  replay: '重放源端撤权',
  department: '试点部门',
  receipt: '本次操作结果',
  personal: '文档正文审阅',
  help: '选择自己的文档，授权本公司已具备文档读取权限的审计员或管理员审阅当前版本。',
  document: '文档',
  reader: '审阅账号',
  consent: '授权当前版本',
  read: '读取已授权正文',
  withdraw: '撤销审阅许可',
  noAccounts: '尚未签发服务账号。',
  active: '有效',
  inactive: '已失效',
  until: '有效期至',
  permission: '审阅许可',
  checkpoint: '执行前会重新核对权限。公司切换须先完成部门试点。',
  directory: '员工目录',
  models: '模型调用',
  desktop: '桌面发布',
  library: '协作文档',
  jobs: '后台作业',
  notRun: '尚未配置',
}
const en: typeof zh = {
  access: 'Open platform · service accounts',
  scope: 'Service accounts can read company diagnostic counts. Each new secret is shown once when issued or rotated.',
  name: 'Account name',
  expires: 'Expiry in UTC, e.g. 2027-01-01T00:00:00Z',
  issue: 'Issue read-only key',
  rotate: 'Rotate key',
  disable: 'Revoke account',
  diagnostics: 'Capability diagnostics',
  records: 'Records',
  migration: 'Migration and recovery',
  baseline: 'Download company access baseline',
  unconfigured: 'Waiting for the operator to configure a source baseline.',
  controllerOnly: 'The designated headquarters migration controller manages company activation.',
  closed: 'Employee admission closed',
  pilot: 'Department pilot',
  company: 'Company activated',
  diff: 'Differences from source',
  added: 'Added',
  removed: 'Missing',
  changed: 'Changed',
  history: 'Membership journal',
  same: 'Matching',
  different: 'Different',
  start: 'Open selected department',
  promote: 'Activate company',
  pause: 'Pause company admission',
  replay: 'Replay source revocations',
  department: 'Pilot department',
  receipt: 'Operation result',
  personal: 'Document body review',
  help: 'Authorize a company auditor or administrator with existing read access to review a specific version of your document.',
  document: 'Document',
  reader: 'Reviewer account',
  consent: 'Authorize this revision',
  read: 'Read authorized text',
  withdraw: 'Revoke consent',
  noAccounts: 'No service accounts have been issued.',
  active: 'Active',
  inactive: 'Inactive',
  until: 'Expires',
  permission: 'Review permit',
  checkpoint: 'Access is checked again before activation. Run a department pilot before activating the company.',
  directory: 'Employee directory',
  models: 'Model calls',
  desktop: 'Desktop releases',
  library: 'Shared documents',
  jobs: 'Background jobs',
  notRun: 'Unconfigured',
}
type Action = (path: string, controls: string, caption: string, style?: string) => string
const hidden = (key: string, value: string) => '<input type="hidden" name="' + key + '" value="' + e(value) + '">'
const field = (key: string, title: string) =>
  '<label>' + title + '<input required name="' + key + '" maxlength="120"></label>'
const section = (name: string, body: string) => '<section class="panel"><h2>' + name + '</h2>' + body + '</section>'

/** Render only actions authorized for this company or personal document owner.
 * @param options Current server-authorized context and form renderer.
 * @returns Localized, escaped operations or account panels.
 */
export function governancePanels(options: {
  language: string
  directory: Directory
  group: GroupOffice
  token: string
  org: string
  act: Action
  applicationOnly?: boolean
  personal: boolean
  pages?: WorkplaceConsolePages | undefined
  receipt?: string | undefined
}): string {
  const { language, directory, group, token, org, act, personal, pages, receipt } = options
  const c = language === 'en' ? en : zh,
    resources = group.resources(),
    gov = resources.governance
  if (!gov) return ''
  const member = directory.self(token)
  const call = (op: string, fields: string, caption: string, path = 'governance-command') =>
    act(path, hidden('operation', op) + fields, caption)
  const result = receipt ? section(c.receipt, '<pre class="gov-result" role="status">' + e(receipt) + '</pre>') : ''
  if (personal) {
    if (org !== member.org) return ''
    const handover=departureLabels(language),service=resources.departures
    const docs = resources.library?.list(member).filter(row=>row.role==='owner') ?? []
    const privateDocs=docs.filter(row=>row.owner===member.user && !directory.custody(org,'document',row.owner,row.id))
    const owned=service?.assets(org,member.user) ?? []
    const custody=service && (owned.length || privateDocs.length)?section(handover.mine,
      (privateDocs.length?'<p>'+handover.registerHelp+'</p>'+act('company-document','<label>'+handover.document+'<select name="document">'+privateDocs.map(row=>'<option value="'+e(row.id)+'">'+e(row.name)+'</option>').join('')+'</select></label>',handover.register):'')+
      '<ul class="rows">'+owned.map(a=>'<li>'+handover[a.kind]+' · '+e(a.name)+(a.kind==='assistant'?act('company-withdraw',hidden('id',a.id),handover.withdraw):'')+'</li>').join('')+'</ul>'):''
    const picker =
      '<label>' +
      c.document +
      '<select name="document">' +
      docs.map(d => '<option value="' + e(d.id) + '">' + e(d.name) + '</option>').join('') +
      '</select></label>'
    const permits = gov
      .personal(token)
      .map(
        p =>
          '<li><span>' +
          e(p.owner) +
          ' → ' +
          e(p.reader) +
          ' · ' +
          e(p.document) +
          ' · v' +
          p.revision +
          '<br><small>' +
          e(p.expires) +
          '</small></span>' +
          call(
            p.owner === member.user ? 'withdraw' : 'read',
            hidden('id', p.id),
            p.owner === member.user ? c.withdraw : c.read,
          ) +
          '</li>',
      )
      .join('')
    return (
      result +custody+
      section(
        c.personal,
        '<p>' +
          c.help +
          '</p>' +
          (docs.length
            ? call('consent', picker + field('reader', c.reader) + field('expires', c.expires), c.consent)
            : '') +
          '<ul class="rows">' +
          permits +
          '</ul>',
      )
    )
  }
  const names: Record<string, string> = {
    identity: c.directory,
    models: c.models,
    desktop: c.desktop,
    library: c.library,
    jobs: c.jobs,
  }
  const diagnostics = section(
    c.diagnostics,
    '<ul class="rows">' +
      (pages?.diagnostics(org) ?? [])
        .map(
          d =>
            '<li>' + e(names[d.provider] ?? d.provider) + '<span>' + c.records + ' · ' + d.records + '</span></li>',
        )
        .join('') +
      '</ul>',
  )
  if (!directory.managesCompany(token, org)) return diagnostics
  const accounts = gov
    .audit(token, org)
    .services.map(
      row =>
        '<li><div><b>' +
        e(row.name) +
        '</b> · ' +
        (row.active ? c.active : c.inactive) +
        '<br><small>' +
        c.until +
        ' ' +
        e(row.expires) +
        '</small></div><div class="actions">' +
        (row.active
          ? call('rotate', hidden('id', row.id), c.rotate) + call('disable', hidden('id', row.id), c.disable)
          : '') +
        '</div></li>',
    )
    .join('')
  const service = section(
    c.access,
    '<p>' +
      c.scope +
      '</p>' +
      call('issue', field('name', c.name) + field('expires', c.expires), c.issue) +
      (accounts ? '<ul class="rows">' + accounts + '</ul>' : '<p>' + c.noAccounts + '</p>'),
  )
  if(options.applicationOnly)return result+service
  const migration = resources.migration
  if (!migration) return result + diagnostics + service
  let review = act('migration-baseline', '', c.baseline)
  if (migration.controller !== member.user)
    review += '<p>' + (migration.controller ? c.controllerOnly : c.unconfigured) + '</p>'
  else {
    const diff = migration.compare(token, org)
    const status = diff.configured
      ? diff.stage === 'company'
        ? c.company
        : diff.stage === 'pilot'
          ? c.pilot
          : c.closed
      : c.notRun
    review += '<p><b>' + status + '</b></p>'
    if (diff.configured) {
      review +=
        '<h3>' +
        c.diff +
        '</h3><dl>' +
        [
          [c.added, diff.added],
          [c.removed, diff.removed],
          [c.changed, diff.changed],
        ]
          .map(
            ([label, values]) => '<dt>' + label + '</dt><dd>' + (Array.isArray(values) ? values.length : 0) + '</dd>',
          )
          .join('') +
        '<dt>' +
        c.history +
        '</dt><dd>' +
        (diff.historyMatches ? c.same : c.different) +
        '</dd></dl>'
      const keys = [...diff.added, ...diff.removed, ...diff.changed]
      if (keys.length) review += '<ul>' + keys.map(k => '<li>' + e(k) + '</li>').join('') + '</ul>'
      const run = (op: string, controls: string, caption: string) => call(op, controls, caption, 'migration-change')
      const deps = group.hierarchy(org).departments
      const ok = !keys.length && diff.historyMatches
      review += '<p>' + c.checkpoint + '</p>'
      if (ok && deps.length)
        review += run(
          'pilot',
          '<label>' +
            c.department +
            '<select name="department">' +
            deps.map(d => '<option value="' + e(d.id) + '">' + e(d.name) + '</option>').join('') +
            '</select></label>',
          c.start,
        )
      if (ok && diff.stage === 'pilot') review += run('company', '', c.promote)
      if (diff.stage !== 'closed') review += run('pause', '', c.pause)
      if ((!diff.historyMatches || diff.changed.includes('services-and-permits')) && diff.stage === 'closed')
        review += run('replay', '', c.replay)
    }
  }
  return result + diagnostics + service + section(c.migration, review)
}
