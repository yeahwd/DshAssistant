import { resourceStyle, employeeResources } from './resource-page.ts'
import { tenantModule, tenantMenu } from './tenant-menu.ts'
import { memberTools } from './member-tools.ts'
import { administrationStyle } from './directory-picker.ts'
import { integrationStyle } from './integration-page.ts'
import { integrationEn, integrationZh } from './integration-copy.ts'
/** Server-rendered company console. Every navigation and mutation uses a same-origin POST. */
import { randomUUID } from 'node:crypto'
import { AccessError, type Directory } from './access.ts'
import type { GroupOffice } from './group.ts'
import { en, zh, escape as e } from './page.ts'
import { departureHistory } from './departure-page.ts'
import { governancePanels } from './governance-page.ts'
import { phaseEn, phaseZh } from './phase-copy.ts'
import { consoleEn, consoleZh } from './console-copy.ts'
import type { WorkplaceModels } from './models.ts'
import { tenantNavigation, tenantPage, type TenantScreen } from './tenant-menu.ts'
import { tenantPanels } from './tenant-panels.ts'
import { tenantStyle } from './tenant-style.ts'
import { tenantDrawer, tenantTabs, tenantFrameZh, tenantFrameEn } from './tenant-frame.ts'
import { consoleStyle } from './console-style.ts'
import { memberDialog, memberDialogStyle } from './member-dialog.ts'
import { memberZh, memberEn } from './member-copy.ts'
import { directoryZh, directoryEn } from './directory-copy.ts'
import { directoryStyle } from './directory-style.ts'
import { directoryTable } from './directory-table.ts'
import { directoryIcon } from './directory-icons.ts'
import { consoleIcon as icon } from './console-icons.ts'
import { departmentBranch, indexDepartments } from './departments.ts'
import { departmentTreeItems } from './console-departments.ts'
import { departmentActions, departmentDialogs, departmentStyle } from './department-dialog.ts'
import { departmentZh, departmentEn } from './department-copy.ts'

import { enterpriseEn, enterpriseZh } from './enterprise-copy.ts'
import { EnterpriseOffice } from './enterprise.ts'
import { CompanyRoles } from './roles.ts'
import { roleStyle } from './role-style.ts'
import { accessPage } from './enterprise-page.ts'
import { destinations, type PagePermission, type WorkplaceConsolePages } from './console-pages.ts'

type Section = keyof typeof destinations
const hidden = (key: string, value: string) => `<input type="hidden" name="${key}" value="${e(value)}">`
const option = (value: string, label: string, selected = '') =>
  `<option value="${e(value)}"${value === selected ? ' selected' : ''}>${e(label)}</option>`
const label = (name: string, control: string) => `<label>${name}${control}</label>`
const input = (key: string, required = true) => `<input name="${key}" maxlength="120" ${required ? 'required' : ''}>`
const select = (key: string, values: string, accessibleName = '') => `<select name="${key}"${accessibleName ? ' aria-label="' + e(accessibleName) + '"' : ''}>${values}</select>`
const panel = (heading: string, content: string, id = '') =>
  `<section class="panel"${id ? ` id="${e(id)}"` : ''}><h2>${heading}</h2>${content}</section>`
const note = (text: string) => `<p class="empty">${text}</p>`
const table = (head: string[], rows: string[][], none: string) =>
  `<div class="tablewrap"><table><thead><tr>${head.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.length ? rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('') : `<tr><td class="empty" colspan="${head.length}">${none}</td></tr>`}</tbody></table></div>`

/** Render one authorized management or employee view.
 * @param language Interface language.
 * @param directory Current memberships and policy service.
 * @param group Group directory and registered resource providers.
 * @param token Authenticated login held only in POST forms.
 * @param form Requested view, scope and transient filter values.
 * @param message Optional status message after a save or refused mutation.
 * @param models Private model administration for governed installations.
 * @param extensions Plugin-provided pages.
 * @param answer Response from the authorized assistant run.
 * @param receipt Audit reference after a successful write.
 * @returns Localized HTML without executable content or third-party requests.
 */
