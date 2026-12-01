/** Administrative account details, member creation, impact review and access diagnosis. */
import { escape as e, en, zh } from './page.ts'
import { enterpriseEn, enterpriseZh } from './enterprise-copy.ts'
import { memberDialog } from './member-dialog.ts'
import { memberZh, memberEn } from './member-copy.ts'
import type { EnterpriseOffice } from './enterprise.ts'
import type { Directory } from './access.ts'
import type { GroupOffice } from './group.ts'
import type { WorkplaceModels } from './models.ts'
import { departureHistory, departureLabels } from './departure-page.ts'
import { indexDepartments } from './departments.ts'

const hidden = (key: string, value: string) => `<input type="hidden" name="${e(key)}" value="${e(value)}">`
const option = (value: string, name: string, picked?: string) =>
  `<option value="${e(value)}"${value === picked ? ' selected' : ''}>${e(name)}</option>`
const label = (name: string, field: string) => `<label>${name}${field}</label>`
const panel = (name: string, body: string) => `<section class="panel"><h2>${name}</h2>${body}</section>`
const table = (headers: string[], rows: string[][]) => {
  const headings = headers.map(name => '<th scope="col">' + name + '</th>').join('')
  const entries = rows.map((row) => {
    const cells = row
      .map((value, index) => '<td data-label="' + e(headers[index] ?? '') + '"><span>' + value + '</span></td>')
      .join('')
    return '<tr>' + cells + '</tr>'
  })
  return (
    '<div class="tablewrap access-table"><table><thead><tr>' +
    headings +
    '</tr></thead><tbody>' +
    entries.join('') +
    '</tbody></table></div>'
  )
}
const select = (name: string, options: string) => `<select name="${name}" required>${options}</select>`

/** Render the identity plugin's scoped member and rights workspace.
 * @param language Requested locale.
 * @param directory Live directory.
 * @param group Department registry.
 * @param office Account administration.
 * @param models Installed model provider.
 * @param token Active session.
 * @param org Current company.
 * @param form Selected subject or proposed change.
 * @param receipt Committed audit identifier, when available.
 * @returns Authorized page content.
 */
