/** Company-scoped add-member dialog and toolbar. */
import { randomUUID } from 'node:crypto'
import { escape as e } from './page.ts'
import { memberZh, memberEn } from './member-copy.ts'
import { indexDepartments, type Department } from './departments.ts'

/** Render a dialog with retained inputs and an accessible department picker.
 * @param locale Display language.
 * @param context Current authorization, company and selected department.
 * @returns Toolbar and modal markup using the same-origin member-dialog module.
 */
export function memberDialog(
  locale: string,
  context: { token: string; org: string; department: string; departments: readonly Department[]; canAllocate?: boolean },
): string {
  const c = locale === 'en' ? memberEn : memberZh,
    tree = indexDepartments(context.departments)
  const hidden = (name: string, value: string) => '<input type="hidden" name="' + name + '" value="' + e(value) + '">'
  const error = (key: string) =>
    '<small class="member-error" id="member-error-' + key + '" data-error="' + key + '"></small>'
  const field = (key: string, title: string, max: number, invalid: string, type = 'text', hint = '') =>
    '<div class="member-field"><label for="member-' +
    key +
    '">' +
    e(title) +
    (key === 'name' ? '<span class="required" aria-hidden="true"> *</span>' : '') +
    '</label><div><input id="member-' +
    key +
    '" name="' +
    key +
    '" type="' +
    type +
    '" maxlength="' +
    String(max) +
    '"' +
    (key === 'name' ? ' required' : '') +
    (key === 'name' || key === 'username' ? ' placeholder="' + e(key === 'name' ? c.enterName : c.enterUsername) + '"' : '') +
    ' aria-describedby="member-error-' +
    key +
    '" data-invalid="' +
    e(invalid) +
    '">' +
    (hint ? '<small>' + e(hint) + '</small>' : '') +
    error(key) +
    '</div></div>'
  const chosen = tree.byId.get(context.department)
  const options = [...tree.byId.values()]
    .filter(d => d.depth < 10)
    .map(
      d =>
        '<label class="member-department-option" style="--depth:' +
        String(d.depth) +
        '" data-path="' +
        e(d.path.toLowerCase()) +
        '"><input type="radio" name="department" value="' +
        e(d.id) +
        '"' +
        (chosen?.id === d.id ? ' checked' : '') +
        ' data-title="' +
        e(d.path) +
        '"><span>' +
        e(d.name) +
        '</span></label>',
    )
    .join('')
  const otherDepartments = '<div class="member-field"><label id="member-other-label">' + c.otherDepartments +
    '</label><div>' + hidden('otherDepartments', '') + '<details class="member-department-picker" data-other-picker><summary aria-labelledby="member-other-label member-other-title" aria-describedby="member-error-otherDepartments"><span id="member-other-title">' + c.selectDepartment + '</span></summary><div class="member-department-list"><input type="search" aria-label="' + c.searchDepartment + '" placeholder="' + c.searchDepartment + '">' + [...tree.byId.values()].map(d => '<label class="member-department-option" style="--depth:' + String(d.depth) + '" data-path="' + e(d.path.toLowerCase()) + '"><input type="checkbox" data-other-department value="' + d.id + '" data-title="' + e(d.path) + '"><span>' + e(d.name) + '</span></label>').join('') + '</div></details>' + error('otherDepartments') + '</div></div>'
  return (
    '<button type="button" class="primary member-add-trigger" data-open-member aria-haspopup="dialog"><span aria-hidden="true">＋</span> ' +
    c.add +
    '</button>' +
    '<dialog id="member-dialog" class="member-dialog member-drawer" aria-labelledby="member-dialog-title" data-copy="' +
    e(JSON.stringify(c)) +
    '">' +
    '<header><h2 id="member-dialog-title">' +
    c.add +
    '</h2><button type="button" class="member-close" data-close-member aria-label="' +
    c.close +
    '" title="' +
    c.close +
    '">×</button></header>' +
    '<form id="member-create-form" novalidate>' +
    hidden('session', context.token) +
    hidden('org', context.org) +
    hidden('requestId', randomUUID()) +
    hidden('target', '') + hidden('revision', '') +
    '<div class="member-dialog-body"><p class="member-notice" role="alert" tabindex="-1" hidden></p><button type="button" data-refresh-member hidden>' +
    c.refresh +
    '</button>' +
    '<fieldset><legend>' +
    c.basic +
    '</legend>' +
    field('name', c.name, 64, c.invalidName) +
    '<div class="member-field"><label id="member-department-label">' +
    c.department +
    '<span class="required" aria-hidden="true"> *</span></label><div><details class="member-department-picker"><summary aria-labelledby="member-department-label member-department-title" aria-describedby="member-error-department"><span id="member-department-title">' +
    e(chosen?.path ?? c.selectDepartment) +
    '</span></summary><div class="member-department-list"><input type="search" aria-label="' +
    c.searchDepartment +
    '" placeholder="' +
    c.searchDepartment +
    '">' +
    (options || '<p>' + c.noDepartments + '</p>') +
    '</div></details>' +
    error('department') + '<small data-edit-department-note hidden>' + c.departmentManaged + '</small>' +
    '</div></div>' + otherDepartments + '</fieldset>' +
    '<fieldset><legend>' +
    c.login +
    '</legend><p class="member-help">' +
    c.identityHint +
    '</p>' +
    '<div class="member-field"><label for="member-phone">' +
    c.phone +
    '</label><div><div class="member-phone"><select name="callingCode" aria-label="' +
    c.phoneRegion +
    '">' +
    ['86', '852', '853', '886', '1', '44', '81', '65']
      .map(n => '<option value="+' + n + '">+' + n + '</option>')
      .join('') +
    '</select><input type="tel" id="member-phone" name="phone" maxlength="20" autocomplete="off" aria-describedby="member-error-phone" data-invalid="' +
    e(c.invalidPhone) +
    '"></div>' +
    error('phone') +
    '</div></div>' +
    field('email', c.email, 254, c.invalidEmail, 'email') +
    field('username', c.username, 64, c.invalidUsername) +
    '</fieldset>' +
    (context.canAllocate ? '<div class="member-field"><label for="member-seat">' + c.seats + '</label><select id="member-seat" name="seat"><option value="keep">' + c.keepSeat + '</option><option value="grant">' + c.grantSeat + '</option><option value="revoke">' + c.revokeSeat + '</option></select></div>' : '') +
    '<details class="member-more"><summary>' +
    c.more +
    '<small>' +
    c.optional +
    '</small></summary><fieldset>' +
    field('userId', c.userId, 32, c.invalidUserId, 'text', c.identifierHint) +
    field('employeeNumber', c.employeeNumber, 64, c.invalidText) +
    field('position', c.position, 64, c.invalidText) +
    field('joinedOn', c.joinedOn, 10, c.invalidDate, 'date') +
    '</fieldset></details><div class="member-invitation"><label><input type="checkbox" disabled>' +
    c.invite +
    '</label><small>' +
    c.invitationUnavailable +
    '</small></div></div>' +
    '<footer><button type="button" data-close-member>' +
    c.cancel +
    '</button><button type="submit" class="primary">' +
    c.add +
    '</button></footer></form></dialog>' +
    '<form id="member-created-return" method="post" action="/console" hidden>' +
    hidden('session', context.token) +
    hidden('org', context.org) +
    hidden('lang', locale) +
    hidden('view', 'members') +
    hidden('screen', 'directory') +
    hidden('departmentFilter', context.department) +
    '</form>'
  )
}