export function consolePage(
  language: string,
  directory: Directory,
  group: GroupOffice,
  token: string,
  form = new URLSearchParams(),
  message?: number,
  models?: WorkplaceModels,
  extensions?: WorkplaceConsolePages,
  receipt?: string,
  answer?: string,
): string {
  const c = language === 'en' ? consoleEn : consoleZh,
    a = language === 'en' ? en : zh
  const y = language === 'en' ? phaseEn : phaseZh
  const self = directory.self(token),
    admin = self.role === 'admin',
    companies = group.companies(token)
  const org = form.get('org') || self.org
  const company = companies.find(item => item.org === org)
  if (!company) throw new AccessError(403)
  const home = org === self.org
  const groupView = home && companies.length > 1 && (form.get('scope') === 'group' || !form.has('org'))
  const auditor = home && group.mapping?.auditors?.includes(self.user) || directory.permitsModule(token, org, 'audit.read')
  const operator = home && group.mapping?.operators?.includes(self.user)
  const office = new EnterpriseOffice(directory, group, models)
  const roles = new CompanyRoles(directory, group)
  const x = language === 'en' ? enterpriseEn : enterpriseZh
  const mc = language === 'en' ? memberEn : memberZh
  const allowed = (permission: PagePermission): boolean => {
    if (permission.includes('.')) return roles.allowsAll(token, org, permission)
    return ({
      company: admin,
      member: true,
      audit: admin || auditor,
      operate: admin || Boolean(operator),
      inspect: office.allows(token, org, 'inspect') || roles.available(token, org),
      roles: roles.available(token, org),
      seats: roles.allows(token, org, 'seats.read'),
      visibility: roles.allowsAll(token, org, 'visibility.read'),
    })[permission as Exclude<PagePermission, `${string}.${string}`>]
  }
  const tabs = (Object.keys(destinations) as Section[]).filter(key => allowed(destinations[key]) ||
    tenantMenu.some(group => group.pages.some(page => page.view === key && page.permission && allowed(page.permission))))
  const extra = extensions?.visible(allowed) ?? []
  const locale = language === 'en' ? 'en' : 'zh'
  const frame = locale === 'en' ? tenantFrameEn : tenantFrameZh
  const portal = group.resources().tenant?.portal(token)
  const defaultView = admin
    ? 'overview'
    : auditor
      ? 'audit'
      : operator
        ? 'operations'
        : (portal?.landing ?? 'assistants')
  const requested = form.get('view') || defaultView
  const screenId = form.get('screen') ?? (!form.has('view') && admin ? 'overview' : '')
  const screen = tenantPage(screenId)
  if (screenId && (!screen || screen.view !== requested || !allowed(screen.permission ?? destinations[screen.view])))
    throw new AccessError(403)

  const extension = extra.find(row => row.id === requested)
  const section = tabs.find(item => item === requested)
  if (!section && !extension) throw new AccessError(403)
  const managed = admin ? group.managed(token, org) : undefined
  const directoryState = section === 'members' && (roles.allows(token, org, 'members.read') || roles.allows(token, org, 'departments.read')) ? group.directoryView(token, org) : managed
  const members = directoryState?.roster ?? directory.roster(token, org)
  const deps = directoryState?.departments ?? []
  const tree = indexDepartments(deps)
  const assigned = new Map(directoryState?.assignments.map(row => [row.user, row.department]))
  const deptName = (id: string | undefined) => (id && tree.byId.get(id)?.path) || c.unassigned
  const base = hidden('session', token) + hidden('lang', language)
  const post = (action: string, body: string, caption: string, style = '', attrs = '') =>
    `<form method="post" action="/${action}">${base}${body}<button class="${style}" ${attrs}>${caption}</button></form>`
  const nav = (view: Section, caption: string, current = false, scope = org) =>
    post('console', hidden('org', scope) + hidden('view', view), caption, '', current ? 'aria-current="page"' : '')
  const jump = (view: Section, scope: string, caption: string, options = '', anchor = '') =>
    post(
      'console' + anchor,
      hidden('org', scope) + hidden('view', view) + (view === 'members' ? hidden('screen', 'directory') : view === 'policy' ? hidden('screen', 'models') : '') + options,
      caption,
      'actionlink',
    )
  const screenFields = screen ? hidden('screen', screen.id) : ''
  const fields = hidden('org', org) + hidden('view', requested) + screenFields
  const toScreen = (id: TenantScreen, label: string, options = '') => {
    const page = tenantPage(id)
    if (!page) throw new Error('Unknown tenant menu page')
    return post(
      'console',
      hidden('org', org) + hidden('view', page.view) + hidden('screen', id) + options,
      e(label),
      'actionlink',
    )
  }
  const act = (path: string, controls: string, caption: string, style = '', attrs = '') => {
    const owner = screen && tenantModule(screen.id)
    const permission = path === 'tenant-change' && owner ? owner + '.write' : path === 'model-config' ? 'models.write' : path === 'set-policy' ? 'security.write' : path === 'audit-download' ? 'audit.export' : path === 'usage-export' ? 'usage.export' : undefined
    return permission && !directory.permitsModule(token, org, permission) ? '' : post(path, fields + controls, caption, style, attrs)
  }
  const command = (op: string, body: string, caption: string, style = '') => {
    if (!managed && !(['department', 'delete-department', 'move-department', 'assign'].includes(op) && roles.allows(token, org, 'departments.write'))) throw new AccessError(403)
    return act(
      'group-change',
      hidden('revision', String((managed ?? directoryState)?.revision)) + hidden('action', op) + body,
      caption,
      style,
    )
  }
  const status = (value: 'pending' | 'live' | 'withdrawn') => `<span class="badge ${value}">${c[value]}</span>`
  const list = (items: string[]) =>
    items.length ? `<ul class="rows">${items.map(item => `<li>${item}</li>`).join('')}</ul>` : note(c.empty)
  const eventName = {
    department: c.departmentEvent,
    'delete-department': (language === 'en' ? departmentEn : departmentZh).remove,
    'edit-department': language === 'en' ? departmentEn.edit : departmentZh.edit,
    'move-department': c.moveEvent,
    assign: c.assignEvent,
    submit: c.submitEvent,
    approve: c.approveEvent,
    withdraw: c.withdrawEvent,
    rollback: y.rollback,
  }
  const journal = admin || auditor ? group.audit(token, org) : undefined
  const groupEvents = (journal?.directory ?? []).toReversed().map(row => ({
    actor: row.actor,
    at: row.at,
    result: 'applied',
    text:
      e(eventName[row.action]) +
      ' · ' +
      e(
        managed?.releases.find(item => item.id === row.target)?.title ??
          deps.find(item => item.id === row.target)?.name ??
          row.target,
      ),
  }))
  const entries = journal
    ? journal.membership.toReversed().map(row => ({
      actor: row.actor,
      at: row.time,
      result: 'applied',
      text: a[row.action] + ' · ' + e(row.subject),
    }))
    : []
  const policy = ['security.read', 'models.read'].some(p => directory.permitsModule(token, org, p)) ? directory.administration(token, org) : undefined
  const policyEvents = (journal?.policy ?? []).toReversed().map(row => ({
    actor: row.actor,
    at: row.time,
    result: row.result,
    text:
      a.governance +
      ' · ' +
      a.revision +
      ' ' +
      String(row.revision) +
      ' · ' +
      (row.result === 'conflict' ? a.stale : row.result === 'denied' ? a.deniedPolicy : a.applied),
  }))
  const actionLabels: Record<string, string> = {
    import: x.import,
    password: x.password,
    delegate: x.delegate,
    undelegate: x.undelegate,
    limit: x.limit,
    'eligibility-grant': x.grant,
    'eligibility-revoke': x.remove,
    revoke: x.revoke,
    restore: x.restore,
    promote: x.promote,
    demote: x.demote,
  }
  const entEvents = (journal?.access ?? []).map(row => ({
    actor: row.actor,
    at: row.time,
    result: 'applied',
    text: e((actionLabels[row.action] ?? row.action) + ' · ' + row.target + ' · ' + row.reason + ' · ' + row.id),
  }))
  const tenantEvents = journal
    ? (group.resources().tenant?.audit(token, org) ?? []).map(row => ({
      actor: row.actor,
      at: row.at,
      result: 'applied',
      text: e(row.action + ' · ' + row.target),
    }))
    : []
  const events = [...tenantEvents, ...groupEvents, ...entries, ...policyEvents, ...entEvents].sort((x, y) =>
    y.at.localeCompare(x.at),
  )
  const log = (rows: typeof events) =>
    list(
      rows.map(
        row =>
          `<div>${row.text}<br><small>${e(row.actor)}</small></div><small><time datetime="${e(row.at)}">${e(row.at.replace('T', ' ').slice(0, 19))} UTC</time></small>`,
      ),
    )
  const resources = group.resources()
  const tiles = (values: [string, string | number, (Section | undefined)?][]) =>
    `<div class="tiles">${values
      .map(([key, val, view]) => {
        const body = `<small>${key}</small><strong class="value">${e(String(val))}</strong>`
        return '<div class="tile">' + (view ? nav(view, body) : body) + '</div>'
      })
      .join('')}</div>`
  let content = '',
    description = ''
  if (extension)
    content = panel(
      e(extension.title[language === 'en' ? 'en' : 'zh']),
      table(
        [c.name, c.status],
        extension.read(org, self.user, language === 'en' ? 'en' : 'zh').map(([k, v]) => [e(k), e(v)]),
        c.empty,
      ),
    )
  const tenantContent = screen
    ? tenantPanels({
      id: screen.id,
      en: locale === 'en',
      org,
      company: company.name,
      token,
      directory,
      group,
      office,
      form,
      act,
      link: toScreen,
      legacy: (view, label, options = '') => jump(view, org, e(label), options),
      review: (op, options, label) =>
        post(
          'enterprise-preview',
          hidden('org', org) +
              hidden('view', 'access') +
              hidden('returnScreen', screen.id) +
              hidden('operation', op) +
              options,
          e(label),
        ),
      receipt,
    })
    : undefined
  if (tenantContent !== undefined) content = tenantContent
  else
    switch (section) {
      case undefined:
        break // Registered plugin content is rendered above.
      case 'access':
        if (screen?.id === 'provision') form.set('area', 'provision')
        content = accessPage(language, directory, group, office, models, token, org, form, receipt)
        break
      case 'overview': {
        if (!managed) throw new AccessError(403)
        description = c.subtitle
        const aggregate = groupView
        const scope = (aggregate ? companies : [company]).map(entry => ({
          entry,
          state: entry.org === org ? managed : group.managed(token, entry.org),
          models: models?.companyModels(directory, token, entry.org),
        }))
        const roster = scope.flatMap(row => row.state.roster),
          releases = scope.flatMap(row => row.state.releases)
        const active = roster.filter(row => row.status === 'active').length
        const rows = scope.map(({ entry, state }) => {
          const count = state.roster.filter(row => row.status === 'active').length
          return [
            `<span class="org-name"><i>${icon('company')}</i><span><b>${e(entry.name)}</b><small>${entry.org === group.mapping?.headquarters ? c.headquarters : e(entry.org)}</small></span></span>`,
            `<div class="member-count"><b>${count}</b><meter aria-label="${c.memberShare}" min="0" max="${Math.max(active, 1)}" value="${count}"></meter></div>`,
            String(state.departments.length),
            String(state.releases.filter(row => row.status === 'pending').length),
            jump('members', entry.org, c.openDirectory + icon('arrow')),
          ]
        })
        const pending = scope.flatMap(({ entry, state }) =>
          state.releases
            .toReversed()
            .filter(row => row.status === 'pending')
            .map(
              row =>
                `<div class="inbox-row"><span class="symbol amber">${icon('pending')}</span><div><b>${e(row.title)}</b><small>${e(entry.name)} · ${e(row.version)} · ${c.requestBy} ${e(row.requestedBy)}</small></div>${jump(
                  'assistants',
                  entry.org,
                  c.reviewRequest + icon('arrow'),
                  hidden('releaseFilter', row.id),
                )}</div>`,
            ),
        )
        const tilesData = [
          [c.enabled, active, 'members', 'blue'],
          [c.admins, roster.filter(row => row.status === 'active' && row.role === 'admin').length, 'audit', 'violet'],
          [c.publishedAssistants, releases.filter(row => row.status === 'live').length, 'assistants', 'green'],
          [c.pendingDistributions, pending.length, 'pending', 'amber'],
        ] as const
        const enabled = scope.filter(row => row.models?.some(model => model.allowed)).length
        const coverage = models
          ? `<section class="coverage"><div class="coverage-head"><span class="symbol">${icon('policy')}</span><h2>${c.coverage}</h2></div>
        <p class="ratio"><b>${enabled}</b><span>/ ${scope.length}</span></p><p>${c.authorizedCompanies}</p>
        <progress value="${enabled}" max="${scope.length}" aria-label="${c.coverage}"></progress>
        ${jump('policy', org, c.manageAccess + icon('arrow'), '', models.canManage(directory, token) ? '#model-matrix' : '#company-models')}</section>`
          : ''
        content = `<div class="metrics">${tilesData
          .map(
            ([key, count, glyph, color]) =>
              `<div class="metric"><span class="symbol ${color}">${icon(glyph)}</span><div><small>${key}</small><strong>${count}</strong></div></div>`,
          )
          .join('')}</div>
        <div class="board${coverage ? '' : ' single'}"><section class="panel">
          <div class="panel-head"><h2>${c.memberDistribution}</h2><span class="counter">${c.companies} · ${scope.length}</span></div>
          ${table([c.company, c.enabled, c.department, c.pending, c.actions], rows, c.empty)}</section>${coverage}</div>
        <div class="board lower"><section class="panel"><div class="panel-head"><h2>${c.approvalQueue}</h2><span class="badge pending">${pending.length}</span></div>
          ${pending.length ? pending.join('') : note(c.noPending)}</section>
          <section class="panel"><div class="panel-head"><h2>${c.currentCompanyActivity}</h2>${jump('audit', org, icon('arrow') + `<span class="sr">${c.openAudit}</span>`)}</div>
          <small>${e(company.name)}</small>${log(events.slice(0, 4))}</section></div>`
        if (companies.length > 1)
          content =
            '<div class="access-areas">' +
            post(
              'console',
              hidden('org', self.org) + hidden('view', 'overview') + hidden('scope', 'group'),
              c.groupOverview,
              '',
              groupView ? 'aria-current="page"' : '',
            ) +
            post(
              'console',
              hidden('org', org) + hidden('view', 'overview'),
              e(company.name),
              '',
              !groupView ? 'aria-current="page"' : '',
            ) +
            '</div>' +
            content
        break
      }
      case 'members': {
        const admin = !!directoryState, managed = directoryState
        const writeMembers = roles.allows(token, org, 'members.write'), writeDepartments = roles.allows(token, org, 'departments.write')
        const dc = language === 'en' ? departmentEn : departmentZh
        const ui = language === 'en' ? directoryEn : directoryZh
        description = admin ? c.directoryHint : c.unitHint
        const filter = (form.get('keyword') ?? '').trim(),
          dep = admin ? (form.get('departmentFilter') ?? '') : '',
          role = form.get('roleFilter') ?? '',
          memberStatus = form.get('statusFilter') ?? ''
        const selected = tree.byId.get(dep)
        const detailView = !!selected && form.get('departmentView') === 'detail'
        const directOnly = detailView || form.get('directOnly') === 'yes'
        const branch = departmentBranch(tree, dep)
        const within =
          hidden('keyword', filter) +
          hidden('roleFilter', role) +
          hidden('statusFilter', memberStatus) +
          hidden('directOnly', directOnly ? 'yes' : 'no')
        const context = hidden('departmentFilter', dep) + within
        const inScope = (user: string) => {
          const member = members.find(row => row.user === user)
          const ids = member?.status === 'active' ? group.departmentsOf(org, user) : []
          return !dep || (dep === 'unassigned' ? !ids.length : ids.some(id => directOnly ? id === dep : branch.has(id)))
        }
        const names = directory.memberNames(token, org)
        const profiles = new Map(office.allows(token, org, 'inspect') ? office.members(token, org).map(p => [p.user, p]) : [])
        const query = filter.toLocaleLowerCase()
        const rows = members
          .filter(
            row =>
              [
                row.user,
                names.get(row.user),
                profiles.get(row.user)?.details?.username,
                profiles.get(row.user)?.details?.phone,
                profiles.get(row.user)?.details?.email,
                deptName(assigned.get(row.user)),
              ].some(value => value?.toLocaleLowerCase().includes(query)) &&
              inScope(row.user) &&
              (!role || row.role === role) &&
              (!memberStatus || row.status === memberStatus),
          )
          .map((row) => {
            const actions = office.allows(token, org, 'inspect', row) ? [jump('access', org, ui.details, hidden('target', row.user))] : []
            const menu = 'directory-row-' + row.user
            const more = '<button type="button" class="directory-more" popovertarget="' + e(menu) + '">' + ui.more + '</button><div id="' + e(menu) + '" class="directory-popup" data-directory-popup popover="auto">' + actions.join('') + (writeDepartments && row.status === 'active' ? '<button type="button" data-show-assignment="' + e(row.user) + '" data-department="' + e(assigned.get(row.user) ?? '') + '">' + ui.assignment + '</button>' : '') + '</div>'
            const profile = profiles.get(row.user)
            const detail = profile?.details
            const edit = profile && row.status === 'active' && directory.localPasswords && roles.allows(token, org, 'members.write', { user: row.user }) && (self.role === 'admin' || row.role !== 'admin') ? '<button type="button" class="actionlink" data-edit-member="' + e(JSON.stringify({ target: row.user, revision: profile.revision, name: profile.name, department: assigned.get(row.user) ?? '', departmentName: deptName(assigned.get(row.user)), otherDepartments: profile.otherDepartments, userId: detail?.userId ?? row.user, username: detail?.username ?? row.user, phone: detail?.phone ?? '', email: detail?.email ?? '', employeeNumber: detail?.employeeNumber ?? '', position: detail?.position ?? '', joinedOn: detail?.joinedOn ?? '' })) + '">' + ui.edit + '</button>' : ''
            return [
              ...(admin ? ['<input type="checkbox" data-select-member value="' + e(row.user) + '" aria-label="' + e(ui.selectMember + ' · ' + (names.get(row.user) ?? row.user)) + '">'] : []),
              names.get(row.user) && names.get(row.user) !== row.user
                ? e(names.get(row.user) ?? row.user) +
                  '<small class="block">' +
                  e(detail?.username || detail?.userId || row.user) +
                  '</small>'
                : e(row.user),
              ...(admin ? [e(deptName(assigned.get(row.user)))] : []),
              ...(admin ? [e(detail?.phone || '—'), e(detail?.email || '—')] : []),
              a[row.role],
              `<span class="directory-status ${row.status}">${row.status === 'active' ? ui.enabled : row.status === 'revoked' ? ui.disabled : ui.closed}</span>`,
              ...(admin ? ['<div class="actions">' + edit + more + '</div>'] : []),
            ]
          })
        const depOptions = (current = '', exclude?: ReadonlySet<string>) =>
          [...tree.byId.values()]
            .filter(row => !exclude?.has(row.id))
            .map(row => option(row.id, row.path, current))
            .join('')
        const queryForm = (body: string, css = '') => '<form class="' + css + '" method="post" action="/console">' + base + fields + hidden('departmentFilter', dep) + hidden('departmentView', detailView ? 'detail' : '') + body + '</form>'
        if (admin) {
          const columns = [
            { key: 'name', label: mc.name }, { key: 'department', label: c.department },
            { key: 'phone', label: mc.phone }, { key: 'email', label: mc.email },
            { key: 'role', label: c.role },
            { key: 'status', label: ui.status, header: '<button type="button" class="directory-status-filter" popovertarget="directory-status">' + ui.status + icon('policy') + '</button>' },
            { key: 'actions', label: c.actions },
          ]
          const filterPopup = '<div id="directory-status" class="directory-popup" data-directory-popup popover="auto">' + queryForm(
            hidden('keyword', filter) + hidden('directOnly', directOnly ? 'yes' : 'no') +
            label(ui.status, select('statusFilter', option('', ui.all, memberStatus) + option('active', ui.enabled, memberStatus) + option('revoked', ui.disabled, memberStatus) + option('closed', ui.closed, memberStatus), ui.status)) +
            label(c.role, select('roleFilter', option('', c.all, role) + option('admin', a.admin, role) + option('member', a.member, role), c.role)) +
            '<button type="submit">' + ui.filter + '</button>') + '</div>'
          const columnPopup = '<button type="button" class="directory-icon-button" popovertarget="directory-columns" title="' + ui.columns + '" aria-label="' + ui.columns + '">' + directoryIcon('flat-list-outline') + '</button><div id="directory-columns" class="directory-popup" data-directory-popup popover="auto"><h3>' + ui.columns + '</h3>' +
            columns.filter(col => !['name', 'actions'].includes(col.key)).map(col => '<label><input type="checkbox" data-column-toggle value="' + col.key + '"' + (col.key === 'role' ? '' : ' checked') + '>' + col.label + '</label>').join('') + '</div>'
          const batch = '<button type="button" popovertarget="directory-batch">' + ui.batch + '</button><div id="directory-batch" class="directory-popup" data-directory-popup popover="auto">' +
            (writeMembers && directory.localPasswords ? '<button type="button" data-open-member-tool="workbook">' + ui.import + '</button><button type="button" data-open-member-tool="batch">' + ui.batch + '</button>' : '') +
            (roles.allows(token, org, 'members.export') ? '<button type="button" data-export-all>' + ui.exportAll + '</button><button type="button" data-export-selected disabled>' + ui.exportSelected + '</button>' : '') + '</div>'
          content = '<section class="directory-members" data-member-directory data-copy="' + e(JSON.stringify(ui)) + '"><div class="directory-heading"><h2>' + e(selected?.name ?? (dep === 'unassigned' ? c.unassigned : company.name)) + '</h2><small>' + ui.total + '：' + String(rows.length) + '</small></div>' +
            '<div class="directory-toolbar">' + queryForm(hidden('keyword', filter) + hidden('roleFilter', role) + hidden('statusFilter', memberStatus) +
              '<select name="directOnly" data-direct-filter aria-label="' + dc.directOnly + '">' + option('yes', ui.direct, directOnly ? 'yes' : 'no') + option('no', ui.descendants, directOnly ? 'yes' : 'no') + '</select>', 'department-direct-filter') +
              '<div class="member-toolbar">' + batch + (directory.localPasswords && writeMembers ? memberDialog(language, { token, org, department: dep, departments: deps, canAllocate: roles.allows(token, org, 'seats.write') }) : '') + columnPopup + '</div></div>' +
            (filter || role || memberStatus ? '<div class="results"><small>' + e(filter) + '</small>' + jump('members', org, c.clearFilters, hidden('departmentFilter', dep)) + '</div>' : '') +
            filterPopup + directoryTable(columns, rows, ui.selectAll, ui.empty) + memberTools(language, { token, org, departments: deps, members: members.map(m => ({ user: m.user, name: names.get(m.user) ?? m.user })), canWrite: writeMembers, canExport: roles.allows(token, org, 'members.export') }) +
            '<footer class="directory-pagination"><span class="directory-selection" data-selection-count aria-live="polite"></span><span class="directory-total">' + dc.total + '：' + String(rows.length) + '</span><label>' + ui.perPage + '<select data-page-size><option>20</option><option>50</option><option>100</option></select></label><button type="button" data-page-previous>' + ui.previous + '</button><span data-page-number></span><button type="button" data-page-next>' + ui.next + '</button></footer></section>'
        } else content = panel(a.members, table([a.user, c.role, c.status], rows, c.noMemberMatch) + act('download', '', a.download))
        if (managed) {
          const selectNode = (
            scope: string,
            id: string,
            name: string,
            count?: number,
          ) =>
            post(
              'console',
              hidden('org', scope) +
                hidden('view', 'members') +
                hidden('screen', 'directory') +
                hidden('departmentFilter', id) +
                (scope === org ? within : ''),
              `${directoryIcon('folder-close')}<span>${e(name)}</span>${count === undefined ? '' : `<small>${count}</small>`}`,
              'dept-choice',
              `title="${e(name)}" aria-label="${e(name)}${count === undefined ? '' : ` · ${c.person} ${count}`}"${scope === org && id === dep ? ' aria-current="true"' : ''}`,
            )
          const companyItems = companies
            .filter(entry => entry.org === org)
            .map((entry) => {
              const current = entry.org === org
              const root = selectNode(entry.org, '', entry.name, current ? members.length : undefined)
              if (!current) return `<li class="company-node">${root}</li>`
              const nested = departmentTreeItems(
                tree,
                assigned.values(),
                (id, name) =>
                  '<div class="dept-row">' +
                  selectNode(org, id, name, members.filter(m => m.status === 'active' && group.departmentsOf(org, m.user).some(dep => departmentBranch(tree, id).has(dep))).length) +
                  (writeDepartments ? departmentActions(
                    language,
                    { id, name },
                  ) : '') +
                  '</div>',
                c.subdepartments,
              )
              return `<li class="company-node">${root}<ul>${nested}<li class="dept-node">${selectNode(org, 'unassigned', c.unassigned, members.length - assigned.size)}</li></ul></li>`
            })
            .join('')
          const directoryTree = '<section id="department-tree" aria-label="' + ui.department + '"><div class="directory-tree-heading"><h2>' + ui.department + '</h2>' +
            (writeDepartments ? departmentDialogs(language, { token, org, revision: managed.revision, departments: deps, members: members.filter(m => m.status === 'active').map(m => ({ user: m.user, name: names.get(m.user) ?? m.user })) }).replace('class="department-create"', 'class="department-create" aria-label="' + dc.create + '"').replace(' ' + dc.create + '</button>', ' ' + ui.add + '</button>') : '') +
            '</div><button class="directory-tree-toggle" type="button" data-toggle-tree data-collapse="' + ui.collapse + '" data-expand="' + ui.expand + '" aria-expanded="true" aria-label="' + ui.collapse + '" title="' + ui.collapse + '">' + directoryIcon('chevron-left-outline') + '</button>' +
            queryForm(hidden('directOnly', directOnly ? 'yes' : 'no') + hidden('roleFilter', role) + hidden('statusFilter', memberStatus) + '<input type="search" name="keyword" value="' + e(filter) + '" placeholder="' + ui.search + '" aria-label="' + ui.search + '"><button type="submit" aria-label="' + c.search + '" title="' + c.search + '">' + directoryIcon('search-outline') + '</button>', 'directory-search') +
            '<ul class="org-tree">' + companyItems + '</ul></section>'
          if (detailView) {
            const children = tree.children.get(selected.id) ?? []
            const count = members.filter(m => m.status === 'active' && group.departmentsOf(org, m.user).includes(selected.id)).length
            content =
              panel(
                e(selected.name),
                jump('members', org, dc.back, hidden('departmentFilter', selected.id)) +
                  '<dl class="department-facts"><div><dt>' +
                  dc.path +
                  '</dt><dd>' +
                  e(selected.path) +
                  '</dd></div><div><dt>' +
                  dc.directCount +
                  '</dt><dd class="department-number">' +
                  String(count) +
                  '</dd></div><div><dt>' +
                  dc.childCount +
                  '</dt><dd class="department-number">' +
                  String(children.length) +
                  '</dd></div></dl>',
              ) +
              content +
              panel(
                dc.childrenTitle,
                '<div class="department-child-list">' +
                  (children.length
                    ? children
                      .map(child =>
                        jump(
                          'members',
                          org,
                          e(child.name),
                          hidden('departmentFilter', child.id) + hidden('departmentView', 'detail'),
                        ),
                      )
                      .join('')
                    : note(dc.none)) +
                  '</div>',
              )
          }
          content =
            `<div class="org-layout">${directoryTree}<div class="org-directory">${content}` +
            (writeDepartments ? '<details class="department-manage"><summary>' +
            dc.manage +
            '</summary><div class="columns">' +
            panel(
              c.assign,
              deps.length
                ? command(
                  'assign',
                  context +
                      label(
                        c.person,
                        `<select name="user" required><option value="" disabled selected>${c.selectMember}</option>` +
                          members
                            .filter(row => row.status === 'active')
                            .map(row => option(row.user, row.user))
                            .join('') +
                          '</select>',
                      ) +
                      label(c.department, select('department', option('', c.none) + depOptions(selected?.id))),
                  c.assign,
                )
                : note(c.noDepartments),
            ) +
            (selected
              ? panel(
                c.moveDepartment,
                command(
                  'move-department',
                  context +
                      hidden('id', selected.id) +
                      label(
                        c.parentDepartment,
                        select('parentId', option('', c.companyRoot) + depOptions(selected.parentId, branch)),
                      ),
                  c.moveDepartment,
                ),
              )
              : '') +
            '</div></details>' : '') + '</div></div>'
        }
        const updated = admin && directory.enterprise().changes.find(row => row.org === org && row.actor === self.user && row.action === 'update-member' && row.id === form.get('updatedReceipt'))
        if (updated) content = '<p class="notice success" role="status">' + mc.saved + '</p>' + content
        const created = admin
          ? directory
            .enterprise()
            .changes.find(
              row =>
                row.org === org &&
                  row.actor === self.user &&
                  row.action === 'create-member' &&
                  row.id === form.get('createdReceipt'),
            )
          : undefined
        if (created)
          content =
            '<div class="notice success" role="status"><strong>' +
            mc.success +
            '</strong><p>' +
            mc.next +
            '</p>' +
            jump('access', org, mc.details, hidden('target', created.target)) +
            '</div>' +
            content
        const changed = managed?.history.find(
          row => row.requestId === form.get('departmentReceipt') && row.actor === self.user,
        )
        if (changed)
          content =
            '<div class="notice success" role="status">' +
            (changed.action === 'department' ? dc.created : changed.action === 'delete-department' ? dc.removed : dc.saved) +
            '</div>' +
            content
        break
      }
      case 'assistants': {
        if (managed) {
          description = c.requestHint
          const releaseId = form.get('releaseFilter')
          const target = form.get('pilotDepartment')
          const pilot = target ? group.pilot(token, org, target) : undefined
          content += panel(
            releaseId ? c.selectedRelease : c.distribution,
            (releaseId ? jump('assistants', org, c.backToReleases) : '') +
              table(
                [c.assistant, c.department, c.version, c.status, c.actions],
                managed.releases
                  .toReversed()
                  .filter(row => !releaseId || row.id === releaseId)
                  .map((row) => {
                    const impact = group.impact(token, org, row.id)
                    const id = hidden('id', row.id),
                      actions = []
                    if (row.status === 'pending' && row.requestedBy !== self.user)
                      actions.push(command('approve', id, c.approve, 'primary'))
                    if (row.status === 'withdrawn' && row.reviewer) {
                      const preview = group.pilot(token, org, row.department)
                      actions.push(command('rollback', id + hidden('preview', preview.preview), y.rollback))
                    }
                    if (row.status !== 'withdrawn') actions.push(command('withdraw', id, c.withdraw))
                    return [
                      e(row.title) +
                        '<br><small>' +
                        c.requestBy +
                        ' · ' +
                        e(row.requestedBy) +
                        (row.reviewer ? ' · ' + c.reviewBy + ' · ' + e(row.reviewer) : '') +
                        '</small>',
                      e(deptName(row.department)) +
                        '<br><small>' +
                        c.included +
                        ' · ' +
                        e(String(impact.discover)) +
                        ' · ' +
                        y.read +
                        ' ' +
                        String(impact.read) +
                        ' · ' +
                        y.run +
                        ' ' +
                        String(impact.run) +
                        '</small>',
                      e(row.version) +
                        [row.model, row.skill, row.connector]
                          .filter((dep): dep is string => !!dep)
                          .map(dep => '<small class="block">' + e(dep) + '</small>')
                          .join(''),
                      status(row.status) +
                        (row.status === 'pending' && row.requestedBy === self.user
                          ? `<small class="block">${c.waitingReviewer}</small>`
                          : ''),
                      '<div class="actions">' + actions.join('') + '</div>',
                    ]
                  }),
                c.empty,
              ),
          )
          const sources = home ? (resources.library?.list(self) ?? []) : []
          if (home && deps.length)
            content += panel(
              y.preview,
              act(
                'console',
                label(
                  c.department,
                  select(
                    'pilotDepartment',
                    [...tree.byId.values()].map(row => option(row.id, row.path, target ?? '')).join(''),
                  ),
                ),
                y.preview,
              ) +
                (pilot
                  ? note(y.direct + ' ' + String(pilot.direct) + ' · ' + y.additional + ' ' + String(pilot.additional))
                  : ''),
            )
          if (home)
            content += panel(
              c.submit,
              deps.length && sources.length
                ? command(
                  'submit',
                  hidden('requestId', randomUUID()) +
                      label(c.assistant, input('title')) +
                      label(c.version, input('version')) +
                      (target && pilot
                        ? hidden('department', target) +
                          hidden('preview', pilot.preview) +
                          note(e(deptName(target))) +
                          label(y.children, '<input type="checkbox" name="descendants" value="yes">')
                        : label(
                          c.department,
                          select(
                            'department',
                            [...tree.byId.values()].map(row => option(row.id, row.path)).join(''),
                          ),
                        )) +
                      label(
                        y.model,
                        select(
                          'model',
                          option('', y.optional) +
                            (resources.models?.(self) ?? []).map(row => option(row.id, row.id)).join(''),
                        ),
                      ) +
                      label(
                        y.skill,
                        select(
                          'skill',
                          option('', y.optional) +
                            (resources.library?.skills?.(org) ?? []).map(id => option(id, id)).join(''),
                        ),
                      ) +
                      label(y.connector, input('connector', false)) +
                      label(y.action, input('connectorAction', false)) +
                      label(
                        c.source,
                        select(
                          'source',
                          sources.map(row => option(row.owner + '/' + row.id, row.name + ' · ' + row.owner)).join(''),
                        ),
                      ),
                  c.submit,
                  'primary',
                )
                : note(resources.library ? c.noSource : c.noLibrary),
            )
        }
        if (home) {
          content += panel(
            c.mine,
            list(
              group.listings(self).map(
                row =>
                  `<div>${e(row.title)} <small>${e(row.version)}</small></div>` +
                  (row.reason === 'available'
                    ? act('assistant-source', hidden('id', row.id), c.open)
                    : note(
                      {
                        source: y.source,
                        model: y.modelDenied,
                        skill: y.skillDenied,
                        connector: y.connectorDenied,
                      }[row.reason],
                    )),
              ),
            ),
          )
          const id = form.get('sourceId')
          if (id !== null) {
            const selected = group.listings(self).find(row => row.id === id)
            const source = group.source(self, id),
              query = (form.get('query') ?? '').trim()
            const text = query
              ? source.text
                .split(/\r?\n/u)
                .filter(line => line.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
                .join('\n')
              : source.text
            content += panel(
              e(source.name),
              `<small>${c.accepted} · ${source.revision}</small>` +
                act(
                  'assistant-source',
                  hidden('id', id) + label(c.query, `<input name="query" value="${e(query)}">`),
                  c.ask,
                ) +
                (selected?.model
                  ? act(
                    'assistant-run',
                    hidden('id', id) +
                        hidden('requestId', randomUUID()) +
                        label(c.query, input('query')) +
                        (selected.connector ? label(y.arguments, input('connectorInput', false)) : ''),
                    y.askModel,
                  )
                  : '') +
                (answer ? '<p class="source">' + e(answer) + '</p>' : '') +
                (text ? `<p class="source">${e(text)}</p>` : note(c.noMatch)),
            )
          }
        }
        break
      }
      case 'controls':
      case 'policy': {
        description = c.policyHint
        if (!policy) {
          content = panel(a.governance, note(c.otherPolicy))
          break
        }
        const p = policy.policy
        const routes = (key: 'models' | 'connectors') =>
          label(a[key], `<textarea name="${key}" rows="3">${e(p[key]?.join('\n') ?? '*')}</textarea>`)
        const count = (key: 'maxActiveJobs' | 'retentionDays', caption: string, min: number) =>
          label(caption, `<input type="number" name="${key}" min="${min}" value="${p[key] ?? ''}">`)
        content =
          panel(
            a.governance,
            `<p>${a.revision} ${p.revision} · ${a.help}</p>` +
              act(
                'set-policy',
                hidden('revision', String(p.revision)) +
                  routes('models') +
                  routes('connectors') +
                  count('maxActiveJobs', a.jobs, 0) +
                  count('retentionDays', a.days, 1),
                a.save,
                'primary',
              ),
          ) + panel(c.policyLog, log(policyEvents))
        if (section === 'controls') break
        content = jump('controls', org, x.controls)
        if (models) {
          const choices = models.companyModels(directory, token, org)
          content =
            panel(
              c.companyModels,
              `<div class="org-name"><i>${icon('company')}</i><b>${e(company.name)}</b></div>` +
                table(
                  [c.name, c.status, c.actions],
                  choices.map(row => [
                    `<b id="company-model-${e(row.id)}">${e(row.name)}</b>`,
                    row.allowed ? c.modelAllowed : c.modelDenied,
                    !row.admitted && !models.canManage(directory, token)
                      ? x.groupOwner
                      : p.models === null && !models.canManage(directory, token)
                        ? c.unlimited
                        : act(
                          'model-policy',
                          hidden('revision', String(p.revision)) +
                              hidden('modelId', row.id) +
                              hidden('operation', row.allowed ? 'revoke' : 'grant'),
                          row.allowed ? c.revokeModel : c.grantModel,
                        ),
                  ]),
                  c.empty,
                ),
              'company-models',
            ) + content
        }
        let modelList = ''
        if (models?.canRead(directory, token)) {
          const catalog = models.management(directory, token)
          const published = catalog.models.filter(row => row.published)
          const permissions = companies.map(entry => ({
            entry,
            grants: new Map(
              models.companyModels(directory, token, entry.org).map(choice => [choice.id, choice.allowed]),
            ),
          }))
          const matrix = table(
            [c.name, ...companies.map(entry => e(entry.name))],
            published.map(model => [
              `<b>${e(model.name)}</b><small class="block">${e(model.id)}</small>`,
              ...permissions.map(({ entry, grants }) => {
                const allowed = grants.get(model.id)
                return jump(
                  'policy',
                  entry.org,
                  `<span class="badge ${allowed ? 'live' : 'neutral'}">${allowed ? c.modelAllowed : c.modelDenied}</span><span class="sr"> · ${e(entry.name)} · ${e(model.name)}</span>`,
                  '',
                  '#company-model-' + model.id,
                )
              }),
            ]),
            c.noPublishedModels,
          )
          const revision = hidden('modelRevision', String(catalog.revision))
          const editor = (row?: (typeof catalog.models)[number]) => {
            if (!models.canManage(directory, token)) return ''
            const field = (caption: string, name: string, value: string, type = 'text', extra = '') =>
              label(caption, `<input name="${name}" type="${type}" value="${e(value)}" required ${extra}>`)
            const controls =
              revision +
              hidden('operation', 'save') +
              field(
                c.modelId,
                'modelId',
                row?.id ?? '',
                'text',
                row ? 'readonly' : 'pattern="[A-Za-z0-9][A-Za-z0-9._\\-]{0,95}"',
              ) +
              field(c.displayModel, 'name', row?.name ?? '') +
              field(c.upstreamModel, 'upstream', row?.upstream ?? '') +
              field(c.modelBase, 'base', row?.base ?? '', 'url', 'placeholder="https://gateway.example/v1"') +
              label(c.modelKey, '<input name="apiKey" type="password" autocomplete="new-password">') +
              label(
                c.anonymousModel,
                `<input name="anonymous" type="checkbox" ${row && !row.hasKey ? 'checked' : ''}>`,
              ) +
              field(c.contextWindow, 'contextWindow', String(row?.contextWindow ?? 32768), 'number', 'min="1024"') +
              field(c.maxTokens, 'maxTokens', String(row?.maxTokens ?? 4096), 'number', 'min="1"') +
              label(c.publishModel, `<input name="published" type="checkbox" ${row?.published ? 'checked' : ''}>`)
            const remove = row
              ? act('model-config', revision + hidden('operation', 'remove') + hidden('modelId', row.id), c.removeModel)
              : ''
            return tenantDrawer(
              row ? 'model-editor-existing-' + row.id : 'model-editor-new',
              row ? frame.edit + ' · ' + row.name : c.newModel,
              act('model-config', controls, c.saveModel, 'primary') + remove,
              frame,
              row ? frame.edit : c.newModel,
            )
          }
          modelList = '<div class="tenant-toolbar"><p class="tenant-info">' + e(c.modelPolicyHint) + '</p>' +
            editor() + '</div>' + table(
            [c.name, c.modelId, c.modelBase, c.status, c.actions],
            catalog.models.map(row => [e(row.name), e(row.id), e(row.base), `<span class="badge ${row.published ? 'live' : 'neutral'}">${row.published ? c.live : c.draft}</span>`, editor(row)]),
            c.empty,
          )
          content = panel(c.modelMatrix, note(c.matrixHint) + matrix, 'model-matrix') + content
        }
        let effective = ''
        if (policy.effective) {
          const rule = policy.effective
          const allowed = (values: string[] | null) =>
            values === null ? c.unlimited : e(values.join('、') || c.blocked)
          effective = panel(
            c.effective,
            table(
              [c.name, c.status],
              [
                [
                  a.models,
                  rule.models === null && models
                    ? c.unlimited + ' · ' + jump('policy', org, c.companyModels, '', '#company-models')
                    : allowed(rule.models),
                ],
                [a.connectors, allowed(rule.connectors)],
                [a.jobs, String(rule.maxActiveJobs ?? c.unlimited)],
                [a.days, String(rule.retentionDays ?? c.unlimited)],
              ],
              c.empty,
            ),
          )
        }
        if (screen?.id === 'models') {
          description = ''
          content = tenantTabs(c.policy, [
            ...(modelList ? [{ id: 'model-list', title: frame.modelList, content: modelList }] : []),
            { id: 'model-policy', title: frame.modelPolicy, content },
            ...(effective ? [{ id: 'model-effective', title: frame.effectivePolicy, content: effective }] : []),
          ])
        } else {
          content = (modelList ? panel(c.serverModels, modelList) : '') + content + effective
        }
        break
      }
      case 'knowledge': {
        description = c.sourceHint
        content = panel(
          c.library,
          !home
            ? note(c.otherLibrary)
            : !resources.library
              ? note(c.noLibrary)
              : table(
                [c.name, a.user],
                resources.library.list(self).map(row => [e(row.name), e(row.owner)]),
                c.empty,
              ),
        )
        break
      }
      case 'usage': {
        const usage = resources.jobs?.usage(org)
        content = usage
          ? tiles([
            [c.total, usage.total],
            [c.queued, usage.queued],
            [c.running, usage.running],
            [c.used, usage.used ?? c.unavailable],
            [c.remaining, usage.remaining ?? c.unavailable],
          ])
          : panel(c.worker, note(c.noJobs))
        const report = resources.reports?.report(token, org)
        const number = (value: number | null) => (value === null ? y.unavailable : String(value))
        const departmentLabel = (id: string | null) => (id ? e(deptName(id)) : y.unavailable)
        const requestFilter = form.get('requestFilter')?.trim()
        if (report)
          content +=
            tiles([
              [y.tokens, number(report.summary.tokens)],
              [y.units, number(report.summary.units)],
              [y.latest, report.summary.latest?.slice(5, 16).replace('T', ' ') ?? y.unavailable],
            ]) +
            act(
              'console',
              label(y.correlation, '<input name="requestFilter" value="' + e(requestFilter ?? '') + '">'),
              y.search,
            ) +
            panel(
              y.totals,
              table(
                [y.department, y.resource, y.assistant, y.attempts, y.tokens, y.units],
                report.totals.map(row => [
                  departmentLabel(row.department),
                  e(row.resource),
                  e(row.assistant ?? '—'),
                  String(row.attempts),
                  number(row.tokens),
                  number(row.units),
                ]),
                c.empty,
              ),
            ) +
            panel(
              y.raw,
              table(
                [y.at, y.correlation, y.resource, y.receipt, y.tokens, y.status],
                report.models
                  .toReversed()
                  .filter(row => !requestFilter || [row.id, row.request, row.receipt].includes(requestFilter))
                  .map(row => [
                    e(row.at),
                    e(row.request) + '<br>' + e(row.id),
                    e(row.resource),
                    e(row.receipt ?? y.unavailable),
                    number(row.tokens),
                    (row.state === 'pending' ? y.waiting : y[row.state]) + (row.duplicate ? ' · ' + y.duplicate : ''),
                  ]),
                c.empty,
              ),
            ) +
            panel(
              y.jobs,
              report.workers
                ? table(
                  [y.correlation, y.department, y.units, y.reserved, y.rate, y.status],
                  report.workers
                    .filter(row => !requestFilter || row.id === requestFilter)
                    .map(row => [
                      e(row.id),
                      departmentLabel(row.department),
                      number(row.units),
                      number(row.reserved),
                      e(row.rate ?? y.unavailable),
                      e(row.state),
                    ]),
                  c.empty,
                )
                : note(c.noJobs),
            )
        break
      }
      case 'delivery': {
        const service = resources.delivery
        if (!service) {
          content = note(y.noPackages)
          break
        }
        const state = admin ? service.managed(token, org) : undefined
        const artifacts = service.artifacts
        if (state) {
          const change = (operation: string, body: string, caption: string) =>
            act('desktop-change', hidden('operation', operation) + hidden('revision', state.revision) + body, caption)
          content = panel(
            y.packages,
            artifacts.length
              ? change(
                'publish',
                label(
                  c.version,
                  select(
                    'artifact',
                    artifacts.map(row => option(row.id, row.platform + ' · ' + row.version)).join(''),
                  ),
                ) +
                    label(
                      c.department,
                      select(
                        'department',
                        option('', y.company) + [...tree.byId.values()].map(d => option(d.id, d.path)).join(''),
                      ),
                    ) +
                    label(y.channel, select('channel', option('pilot', y.pilot) + option('stable', y.stable))) +
                    label(
                      y.zoom,
                      select(
                        'zoom',
                        [1, 1.1, 1.25, 1.5].map(n => option(String(n), String(Math.round(n * 100)) + '%')).join(''),
                      ),
                    ),
                y.publish,
              )
              : note(y.noPackages),
          )
          content +=
            panel(
              y.policies,
              table(
                [y.platform, c.version, c.department, y.channel, y.zoom, c.actions],
                state.history.toReversed().map((row) => {
                  const latest = state.history.findLast(
                    other => other.department === row.department && other.artifact.platform === row.artifact.platform,
                  )
                  const action =
                    latest === row
                      ? row.paused
                        ? y.paused
                        : change('pause', hidden('id', row.id), y.pause)
                      : row.paused
                        ? y.superseded
                        : change('rollback', hidden('id', row.id), y.restore)
                  return [
                    e(row.artifact.platform),
                    e(row.artifact.version),
                    row.department ? e(deptName(row.department)) : y.company,
                    y[row.channel],
                    String(Math.round(row.zoom * 100)) + '%',
                    action,
                  ]
                }),
                c.empty,
              ),
            ) +
            panel(
              y.receipts,
              table(
                [a.user, y.device, c.version, y.status, y.fresh],
                state.receipts.map(row => [
                  e(row.user),
                  e(row.device || '—'),
                  e(state.history.find(p => p.id === row.policy)?.artifact.version ?? y.unavailable),
                  { installed: y.installed, applied: y.applied, download: y.downloaded }[row.kind],
                  e(row.at) + (row.stale ? ' · ' + y.stale : ''),
                ]),
                c.empty,
              ),
            )
        }
        if (home)
          content += panel(
            y.download,
            table(
              [y.platform, c.version, y.channel, c.actions],
              [...new Set(artifacts.map(row => row.platform))].flatMap((target) => {
                const offer = service.offer(token, target)
                return offer
                  ? [
                    [
                      e(target),
                      e(offer.version),
                      y[offer.channel],
                      act('desktop-download', hidden('id', offer.id) + hidden('platform', target), y.download),
                    ],
                  ]
                  : []
              }),
              c.empty,
            ),
          )
        break
      }
      case 'audit': {
        const actor = form.get('actor') ?? '',
          result = form.get('result') ?? ''
        const filter =
          label(a.actor, `<input name="actor" value="${e(actor)}">`) +
          label(
            a.result,
            select(
              'result',
              (
                [
                  ['', a.all],
                  ['applied', a.applied],
                  ['denied', a.deniedPolicy],
                  ['conflict', a.stale],
                ] as const
              )
                .map(([v, name]) => option(v, name, result))
                .join(''),
            ),
          )
        content = panel(
          a.audit,
          act('console', filter, a.find) +
            act('audit-download', hidden('actor', actor) + hidden('result', result), c.auditExport) +
            log(events.filter(row => (!actor || row.actor === actor) && (!result || row.result === result))),
        )
        break
      }
      case 'operations':
        content = panel(
          c.operations,
          table(
            [c.name, c.status],
            [
              [c.identity, c.ready],
              [c.library, resources.library ? c.connected : c.unavailable],
              [c.worker, resources.jobs ? c.connected : c.unavailable],
              ...(managed ? [[c.journal, String(managed.revision)]] : []),
            ],
            c.empty,
          ),
        )
        break
      case 'account':
        content =
          panel(c.myAccount, table([a.user, a.org, c.role], [[e(self.user), e(self.org), a[self.role]]], c.empty)) +
          panel(c.risk, act('close', hidden('target', self.user) + label(a.confirm, input('confirm')), a.close))
        break
    }
  if (section === 'audit' && (!screen || screen.id === 'admin-log') && resources.departures)
    content += departureHistory(
      resources.departures.receipts(token, org),
      language,
      act,
      directory.managesCompany(token, org),
    )
  if (section === 'account' && resources.companyResources) content += employeeResources(resources.companyResources, token, language, form, act)
  if (section === 'account' && portal?.resources.length)
    content += panel(
      locale === 'zh' ? '企业发布的资源' : 'Company resources',
      portal.resources
        .map(
          r =>
            '<details><summary>' +
            e(r.name) +
            '</summary><p class="source">' +
            e(r.body) +
            '</p>' +
            (r.link
              ? '<a href="' +
                e(r.link) +
                '" target="_blank" rel="noreferrer noopener">' +
                e(new URL(r.link).host) +
                ' ↗</a>'
              : '') +
            '</details>',
        )
        .join(''),
    )
  if (section === 'account' && portal?.apps.length)
    content += panel(
      locale === 'zh' ? '企业应用' : 'Company apps',
      list(
        portal.apps.map(
          app =>
            '<a href="' +
            e(app.url) +
            '" target="_blank" rel="noreferrer noopener">' +
            e(app.name) +
            '</a><small>' +
            e(app.provider) +
            '</small>',
        ),
      ),
    )
  if (!admin && !form.has('view') && portal?.welcome)
    content = '<p class="tenant-info">' + e(portal.welcome) + '</p>' + content
  if (section === 'account' || (section === 'operations' && tenantContent === undefined))
    content += governancePanels({
      language,
      directory,
      group,
      token,
      org,
      act,
      personal: section === 'account',
      pages: extensions,
      receipt,
    })
  if (section && ['assistants', 'delivery', 'usage'].includes(section))
    content = '<div class="phase-records">' + content + '</div>'
  const viewTitle = (view: Section) =>
    view === 'delivery' ? y.delivery : view === 'access' || view === 'controls' ? x[view] : c[view]
  const title =
      screen?.[locale] ??
      (section === 'overview' && groupView
        ? c.groupOverview
        : section
          ? viewTitle(section)
          : e(extension?.title[locale] ?? '')),
    current =
      companies.length > 1
        ? post(
          'console',
          hidden('view', requested) +
              screenFields +
              label(c.company, select('org', companies.map(item => option(item.org, item.name, org)).join(''))),
          c.switch,
        )
        : e(company.name)
  const feedback =
    message === undefined
      ? ''
      : `<p class="notice ${message === 200 ? 'success' : ''}" role="${message === 200 ? 'status' : 'alert'}">${message === 200 ? c.done : message === 409 ? c.stale : message === 403 ? a.denied : message === 400 ? a.invalid : a.busy}</p>`
  const primary: Record<Section, TenantScreen | ''> = {
    overview: 'overview',
    members: 'directory',
    access: 'roles',
    assistants: 'agents',
    policy: 'models',
    controls: 'security',
    knowledge: 'knowledge',
    usage: 'ledger',
    delivery: 'downloads',
    audit: 'admin-log',
    operations: 'operations',
    account: '',
  }
  const currentId = screen?.id ?? (section === 'access' && form.get('area') === 'provision' ? 'provision' : section ? primary[section] : '')
  const permitted = (p: { view: Section; permission?: PagePermission | undefined }) =>
    tabs.includes(p.view) && allowed(p.permission ?? destinations[p.view])
  const personal = post(
    'console',
    hidden('org', self.org) + hidden('view', 'account'),
    icon('account') + e(self.user),
    'profile-button',
  )
  const navigation =
    '<nav class="tenant-nav" aria-label="' +
    c.brand +
    '">' +
    tenantNavigation(locale, currentId, permitted, (page, body, selected) =>
      post(
        'console',
        hidden('org', org) + hidden('view', page.view) + hidden('screen', page.id),
        body,
        'tenant-nav-btn',
        'data-menu-key="' + page.id + '"' + (selected ? ' aria-current="page"' : ''),
      ),
    ) +
    (!admin && tabs.includes('access') ? nav('access', x.access, section === 'access') : '') +
    extra.map(row => post('console', hidden('org', org) + hidden('view', row.id), e(row.title[locale]))).join('') +
    '</nav>'
  const help = screen?.manual
    ? '<a class="tenant-help" href="https://cloud.tencent.com/document/product/1831/' +
      String(screen.manual) +
      '" target="_blank" rel="noreferrer noopener">' +
      frame.manual +
      ' ↗</a>'
    : screen ? '<span class="tenant-extension">' + frame.privateExtension + '</span>' : ''
  const directoryLayout = section === 'members' && !!directoryState
  return `<!doctype html><html lang="${language}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · ${c.brand}</title><style>${consoleStyle}
${tenantStyle}
${memberDialogStyle}${departmentStyle}${directoryStyle}${roleStyle}${administrationStyle}${integrationStyle}${resourceStyle}</style><script type="module" src="/member-dialog.js"></script><a class="tenant-skip" href="#tenant-content">${frame.skip}</a><div class="layout tenant-layout${directoryLayout ? ' directory-layout' : ''}"><aside><div class="brand"><span class="mark" aria-hidden="true"></span>${c.brand}</div>${navigation}<details class="mobile-nav"><summary>${c.menu} · ${title}</summary>${navigation}</details><div class="railfoot"><div class="identity"><span class="avatar" aria-hidden="true">${e(self.user.slice(0, 1).toUpperCase())}</span><div>${personal}<small>${a[self.role]}</small></div></div></div></aside><div><header class="top"><div class="brand">${icon('company')}${language === 'en' ? directoryEn.console : directoryZh.console}</div><div class="identity tenant-company"><b>${e(group.mapping?.name ?? c.brand)}</b><span class="muted">/</span><div class="scope">${current}</div></div><div class="identity tenant-account"><span class="avatar" aria-hidden="true">${e(self.user.slice(0, 1).toUpperCase())}</span>${personal} <small>${a[self.role]}</small>${act('logout', '', icon('exit') + a.logout)}</div></header><main id="tenant-content" tabindex="-1" data-screen="${e(currentId)}"><div class="intro"><div class="tenant-title"><h1>${title}</h1>${help}</div>${description ? `<p>${description}</p>` : ''}</div>${feedback}${content}</main></div></div></html>`
}

/** Render the private deployment's sign-in or public account status without revealing its directory.
 * @param language Requested interface language.
 * @param sso Whether the corporate identity provider handles login.
 * @param outcome Optional status for a failed login or completed account closure.
 * @param localPasswords Enables first login and password activation for the local identity provider.
 * @param sources Enabled enterprise identity entries without credentials.
 * @returns Script-free account page.
 */
export function consoleLogin(
  language: string,
  sso: boolean,
  outcome?: number,
  localPasswords = false,
  sources: { id: string; name: string; org: string }[] = [],
): string {
  const ic = language === 'en' ? integrationEn : integrationZh
  const enterpriseMethods = sources.length ? '<h2>' + e(ic.identityMethods) + '</h2><div class="integration-actions">' + sources.map(source => '<p><a href="/identity/start/' + e(source.id) + '">' + e(source.name) + ' · ' + e(source.org) + '</a></p>').join('') + '</div>' : ''
  const x = language === 'en' ? enterpriseEn : enterpriseZh
  const mc = language === 'en' ? memberEn : memberZh
  const loginScope = localPasswords ? label(mc.companyScope, '<input name="loginOrg" autocomplete="organization">') : ''
  const c = language === 'en' ? consoleEn : consoleZh,
    a = language === 'en' ? en : zh
  const reason =
    outcome === 201
      ? x.activated
      : outcome === 200
        ? a.done
        : outcome === 401
          ? a.expired
          : outcome === 403
            ? a.denied
            : outcome === 400
              ? a.invalid
              : outcome === 409
                ? a.conflict
                : a.busy
  const form = sso
    ? `<a href="/sso?lang=${language}">${a.sso}</a>`
    : `<form method="post" action="/login">${hidden('lang', language)}${label(a.user, '<input name="user" required autocomplete="username">')}${label(a.key, '<input name="key" type="password" required autocomplete="current-password">')}${loginScope}<button class="primary">${a.login}</button></form>`
  return `<!doctype html><html lang="${language}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${a.login} · ${c.brand}</title><style>${consoleStyle}</style><main class="auth"><section class="panel"><div class="brand"><span class="mark" aria-hidden="true"></span>${c.brand}</div><h1>${c.loginTitle}</h1><p class="muted">${c.signInHint}</p>${outcome === undefined ? '' : `<p role="status" class="notice">${reason}</p>`}${form}${enterpriseMethods}${localPasswords ? `<details><summary>${x.activate}</summary><form method="post" action="/activate">${hidden('lang', language)}${label(a.user, '<input name="activationUser" required autocomplete="username">')}${label(x.passwordLabel, '<input type="password" name="temporary" autocomplete="current-password" required>')}${label(x.newPassword, '<input type="password" name="password" minlength="12" autocomplete="new-password" required>')}${loginScope}<button>${x.activate}</button></form></details>` : ''}</section></main></html>`
}