export function accessPage(
  language: string,
  directory: Directory,
  group: GroupOffice,
  office: EnterpriseOffice,
  models: WorkplaceModels | undefined,
  token: string,
  org: string,
  form: URLSearchParams,
  receipt?: string,
): string {
  const c = language === 'en' ? enterpriseEn : enterpriseZh,
    a = language === 'en' ? en : zh
  const mc = language === 'en' ? memberEn : memberZh
  const handover = departureLabels(language),
    service = group.resources().departures
  const people = office.members(token, org),
    admin = directory.managesCompany(token, org)
  const tree = indexDepartments(group.hierarchy(org).departments)
  const base = hidden('session', token) + hidden('lang', language) + hidden('org', org) + hidden('view', 'access')
  const post = (path: string, fields: string, button: string, current = false) =>
    `<form method="post" action="/${path}">${base}${fields}<button${current ? ' aria-current="page" class="primary"' : ''}>${button}</button></form>`
  const ask = (operation: string, fields: string, button: string) =>
    post('enterprise-preview', hidden('operation', operation) + fields, button)
  const current = people.find(p => p.user === form.get('target'))
  const targets = people
    .filter(p => p.status === 'active')
    .map(p => option(p.user, p.name + ' · ' + p.user))
    .join('')
  const deps = [...tree.byId.values()]
    .map(row => option(row.id, row.path, form.get('departmentFilter') ?? ''))
    .join('')
  const chosen = current ? hidden('target', current.user) : ''
  const memberLink = (user: string, name: string) => post('console', hidden('target', user), e(name))
  const operationNames = {
    import: c.import,
    password: c.password,
    eligibility: c.eligibility,
    limit: c.limit,
    delegate: c.delegate,
    undelegate: c.undelegate,
    revoke: c.revoke,
    restore: c.restore,
    promote: c.promote,
    demote: c.demote,
  }
  const reasons = {
    available: c.none,
    inactive: c.companyOwner,
    unpublished: c.groupOwner,
    groupDenied: c.groupOwner,
    companyDenied: c.companyOwner,
    missingEligibility: c.accessOwner,
  }
  let body = receipt ? `<p role="status" class="notice success">${c.record} <code>${e(receipt)}</code></p>` : ''
  if (form.get('stage') === 'preview') {
    const result = office.preview(token, org, form),
      cmd = result.cmd
    const reviewFields = Object.entries(cmd)
      .flatMap(([key, value]) => (value === undefined ? [] : [hidden(key, value)]))
      .join('')
    const outcomes = {
      new: c.newAccount,
      skip: c.existing,
      update: c.update,
      invalid: c.invalid,
      duplicate: c.duplicate,
      inactive: c.inactiveRow,
      conflict: c.conflict,
    }
    let impact = table([c.change, c.affected], [[operationNames[cmd.operation], e('target' in cmd ? cmd.target : org)]])
    if (cmd.operation === 'import')
      impact +=
        `<p>${c.importNote}</p>` +
        table(
          ['#', c.account, c.name, c.result],
          result.rows.map(row => [String(row.line), e(row.user), e(row.name), outcomes[row.result]]),
        )
    if (cmd.operation === 'eligibility')
      impact += `<p>${result.current ? c.enabled : c.disabled} → ${cmd.decision === 'grant' ? c.enabled : c.disabled}. ${c.grantLabel}</p>`
    if (cmd.operation === 'eligibility' && current && models) {
      const after = new Map(result.modelImpact?.map(row => [row.id, row.reason]))
      impact += table(
        [c.model, c.result],
        models
          .decisions(directory, current)
          .map(row => [e(row.name), c[row.reason] + ' → ' + c[after.get(row.id) ?? row.reason]]),
      )
    }
    if (result.departure) {
      const d = result.departure
      if (d.assets.length)
        impact += table(
          [handover.assets, handover.receiver],
          d.assets.map(a => [
            e(a.name),
            e(cmd.operation === 'revoke' ? (cmd.successor ?? handover.unassigned) : handover.unassigned),
          ]),
        )
      impact +=
        table(
          [c.change, c.affected],
          [
            [c.liveSessions, String(d.sessions)],
            [c.eligibility, d.eligible ? c.enabled : c.disabled],
            [c.delegation, String(d.delegations)],
            [c.boundConnectors, d.connectors.map(e).join(', ') || c.none],
          ],
        ) + `<p>${c.lifecycleHint}</p>`
    }
    if (cmd.operation === 'limit') impact += `<p>${c.used} ${result.used} · ${c.limits} ${cmd.seats || c.unlimited}</p>`
    if (cmd.operation === 'delegate' || cmd.operation === 'undelegate')
      impact += table(
        [c.department, c.duty, c.descendants, c.expires],
        [
          [
            e(tree.byId.get(cmd.department)?.path ?? ''),
            c[cmd.duty],
            cmd.descendants === 'on' ? '✓' : '—',
            e(cmd.expires ?? '—'),
          ],
        ],
      )
    return (
      body +
      panel(
        c.result,
        impact +
          post(
            'enterprise-apply',
            reviewFields +
              (form.has('returnScreen') ? hidden('returnScreen', form.get('returnScreen') ?? '') : '') +
              hidden('review', result.review) +
              label(c.reason, '<input name="reason" required maxlength="120">') +
              (cmd.operation === 'password'
                ? label(
                  c.passwordLabel,
                  '<input name="password" type="password" minlength="12" autocomplete="new-password" required>',
                )
                : ''),
            c.confirm,
          ) +
          post(
            'console',
            chosen +
              hidden(
                'area',
                cmd.operation === 'import'
                  ? 'provision'
                  : ['limit', 'delegate', 'undelegate'].includes(cmd.operation)
                    ? 'delegation'
                    : 'rights',
              ),
            c.cancel,
          ),
      )
    )
  }
  const area = form.get('area') ?? 'rights'
  const areas = admin ? (['rights', 'provision', 'delegation'] as const) : (['rights'] as const)
  body +=
    '<div class="access-areas">' +
    areas.map(id => post('console', hidden('area', id), c[id], id === area)).join('') +
    '</div>'
  if (form.has('target') && !current) return body
  if (area === 'rights') {
    body += panel(
      c.member,
      post(
        'console',
        label(
          c.select,
          select('target', people.map(p => option(p.user, p.name + ' · ' + p.user, current?.user)).join('')),
        ),
        c.open,
      ),
    )
    if (current) {
      const dep = current.department && tree.byId.get(current.department)?.path
      body += panel(
        e(current.name),
        table(
          [c.account, c.department, c.status, c.eligibility, c.actionSource],
          [
            [
              e(current.user),
              e(dep || c.unassigned),
              a[current.status],
              current.entitled ? c.enabled : c.disabled,
              c[current.source === 'console' ? 'console' : 'provisioned'],
            ],
          ],
        ) +
          table(
            [c.reset, c.first, c.last, c.firstCall],
            [
              [
                current.pendingActivation ? c.pending : c.ready,
                e(current.firstLogin ?? c.unknown),
                e(current.lastLogin ?? c.unknown),
                e(current.firstCall ?? c.unknown),
              ],
            ],
          ),
      )
      if (current.details)
        body += panel(
          mc.basic,
          table(
            [mc.userId, mc.username, mc.phone, mc.email],
            [
              [
                e(current.details.userId),
                e(current.details.username || '—'),
                e(current.details.phone || '—'),
                e(current.details.email || '—'),
              ],
            ],
          ) +
            table(
              [mc.employeeNumber, mc.position, mc.joinedOn],
              [
                [
                  e(current.details.employeeNumber || '—'),
                  e(current.details.position || '—'),
                  e(current.details.joinedOn || '—'),
                ],
              ],
            ),
        )
      if (current.roles.length)
        body += panel(
          c.received,
          table(
            [c.department, c.duty, c.descendants, c.expires],
            current.roles.map(binding => [
              e(tree.byId.get(binding.department)?.path ?? binding.department),
              binding.actions.includes('entitle') ? c.entitle : c.inspect,
              binding.descendants ? '✓' : '—',
              e(binding.expires),
            ]),
          ),
        )
      if (models)
        body += panel(
          c.diagnosis,
          table(
            [c.model, c.cause, c.owner, c.revision],
            models
              .decisions(directory, current)
              .map(row => [
                e(row.name),
                c[row.reason],
                reasons[row.reason],
                `${row.catalogRevision} / ${row.policyRevision} / ${row.accessRevision}`,
              ]),
          ),
        )
      if (current.status === 'active' && office.allows(token, org, 'entitle', current))
        body += panel(
          c.eligibility,
          ask(
            'eligibility',
            chosen + hidden('decision', current.entitled ? 'revoke' : 'grant'),
            current.entitled ? c.remove : c.grant,
          ),
        )
      if (admin && current.status !== 'closed') {
        let actions = ''
        if (
          current.status === 'active' &&
          directory.localPasswords &&
          (current.role !== 'admin' || current.user === directory.self(token).user)
        )
          actions += ask('password', chosen, c.password)
        if (current.user !== directory.self(token).user) {
          actions +=
            current.status === 'revoked'
              ? ask('restore', chosen, c.restore)
              : ask(
                'revoke',
                chosen +
                    (service?.assets(org, current.user).length
                      ? label(
                        handover.receiver,
                        select(
                          'successor',
                          option('', handover.unassigned) +
                              people
                                .filter(p => p.status === 'active' && p.user !== current.user)
                                .map(p => option(p.user, p.name + ' · ' + p.user))
                                .join(''),
                        ),
                      )
                      : ''),
                c.revoke,
              )
          if (current.status === 'active')
            actions += current.role === 'member' ? ask('promote', chosen, c.promote) : ask('demote', chosen, c.demote)
        }
        if (actions) body += panel(c.lifecycle, actions)
      }
    }
    const firstMember = people[0]
    if (firstMember && models) {
      const modelList = models.decisions(directory, firstMember)
      if (modelList.length) {
        const selected = form.get('modelId'),
          matches = selected
            ? people.flatMap((p) => {
              const row = models.decisions(directory, p).find(item => item.id === selected)
              return row ? [[memberLink(p.user, p.name), e(p.user), c[row.reason]]] : []
            })
            : []
        body += panel(
          c.decisions,
          post(
            'console',
            label(c.model, select('modelId', modelList.map(m => option(m.id, m.name, selected ?? '')).join(''))),
            c.lookup,
          ) + (selected ? table([c.name, c.account, c.cause], matches) : ''),
        )
      }
    }
    if (admin && current && service)
      body += departureHistory(
        service.receipts(token, org).filter(r => r.user === current.user),
        language,
        post,
        true,
      )
    return body
  }
  if (!admin) return body
  if (area === 'provision' && directory.localPasswords) {
    const department = label(c.department, '<select name="department">' + option('', c.unassigned) + deps + '</select>')
    body += panel(
      c.import,
      `<p>${c.issued}</p>` +
        memberDialog(language, {
          token,
          org,
          department: form.get('departmentFilter') ?? '',
          departments: [...tree.byId.values()],
        }) +
        ask('import', label(c.rows, '<textarea name="rows" rows="4" required></textarea>') + department, c.preview),
    )
  }
  if (area !== 'delegation') return body
  const settings = office.settings(token, org)
  body += panel(
    c.limits,
    `<p>${c.used} ${settings.used} / ${settings.limit ?? c.unlimited}</p>` +
      ask(
        'limit',
        label(c.seats, `<input type="number" name="seats" min="0" max="999999999" value="${settings.limit ?? ''}">`),
        c.preview,
      ),
  )
  if (deps && targets)
    body += panel(
      c.delegate,
      ask(
        'delegate',
        label(c.select, select('target', targets)) +
          label(c.departmentScope, select('department', deps)) +
          label(c.duty, select('duty', option('inspect', c.inspect) + option('entitle', c.entitle))) +
          label(c.descendants, '<input name="descendants" type="checkbox">') +
          label(c.expires, '<input required name="expires" placeholder="2030-01-31T18:00:00+08:00">'),
        c.preview,
      ),
    )
  if (settings.delegations.length)
    body += panel(
      c.duty,
      table(
        [c.account, c.department, c.duty, c.expires, c.change],
        settings.delegations.map((row) => {
          const duty = row.actions.includes('entitle') ? 'entitle' : 'inspect'
          return [
            e(row.user),
            e(tree.byId.get(row.department)?.path ?? row.department),
            c[duty],
            e(row.expires),
            ask(
              'undelegate',
              hidden('target', row.user) + hidden('department', row.department) + hidden('duty', duty),
              c.undelegate,
            ),
          ]
        }),
      ),
    )
  return body
}