/** Modal styles scoped to manual member creation, including narrow viewports and touch inputs. */
export const memberDialogStyle = `
.member-dialog [hidden],#member-created-return,#department-return{display:none!important}.member-add-trigger{white-space:nowrap}.member-toolbar{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:16px}.member-toolbar form{margin:0}.member-dialog{color:var(--ink);background:var(--surface);border:0;border-radius:8px;padding:0;width:600px;max-width:calc(100vw - 32px);max-height:calc(100dvh - 48px);box-shadow:0 16px 64px #0003;overflow:hidden}.member-dialog::backdrop{background:#101b2d66}
.member-dialog[open]{display:flex;flex-direction:column}.member-dialog header{display:flex;justify-content:space-between;align-items:center;padding:20px 24px;border-bottom:1px solid var(--line)}.member-dialog h2{margin:0;font-size:18px;font-weight:500}.member-close{border:0;background:none;font-size:24px;padding:0 6px;line-height:24px;color:var(--muted)}
.member-dialog form{display:flex;flex-direction:column;gap:0;min-height:0;margin:0}.member-dialog-body{overflow-y:auto;padding:24px;overscroll-behavior:contain}.member-dialog fieldset{border:0;padding:0;margin:0 0 24px;min-width:0}.member-dialog legend{padding:0;margin:0 0 16px;font-size:14px;font-weight:500}.member-field{display:grid;grid-template-columns:100px minmax(0,1fr);align-items:start;gap:16px;margin-top:16px}.member-field>label{display:block;padding-top:8px;font-size:13px}.member-field>div{min-width:0}.member-dialog input,.member-dialog select,.member-department-picker>summary{width:100%;min-width:0;height:36px;font-size:13px;border:1px solid var(--line);border-radius:4px;background:var(--surface);color:var(--ink);padding:6px 10px}.member-dialog .required{color:#d1393b}.member-dialog .member-error{display:block;color:#c93c3c;font-size:12px;margin-top:5px;min-height:0}.member-error:empty{display:none}.member-dialog [aria-invalid=true]{border-color:#c93c3c}.member-field small,.member-help,.member-invitation small{display:block;font-size:12px;color:var(--muted);margin-top:5px}.member-help{margin:-8px 0 16px 116px}.member-phone{display:flex;gap:8px}.member-phone select{width:86px;flex-shrink:0}.member-more summary{cursor:pointer;display:flex;gap:8px;align-items:center;color:var(--accent);font-size:13px}.member-more summary::before{content:'▸'}.member-more[open] summary::before{content:'▾'}.member-more summary small{color:var(--muted)}.member-more{margin:22px 0}.member-dialog select[multiple]{height:100px}.member-more fieldset{margin:16px 0 0}
.member-department-picker>summary{cursor:pointer;list-style:none;position:relative;height:auto;min-height:36px;overflow-wrap:anywhere;padding-right:28px}.member-department-picker>summary:after{content:'⌄';position:absolute;right:10px;top:5px}.member-department-picker>summary::-webkit-details-marker{display:none}.member-department-list{border:1px solid var(--line);padding:8px;max-height:210px;overflow:auto;margin-top:4px;border-radius:4px}.member-department-option{display:flex;align-items:center;gap:8px;padding:7px 5px 7px calc(5px + var(--depth)*14px);cursor:pointer;font-size:13px}.member-department-option input{width:14px;height:14px;accent-color:var(--accent);flex-shrink:0}.member-department-option span{overflow-wrap:anywhere}.member-department-option:has(:checked){color:var(--accent);background:var(--tint)}.member-department-option[hidden]{display:none}.member-dialog footer{border-top:1px solid var(--line);padding:16px 24px;display:flex;justify-content:flex-end;gap:10px;background:var(--surface)}.member-dialog footer button{min-width:70px;font-weight:400}.member-invitation label{display:flex;gap:8px;align-items:center;color:var(--muted)}.member-invitation input{width:14px;height:14px}.member-invitation small{margin-left:22px}.member-notice{font-size:13px;padding:10px;background:var(--soft);border-radius:4px;margin:0 0 16px}.member-dialog button:disabled{opacity:.55;cursor:wait}.member-dialog :focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media(max-width:650px){.member-dialog{max-width:calc(100vw - 20px);max-height:calc(100dvh - 24px)}.member-dialog header,.member-dialog footer{padding:16px}.member-dialog-body{padding:18px 16px}.member-field{grid-template-columns:76px minmax(0,1fr);gap:10px}.member-help{margin-left:86px}.member-dialog fieldset{margin-bottom:20px}}
@media(pointer:coarse){.member-dialog input,.member-dialog select{font-size:16px}}
@media(prefers-color-scheme:dark){.member-dialog .member-error,.member-dialog .required{color:#ff9292}.member-dialog [aria-invalid=true]{border-color:#ff9292}}
`
