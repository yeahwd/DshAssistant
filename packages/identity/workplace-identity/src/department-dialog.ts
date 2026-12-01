/** Native department dialogs and per-node actions for the company directory. */
import { randomUUID } from 'node:crypto'
import { escape as e } from './page.ts'
import { indexDepartments, type Department } from './departments.ts'
import { departmentZh, departmentEn } from './department-copy.ts'

/** Render creation and deletion forms bound to the displayed company revision.
 * @param language Current locale.
 * @param context Authenticated company and directory revision.
 * @returns A creation trigger, modal forms and an authenticated return form.
 */
export function departmentDialogs(
  language: string,
  context: {
    token: string
    org: string
    revision: number
    departments: readonly Department[]
    members: readonly { user: string; name: string }[]
  },
): string {
  const c = language === 'en' ? departmentEn : departmentZh
  const hidden = (name: string, value: string) => '<input type="hidden" name="' + name + '" value="' + e(value) + '">'
  const common =
    hidden('session', context.token) + hidden('org', context.org) + hidden('revision', String(context.revision))
  const options = [...indexDepartments(context.departments).byId.values()]
    .filter(row => row.depth < 9)
    .map(row => '<option value="' + row.id + '">' + e(row.path) + '</option>')
    .join('')
  const modal = (id: string, title: string, body: string, submit: string) =>
    '<dialog id="' +
    id +
    '" class="member-dialog department-dialog" data-copy="' +
    e(JSON.stringify(c)) +
    '" aria-labelledby="' +
    id +
    '-title"><header><h2 id="' +
    id +
    '-title">' +
    title +
    '</h2><button type="button" class="member-close" data-close-department title="' +
    c.close +
    '" aria-label="' +
    c.close +
    '">×</button></header><form novalidate>' +
    common +
    hidden('requestId', randomUUID()) +
    '<div class="member-dialog-body"><p class="member-notice" role="alert" tabindex="-1" hidden></p>' +
    body +
    '<button type="button" data-refresh-directory hidden>' +
    c.refresh +
    '</button></div><footer><button type="button" data-close-department>' +
    c.cancel +
    '</button><button type="submit" class="primary">' +
    submit +
    '</button></footer></form></dialog>'
  return (
    '<button type="button" class="department-create" data-create-department data-parent="" aria-haspopup="dialog"><span aria-hidden="true">＋</span> ' +
    c.create +
    '</button>' +
    modal(
      'department-create',
      c.create,
      hidden('action', 'department') +
        '<div class="member-field"><label for="department-name">' +
        c.name +
        ' <span class="required" aria-hidden="true">*</span></label><div><input id="department-name" name="name" required maxlength="120" aria-describedby="department-create-error"></div></div><div class="member-field"><label for="department-parent">' +
        c.parent +
        '</label><select id="department-parent" name="parentId"><option value="">' +
        c.root +
        '</option>' +
        options +
        '</select></div>',
      c.create,
    ) +
    modal(
      'department-edit',
      c.detailTitle,
      hidden('action', 'edit-department') + hidden('id', '') +
      '<dl data-department-facts></dl><fieldset data-department-edit-fields hidden><div class="member-field"><label for="department-edit-name">' + c.name + '</label><input id="department-edit-name" name="name" maxlength="120" required></div><div class="member-field"><label for="department-edit-parent">' + c.parent + '</label><select id="department-edit-parent" name="parentId"><option value="">' + c.root + '</option>' + options + '</select></div><div class="member-field"><label for="department-edit-leader">' + c.leader + '</label><select id="department-edit-leader" name="leader"><option value="">' + c.noLeader + '</option>' + context.members.map(m => '<option value="' + e(m.user) + '">' + e(m.name) + '</option>').join('') + '</select></div></fieldset><span hidden data-departments="' + e(JSON.stringify(context.departments)) + '"></span>',
      c.save,
    ).replace('class="member-dialog department-dialog"', 'class="member-dialog department-dialog member-drawer"')
      .replace('<footer>', '<footer><button type="button" class="primary" data-edit-department>' + c.edit + '</button>') +
    modal(
      'department-delete',
      c.remove,
      hidden('action', 'delete-department') +
        hidden('id', '') +
        '<p class="department-delete-name"></p><p class="member-help">' +
        c.removeHint +
        '</p>',
      c.confirm,
    ) +
    '<form id="department-return" action="/console" method="post" hidden>' +
    hidden('session', context.token) +
    hidden('org', context.org) +
    hidden('lang', language) +
    hidden('view', 'members') +
    hidden('screen', 'directory') +
    hidden('departmentFilter', '') +
    hidden('departmentReceipt', '') +
    '</form>'
  )
}

