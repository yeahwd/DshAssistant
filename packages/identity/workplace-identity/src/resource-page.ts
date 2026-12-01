/** Resource-specific authoring pages with retained versions and explainable distribution. */
import { escape as e } from './page.ts'
import { emptyResourceContent, type CompanyResource, type ResourceAudience } from './resource-state.ts'
import type { WorkplaceResources } from './resources.ts'

const en = {
  list: 'Resource list', preview: 'Client preview', categories: 'Categories', policies: 'Distribution policies',
  create: 'Create resource', edit: 'Edit', save: 'Save draft', name: 'Name', description: 'Description', instructions: 'Instructions',
  model: 'Company model ID', welcome: 'Greeting', prompts: 'Suggested questions (one per line)', steps: 'Workflow steps (one per line)',
  dependencies: 'Published dependencies', category: 'Category', all: 'All company members', users: 'Members', departments: 'Departments (including descendants)',
  scope: 'Visibility', order: 'Display order', featured: 'Featured', versions: 'Versions', publish: 'Publish', rollback: 'Select this version',
  withdraw: 'Disable', delete: 'Delete', status: 'Status', draft: 'Draft', published: 'Published', disabled: 'Disabled', empty: 'No records',
  package: 'Upload ZIP package', packageHelp: 'Skill packages require a root SKILL.md; suites require plugin.json. Only UTF-8 text files are accepted. Files are inspected without execution.',
  scan: 'Static inspection', clean: 'No indicators found', review: 'Record review', reason: 'Review reason', findings: 'Review indicators',
  policyName: 'Policy name', policyMode: 'Policy type', limit: 'Limit available resources', deny: 'Block selected resources', default: 'Install by default', mandatory: 'Mandatory, cannot uninstall', 'mandatory-removable': 'Mandatory, allow uninstall',
  rule: 'Visibility is the upper limit. Matching limit policies intersect; block policies take precedence. Mandatory installation never bypasses access restrictions.',
  currentFile: 'Allow current-file context', knowledge: 'Allow knowledge context', single: 'Single expert', team: 'Expert team', expertType: 'Expert type',
  binding: 'Managed connector binding', action: 'Authorized read operation', connectorHelp: 'References an existing managed connector. Credentials remain with its server-side provider.',
  select: 'None', back: 'Back to list', inspect: 'Inspect access', member: 'Member', decision: 'Access decision',
  legacy: 'Previous text publications', import: 'Import as draft', retained: 'Original publications remain available; importing creates an unpublished draft without changing the original.',
  installation: 'Installation policy', unknown: 'No execution measurements', runtime: 'Execution', runtimeGap: 'This editor saves configuration and versions. Agent trial runs and runtime provisioning are not connected here yet.',
  note: 'Saving creates a new draft. The published version remains selected until you publish another version.',
  content: 'Configuration', risk: 'Inspection reports indicators only; it does not certify safety or grant execution permission.',
  available: 'Available', inactive: 'Inactive member', unpublished: 'Unpublished or disabled', 'outside-audience': 'Outside visibility', 'category-denied': 'Category restricted', 'policy-denied': 'Blocked by policy', 'policy-limited': 'Excluded by a limit policy',
  optional: 'Optional installation', remove: 'Remove', selected: 'Selected publication', read: 'View publication', install: 'Install', uninstall: 'Uninstall', companyResources: 'Company resource library',
}
const zh: Record<keyof typeof en, string> = {
  list: '资源列表', preview: '客户端预览', categories: '分类管理', policies: '下发策略', create: '新建资源', edit: '编辑', save: '保存草稿', name: '名称', description: '描述', instructions: '提示词', model: '企业模型 ID', welcome: '欢迎语', prompts: '快捷提示词（每行一条）', steps: '工作步骤（每行一步）', dependencies: '已发布的依赖资源', category: '所属分类', all: '全公司成员', users: '指定成员', departments: '指定部门（含下级）', scope: '可见范围', order: '展示顺序', featured: '精选', versions: '版本管理', publish: '发布', rollback: '切换到此版本', withdraw: '停用', delete: '删除', status: '状态', draft: '草稿', published: '已发布', disabled: '已停用', empty: '暂无记录', package: '上传 ZIP 包', packageHelp: '技能包根目录需有 SKILL.md；套件包需有 plugin.json。当前接收 UTF-8 文本文件，解析和检查过程不执行文件。', scan: '静态检查', clean: '未发现提示项', review: '记录审查', reason: '审查说明', findings: '待审查提示', policyName: '策略名称', policyMode: '策略类型', limit: '限定策略', deny: '屏蔽策略', default: '默认安装', mandatory: '强制安装且不可卸载', 'mandatory-removable': '强制安装且允许卸载', rule: '可见范围决定授权上限；多条限定策略取交集，屏蔽策略优先。强制安装不会扩大使用权限。', currentFile: '允许引用当前文件', knowledge: '允许知识库上下文', single: '单专家', team: '专家团队', expertType: '专家类型', binding: '已接入的连接器标识', action: '已授权的只读操作', connectorHelp: '引用已接入的托管连接器，凭据由服务端连接器提供方保管。', select: '未选择', back: '返回列表', inspect: '权限查询', member: '成员', decision: '权限结果', legacy: '原有文本资源', import: '导入为草稿', retained: '原有发布继续保留；导入会创建未发布的草稿，不改变原记录。', installation: '安装策略', unknown: '暂无执行计量', runtime: '运行能力', runtimeGap: '此编辑器已接入配置和版本保存，智能体试运行与运行环境开通尚未接入。', note: '保存会产生新草稿。发布版本保持不变，直到另行发布其他版本。', content: '配置内容', risk: '检查仅报告内容提示，不代表安全认证，也不授予执行权限。', available: '可使用', inactive: '成员未生效', unpublished: '未发布或已停用', 'outside-audience': '不在可见范围', 'category-denied': '分类范围限制', 'policy-denied': '命中屏蔽策略', 'policy-limited': '不在限定策略内', optional: '按需安装', remove: '移除', selected: '当前发布版本', read: '查看发布内容', install: '安装', uninstall: '卸载', companyResources: '企业资源库',
}
/** Resource editor styles inherit the tenant shell and preserve narrow-screen action access. */
export const resourceStyle = `
.tenant-layout main:has(.resource-root){grid-template-columns:minmax(0,1fr)}.resource-root{min-width:0}.resource-root .panel{padding:24px}.resource-tabs{display:flex;gap:24px;border-bottom:1px solid var(--line,#e5e7eb);margin-bottom:24px;overflow:auto}.resource-tabs form{flex:none}.resource-tabs button{border:0;border-radius:0;padding:12px 0;background:transparent}.resource-tabs .active{color:var(--accent,#179878);border-bottom:2px solid currentColor}.resource-tools{display:flex;gap:12px;align-items:center;justify-content:space-between;margin:16px 0}.resource-root .resource-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}.resource-card{border:1px solid var(--line,#e5e7eb);border-radius:8px;padding:20px;min-width:0}.resource-card h3{font-size:15px;font-weight:500;overflow-wrap:anywhere}.resource-card p{color:var(--muted,#77808b);white-space:pre-wrap}.resource-editor{display:grid;grid-template-columns:minmax(0,2fr) minmax(220px,1fr);gap:24px}.resource-field{display:grid!important;grid-template-columns:160px minmax(0,1fr);align-items:start;gap:16px;margin:18px 0}.resource-field>span{padding-top:7px;color:var(--muted,#77808b)}.resource-field input,.resource-field textarea,.resource-field select{width:100%;box-sizing:border-box}.resource-field textarea{min-height:120px}.resource-root fieldset{border:1px solid var(--line,#e5e7eb);padding:16px;margin:20px 0}.resource-root legend{padding:0 6px}.resource-check{display:flex!important;align-items:center;gap:8px}.resource-check input{width:16px!important;min-height:16px}.resource-options{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;max-height:180px;overflow:auto;margin:12px 0}.resource-actions{display:flex;gap:12px;flex-wrap:wrap;margin:20px 0}.resource-note{padding:16px;background:var(--surface-alt,#f5f7fa);border-radius:6px;white-space:pre-wrap}.resource-root pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:350px;overflow:auto}.resource-root td{vertical-align:middle}.resource-root .tablewrap{overflow:auto}.resource-root details>summary{cursor:pointer}.resource-root .resource-version{padding:18px 0;border-top:1px solid var(--line,#e5e7eb)}.resource-root .resource-version h3{font-weight:500}.resource-footer{padding:16px 0;border-top:1px solid var(--line,#e5e7eb)}
@media(max-width:1050px){.resource-root .resource-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.resource-editor{grid-template-columns:minmax(0,1fr)}}@media(max-width:650px){.resource-root .panel{padding:16px}.resource-field{grid-template-columns:minmax(0,1fr);gap:6px}.resource-root .resource-grid{grid-template-columns:minmax(0,1fr)}.resource-options{grid-template-columns:minmax(0,1fr)}.resource-tools{flex-wrap:wrap}.resource-tabs{gap:18px}.resource-actions>*{flex:1}}@media(pointer:coarse){.resource-root input,.resource-root textarea,.resource-root select{font-size:16px}}@media(prefers-color-scheme:dark){.resource-root .resource-note{background:#262d35;color:#e4e8ed}.resource-root{--line:#3b424b;--muted:#b4bbc5}}
`
const hidden = (name: string, value: string) => `<input type="hidden" name="${e(name)}" value="${e(value)}">`
/** Render a resource family using live company-scoped authoring state.
 * @param service Resource owner.
 * @param token Current management login.
 * @param org Company being managed.
 * @param kind Resource family.
 * @param language Display locale.
 * @param query Selected tab, draft and inspection subject.
 * @param act Existing CSRF-protected form renderer.
 * @returns Complete resource page content.
 */
export function resourcePage(service: WorkplaceResources, token: string, org: string, kind: CompanyResource['kind'], language: string, query: URLSearchParams, act: (path: string, body: string, caption: string, style?: string, attrs?: string) => string): string {
  const c = language === 'en' ? en : zh, s = service.snapshot(token, org), rows = s.resources.filter(r => r.kind === kind && !r.deleted), tab = query.get('resourceTab') ?? 'list'
  const canWrite = service.directory.permitsModule(token, org, 'resources.write')
  const nav = (label: string, fields = '') => act('console', fields, label)
  const change = (op: string, fields: string, label: string, attrs = '') => canWrite ? act('resource-change', hidden('revision', String(s.revision)) + hidden('kind', kind) + hidden('operation', op) + fields, label, 'primary', attrs) : ''
  const field = (key: string, label: string, value = '', area = false, required = false) => `<label class="resource-field"><span>${e(label)}</span>${area ? `<textarea name="${key}" ${required ? 'required' : ''}>${e(value)}</textarea>` : `<input name="${key}" value="${e(value)}" ${required ? 'required' : ''}>`}</label>`
  const check = (key: string, label: string, checked: boolean, value = 'on') => `<label class="resource-check"><input type="checkbox" name="${e(key)}" value="${e(value)}" ${checked ? 'checked' : ''}>${e(label)}</label>`
  const option = (value: string, label: string, selected = false) => `<option value="${e(value)}" ${selected ? 'selected' : ''}>${e(label)}</option>`
  const multiple = (name: string, label: string, options: { id: string; name: string }[], selected: string[]) => `<fieldset data-resource-select="${name}"><legend>${e(label)}</legend>${hidden(name, selected.join(','))}<div class="resource-options">${options.map(o => `<label class="resource-check"><input type="checkbox" data-resource-value="${e(o.id)}" ${selected.includes(o.id) ? 'checked' : ''}>${e(o.name)}</label>`).join('')}</div></fieldset>`
  const audience = (value: ResourceAudience = { all: false, departments: [], users: [] }) => `<fieldset><legend>${e(c.scope)}</legend>${check('all', c.all, value.all)}${multiple('departments', c.departments, service.group.hierarchy(org).departments, value.departments)}${multiple('users', c.users, service.directory.subjects().filter(m => m.org === org && m.status === 'active').map(m => ({ id: m.user, name: m.user })), value.users.map(u => u.user))}</fieldset>`
  const table = (headers: string[], values: string[][]) => `<div class="tablewrap"><table><thead><tr>${headers.map(h => `<th>${e(h)}</th>`).join('')}</tr></thead><tbody>${values.length ? values.map(r => `<tr>${r.map(v => `<td>${v}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${headers.length}">${e(c.empty)}</td></tr>`}</tbody></table></div>`
  const label = (key: string) => Object.hasOwn(c, key) ? c[key as keyof typeof c] : key
  let body = '', selected = rows.find(r => r.id === query.get('resourceEdit'))
  if (query.has('resourceEdit')) {
    const content = selected?.versions.at(-1)?.content ?? emptyResourceContent()
    let fields = field('name', c.name, content.name, false, true) + field('description', c.description, content.description, true) + `<label class="resource-field"><span>${e(c.category)}</span><select name="category">${option('', c.select)}${s.categories.filter(a => a.kind === kind).map(a => option(a.id, a.name, a.id === selected?.category)).join('')}</select></label>`
    if (kind === 'skills' || kind === 'suites') fields += `<label class="resource-field"><span>${e(c.package)}</span><input type="file" accept=".zip" data-resource-package></label>${hidden('package', '')}<p class="muted">${e(c.packageHelp)}</p>`
    if (kind === 'connectors') fields += field('binding', c.binding, content.connector.binding) + field('action', c.action, content.connector.action) + `<p>${e(c.connectorHelp)}</p>`
    else fields += field('instructions', c.instructions, content.instructions, true, !['skills','suites'].includes(kind))
    if (['agents','experts','playbooks'].includes(kind)) fields += field('model', c.model, content.model) + field('welcome', c.welcome, content.welcome) + field('prompts', c.prompts, content.prompts.join('\n'), true)
    if (kind === 'playbooks') fields += field('steps', c.steps, content.steps.map(x => x.instruction).join('\n'), true)
    if (kind === 'experts') fields += `<label class="resource-field"><span>${e(c.expertType)}</span><select name="expertType">${option('single',c.single,content.expertType==='single')}${option('team',c.team,content.expertType==='team')}</select></label>`
    if (kind === 'instructions') fields += check('currentFile', c.currentFile, content.context.currentFile) + check('knowledge', c.knowledge, content.context.knowledge)
    fields += multiple('dependencies', c.dependencies, s.resources.filter(r => r.id !== selected?.id && r.enabled && !r.deleted && r.published !== null).map(r => ({ id: r.id, name: r.versions.at(-1)?.content.name ?? r.id })), content.dependencies.map(r => r.id))
    fields += audience(selected?.audience) + field('order', c.order, String(selected?.order ?? 0)) + check('featured', c.featured, selected?.featured ?? false)
    body = nav(c.back) + `<div class="resource-editor"><section class="panel"><h2>${e(selected ? c.edit : c.create)}</h2><p class="resource-note">${e(c.note)}</p>${change('save', hidden('id',selected?.id ?? '') + fields,c.save,'data-resource-form')}</section><aside class="panel"><h2>${e(c.preview)}</h2><h3>${e(content.name || c.create)}</h3><p>${e(content.description)}</p><p>${e(content.welcome)}</p>${content.prompts.map(p=>`<p class="resource-note">${e(p)}</p>`).join('')}${kind==='agents'?`<h3>${e(c.runtime)}</h3><p>${e(c.runtimeGap)}</p>`:''}</aside></div>`
  } else if (tab === 'categories') {
    body = table([c.name,c.scope,c.remove],s.categories.filter(r=>r.kind===kind).map(r=>[e(r.name),e(r.audience.all?c.all:String(r.audience.users.length+r.audience.departments.length)),change('remove-category',hidden('id',r.id),c.remove)])) + `<details><summary>${e(c.categories)}</summary>${change('category',field('name',c.name,'',false,true)+audience(),c.save)}</details>`
  } else if (tab === 'policies') {
    body = `<p class="resource-note">${e(c.rule)}</p>` + table([c.policyName,c.policyMode,c.name,c.remove],s.policies.filter(p=>p.kind===kind).map(p=>[e(p.name),e(label(p.mode)),e(p.resources.map(id=>rows.find(r=>r.id===id)?.versions.at(-1)?.content.name ?? id).join(', ')),change('remove-policy',hidden('id',p.id),c.remove)])) + `<details><summary>${e(c.policies)}</summary>${change('policy',field('name',c.policyName,'',false,true)+`<label class="resource-field"><span>${e(c.policyMode)}</span><select name="mode">${['limit','deny','default','mandatory','mandatory-removable'].map(m=>option(m,label(m))).join('')}</select></label>`+multiple('resources',c.list,rows.map(r=>({ id:r.id,name:r.versions.at(-1)?.content.name??r.id })),[])+audience(),c.save,'data-resource-form')}</details>`
    body += `<h3>${e(c.inspect)}</h3>`+nav(c.inspect,hidden('resourceTab','policies')+`<select name="resourceId">${rows.map(r=>option(r.id,r.versions.at(-1)?.content.name??r.id)).join('')}</select><select name="resourceUser">${service.directory.subjects().filter(m=>m.org===org).map(m=>option(m.user,m.user)).join('')}</select>`)
    if(query.get('resourceId')&&query.get('resourceUser')) { const d=service.explain(token,org,query.get('resourceId')??'',query.get('resourceUser')??''); body+=`<p class="resource-note">${e(c.decision)}: ${e(label(d.reason))} · ${e(label(d.installation))}<br>${e(d.policies.join(', '))}</p>` }
  } else if (query.has('resourceVersions')) {
    selected=rows.find(r=>r.id===query.get('resourceVersions'))
    body=nav(c.back)+`<h2>${e(selected?.versions.at(-1)?.content.name??c.versions)}</h2><p>${e(c.risk)}</p>`
    for(const v of selected?.versions.slice().reverse()??[]) body+=`<section class="resource-version"><h3>v${v.number} ${selected?.published===v.number?e(c.selected):''}</h3><small>${e(v.at)} · ${e(v.actor)}</small><details><summary>${e(c.content)}</summary><pre>${e(v.content.instructions)}</pre><pre>${e(v.content.files.map(f=>f.path).join('\n'))}</pre></details><p>${e(c.scan)}: ${v.findings.length?e(c.findings):e(c.clean)}</p>${table([c.name,'#',c.scan],v.findings.map(f=>[e(f.path),String(f.line),e(f.kind)]))}${v.review?`<p>${e(v.review.actor)} · ${e(v.review.reason)}</p>`:v.findings.length?change('review',hidden('id',selected?.id??'')+hidden('version',String(v.number))+field('reason',c.reason,'',false,true),c.review):''}${change('publish',hidden('id',selected?.id??'')+hidden('version',String(v.number)),selected?.published?c.rollback:c.publish)}</section>`
  } else if (tab === 'preview') {
    body=`<div class="resource-grid">${rows.filter(r=>r.enabled&&r.published!==null).map((r)=>{const v=r.versions.find(v=>v.number===r.published);return `<article class="resource-card"><h3>${e(v?.content.name??'')}</h3><p>${e(v?.content.description??'')}</p><span>v${r.published}</span>${nav(c.versions,hidden('resourceVersions',r.id))}</article>`}).join('')||e(c.empty)}</div>`
  } else {
    body=`<div class="resource-tools"><span>${rows.length} · ${e(c.list)}</span>${canWrite?nav(c.create,hidden('resourceEdit','')):''}</div>`+table([c.name,c.category,c.versions,c.status,c.scan,c.edit],rows.map((r)=>{const v=r.versions.at(-1);return [e(v?.content.name??''),e(s.categories.find(c=>c.id===r.category)?.name??c.select),r.published?`v${r.published}`:'—',e(!r.enabled?c.disabled:r.published?c.published:c.draft),e(v?.findings.length?c.findings:c.clean),`<div class="resource-actions">${nav(c.edit,hidden('resourceEdit',r.id))}${nav(c.versions,hidden('resourceVersions',r.id))}${r.enabled?change('withdraw',hidden('id',r.id),c.withdraw):''}</div>`]}))
    const legacy = service.group.resources().tenant?.manage(token, org).resources.filter(r =>
      r.kind === kind && !s.resources.some(n => n.legacy === r.id),
    ) ?? []
    if(legacy.length)body+=`<details><summary>${e(c.legacy)} (${legacy.length})</summary><p>${e(c.retained)}</p>${legacy.map(r=>change('import-legacy',hidden('legacy',r.id),c.import+' · '+r.name)).join('')}</details>`
  }
  return `<div class="resource-root"><section class="panel"><nav class="resource-tabs">${(['list','preview','categories','policies'] as const).map(key=>act('console',hidden('resourceTab',key),c[key],tab===key?'active':'')).join('')}</nav>${body}</section></div>`
}
/** Enhance resource forms without replacing the tenant navigation or authentication flow. */
export const resourceScript = `
document.addEventListener('change', async event => {
 const target=event.target;if(!(target instanceof HTMLInputElement))return;
 const group=target.closest('[data-resource-select]');if(group){group.querySelector('input[type=hidden]').value=Array.from(group.querySelectorAll('[data-resource-value]:checked')).map(n=>n.dataset.resourceValue).join(',');}
 if(target.matches('[data-resource-package]')){const file=target.files?.[0],form=target.closest('form'),hidden=form?.querySelector('[name=package]');if(!hidden)return;hidden.value='';if(!file)return;const reader=new FileReader();reader.addEventListener('load',()=>{hidden.value=String(reader.result).split(',')[1]||'';});reader.readAsDataURL(file);}
});
`
/** Render the employee resource catalog with server-authorized installation controls.
 * @param service Resource owner.
 * @param token Employee session.
 * @param language Display locale.
 * @param form Request selection.
 * @param act Existing authenticated form renderer.
 * @returns Employee-visible publications and optional selected content.
 */
export function employeeResources(
  service: WorkplaceResources,
  token: string,
  language: string,
  form: URLSearchParams,
  act: (path: string, body: string, caption: string, style?: string) => string,
): string {
  const c=language==='en'?en:zh, rows=service.catalog(token)
  let body=`<div class="resource-root"><section class="panel"><h2>${e(c.companyResources)}</h2><div class="resource-grid">${rows.map(r=>`<article class="resource-card"><h3>${e(r.name)}</h3><p>${e(r.description)}</p><small>v${r.version} · ${e(c[r.decision.installation])}</small><div class="resource-actions">${act('console',hidden('resourceRead',r.id)+hidden('resourceVersion',String(r.version)),c.read)}${act('resource-install',hidden('id',r.id)+hidden('installed',r.installed?'off':'on'),r.installed?c.uninstall:c.install)}</div></article>`).join('')||e(c.empty)}</div>`
  if(form.get('resourceRead'))for(const r of service.load(token,form.get('resourceRead')??'',Number(form.get('resourceVersion'))))body+=`<h3>${e(r.content.name)} · v${r.version}</h3><pre>${e(r.content.instructions)}</pre>`
  return body+'</section></div>'
}