/** Render a top-layer action popup next to one department node.
 * @param language Current locale.
 * @param department Current node.
 * @returns Accessible action trigger and popup with creation, details and deletion controls.
 */
export function departmentActions(language: string, department: Department): string {
  const c = language === 'en' ? departmentEn : departmentZh,
    id = 'department-actions-' + department.id
  return (
    '<button type="button" class="department-action-trigger" popovertarget="' +
    id +
    '" aria-label="' +
    c.actions +
    ' · ' +
    e(department.name) +
    '" title="' +
    c.actions +
    '">⋯</button>' +
    '<div id="' +
    id +
    '" class="department-action-popup" popover="auto"><button type="button" data-create-department data-parent="' +
    department.id +
    '">' +
    c.addChild +
    '</button>' +
    '<button type="button" data-department-details="' + department.id + '">' + c.details + '</button>' +
    '<button type="button" class="department-delete-action" data-delete-department="' +
    department.id +
    '" data-name="' +
    e(department.name) +
    '">' +
    c.remove +
    '</button></div>'
  )
}

/** Responsive department controls; action popups use the browser top layer to avoid tree clipping. */
export const departmentStyle = `
.dept-row{display:flex;align-items:center;margin-inline-start:24px;gap:2px}.dept-row>form{flex:1;min-width:0}.department-action-trigger{border:0;background:transparent;padding:4px;width:28px;height:32px;flex-shrink:0;color:var(--muted);font-size:20px}.department-action-trigger:hover{background:var(--tint);color:var(--accent)}.department-action-popup{position:fixed;margin:0;inset:auto;width:170px;padding:6px;background:var(--surface);border:1px solid var(--line);border-radius:6px;color:var(--ink);box-shadow:0 6px 24px #0002}.department-action-popup button{display:block;text-align:start;width:100%;font-size:13px;padding:9px;border:0;background:transparent;border-radius:4px}.department-action-popup form{margin:0}.department-action-popup button:hover{background:var(--tint)}.department-action-popup .department-delete-action{color:var(--bad)}.department-create{width:100%;margin:0 0 12px;color:var(--accent);border-color:var(--line);background:var(--surface)}.department-dialog{width:520px}#department-edit dl{display:grid;grid-template-columns:100px minmax(0,1fr);gap:28px 16px;margin:8px 0}#department-edit dt{font-size:13px}#department-edit dd{margin:0;overflow-wrap:anywhere;font-size:13px}#department-edit [data-edit-department]{margin-inline-end:auto}.department-dialog .member-dialog-body{padding-top:8px}.department-dialog .member-notice{margin-top:16px}.department-dialog .member-help{margin:12px 0}.department-dialog .department-delete-name{font-weight:500;overflow-wrap:anywhere}.department-dialog .member-field{grid-template-columns:90px minmax(0,1fr)}.department-direct-filter{display:flex;align-items:center;gap:8px;margin-inline-start:auto;font-size:13px;color:var(--muted)}.department-direct-filter select{padding:5px;min-height:32px}.directory-filter{display:flex;gap:12px;align-items:end;flex-wrap:wrap}.directory-filter>form:first-child{flex:1}.directory-total{text-align:end;font-size:13px;color:var(--muted);margin:16px 0 0}.department-facts{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:24px;margin:16px 0}.department-facts>div{min-width:0}.department-facts dt{font-size:13px;color:var(--muted);margin-bottom:6px}.department-facts dd{margin:0;font-size:15px;overflow-wrap:anywhere}.department-facts .department-number{font-size:24px;font-variant-numeric:tabular-nums}.department-detail-head{display:flex;justify-content:space-between;align-items:center;gap:16px}.department-detail-head h2{margin:0}.department-manage>summary{cursor:pointer;color:var(--muted);padding:8px 0;font-size:13px}.department-manage .columns{margin-top:8px}.department-child-list{display:grid;gap:8px}.department-child-list>form button{width:100%;text-align:start;padding:10px;border:1px solid var(--line);border-radius:6px;background:var(--surface);color:var(--accent)}
@media(max-width:650px){.department-direct-filter{margin-inline-start:0}.department-facts{grid-template-columns:1fr 1fr;gap:16px}.department-facts>div:first-child{grid-column:1/-1}.department-dialog .member-field{grid-template-columns:76px minmax(0,1fr)}}
`
