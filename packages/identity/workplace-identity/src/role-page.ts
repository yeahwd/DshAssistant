/** Role tree, member workspace and the three-step role editor. */
import assert from 'node:assert/strict'
import { escape as e } from './page.ts'
import { CompanyRoles } from './roles.ts'
import type { Directory } from './access.ts'
import type { GroupOffice } from './group.ts'
import { roleZh, roleEn } from './role-copy.ts'
import { indexDepartments } from './departments.ts'
import { departmentTreeItems } from './console-departments.ts'
import { consoleIcon } from './console-icons.ts'

/** Render the company role workspace with its authorized member picker.
 * @param language Display locale.
 * @param directory Live identity service.
 * @param group Company department registry.
 * @param token Login session.
 * @param org Selected company.
 * @param selected Requested role identifier.
 * @returns Escaped markup and localized editor data.
 */
export function rolePage(language: string, directory: Directory, group: GroupOffice, token: string, org: string, selected: string): string {
  const c = language === 'en' ? roleEn : roleZh
  const data = new CompanyRoles(directory, group).snapshot(token, org)
  const builtIn = { id: 'superadmin', parent: undefined, name: c.superadmin, description: c.superDescription, permissions: data.permissions.map(p => p.id), distribute: true, editable: false, addChild: false }
  const definitions = [...(data.superadmin ? [builtIn] : []), ...data.definitions]
  const chosen = definitions.find(r => r.id === selected) ?? definitions[0]
  if (!chosen) return '<p class="tenant-info">' + c.noRoles + '</p>'
  const tree = indexDepartments(data.departments)
  const department = (id: string) => tree.byId.get(id)?.path ?? c.unassigned
  const button = (label: string, attr: string, css = '') => '<button type="button" class="' + css + '" ' + attr + '>' + label + '</button>'
  const check = (label: string, attr: string) => '<label class="role-check"><input type="checkbox" ' + attr + '><span>' + e(label) + '</span></label>'
  const picker = () => '<div class="role-picker"><section><h3>' + c.choose + '</h3><input type="search" data-pick-search placeholder="' + c.memberSearch + '" aria-label="' + c.memberSearch + '"><div class="role-picker-tree"><details open><summary>' + e(group.companies(token).find(r => r.org === org)?.name ?? org) + '</summary>' +
    '<ul>' + departmentTreeItems(tree, [], (id, name) => button(e(name), 'data-pick-department="' + e(id) + '"', 'role-text'), c.department) + '</ul>' + button(c.all, 'data-pick-department=""', 'role-text') + '</details></div><div class="role-picker-list">' +
    data.members.map(m => check(m.name, 'data-pick-user="' + e(m.user) + '" data-department="' + e(m.department) + '"') + '<small data-pick-detail="' + e(m.user) + '">' + e(department(m.department)) + '</small>').join('') + '</div></section><section><header><h3>' + c.selected + ' <span data-pick-count>0</span></h3>' + button(c.clear, 'data-clear-picked', 'role-text') + '</header><div data-picked-list></div></section></div>'
  const scopes = () => '<fieldset class="role-scopes"><legend>' + c.scope + '</legend>' +
    (['all', 'own', 'departments'] as const).map((kind, i) => '<label><input type="radio" name="managementScope" value="' + kind + '"' + (i === 0 ? ' checked' : '') + '>' + ({ all: c.all, own: c.own, departments: c.specific })[kind] + '</label>').join('') +
    '<div data-scope-departments hidden><p>' + c.chooseDepartments + '</p>' + data.departments.map(d => check(department(d.id), 'data-scope-department="' + e(d.id) + '"')).join('') + '</div><small>' + c.scopeHint + '</small></fieldset>'
  const modules = (category: string) =>
    [...new Set(data.permissions.filter(p => p.category === category).map(p => p.module.id))].map((id) => {
      const entries = data.permissions.filter(p => p.module.id === id), first = entries[0]
      assert(first)
      return '<details class="role-permission-group" open><summary>' + e(first.module[language === 'en' ? 'en' : 'zh']) + '</summary>' + entries.map(p => '<div class="role-permission-line">' + check(p.title[language === 'en' ? 'en' : 'zh'], 'data-permission="' + p.id + '"') + '<small>' + (p.scope === 'company' ? c.global : c.scoped) + '</small></div>').join('') + '</details>'
    }).join('')
  const matrix = '<div class="role-permissions"><h3>' + c.platform + ' <small>' + c.selected + ' <span data-permission-count>0</span></small></h3><div class="role-permission-columns">' + (['enterprise', 'business'] as const).map(category => '<section><h4>' + c[category] + '</h4>' + modules(category) + '</section>').join('') + '</div><p class="role-muted">' + c.dependency + '</p><details class="role-extension"><summary>' + c.extension + '</summary>' + (modules('extension') || '<p>' + c.privateEdition + '</p>') + '</details></div>'
  const members = chosen.id === 'superadmin'
    ? data.members.filter(m => m.role === 'admin').map(m => ({ ...m, scope: { kind: 'all' as const } }))
    : data.bindings.filter(b => b.role === chosen.id).flatMap((b) => {
      const m = data.members.find(r => r.user === b.user)
      return m ? [{ ...m, scope: b.scope }] : []
    })
  const canEditMembers = data.superadmin || ('editable' in chosen && chosen.editable)
  const scopeLabel = (scope: typeof members[number]['scope']) => scope.kind === 'all' ? c.all : scope.kind === 'own' ? c.own : scope.departments.map(department).join('、')
  const renderTree = (parent?: string): string => definitions.filter(r => ('parent' in r ? r.parent : undefined) === parent).map(r => '<li data-role-node="' + e(r.name.toLocaleLowerCase()) + '"><div class="role-tree-row">' +
    '<form method="post" action="/console"><input type="hidden" name="session" value="' + e(token) + '"><input type="hidden" name="lang" value="' + e(language) + '"><input type="hidden" name="org" value="' + e(org) + '"><input type="hidden" name="view" value="access"><input type="hidden" name="screen" value="roles"><input type="hidden" name="selectedRole" value="' + e(r.id) + '"><button' + (r.id === chosen.id ? ' aria-current="true"' : '') + ' title="' + e(r.name) + '"><span class="role-node-icon" aria-hidden="true">' + consoleIcon('role') + '</span><span>' + e(r.name) + '</span></button></form>' +
    (r.editable || r.addChild ? button('···', 'popovertarget="role-menu-' + e(r.id) + '" aria-label="' + c.more + ' · ' + e(r.name) + '"', 'role-more') + '<div class="role-menu" id="role-menu-' + e(r.id) + '" popover="auto">' + (r.addChild ? button(c.addChild, 'data-new-role="' + e(r.id) + '"') : '') + (r.editable ? button(c.edit, 'data-edit-role="' + e(r.id) + '"') + button(c.delete, 'data-delete-role="' + e(r.id) + '"') : '') + '</div>' : '') + '</div>' + (definitions.some(child => 'parent' in child && child.parent === r.id) ? '<ul>' + renderTree(r.id) + '</ul>' : '') + '</li>').join('')
  // A delegated administrator's own role is the visible root even when its parent is outside the scope.
  const roots = definitions.filter(r => !('parent' in r) || !r.parent || !definitions.some(d => d.id === r.parent))
  const treeMarkup = roots.map((r) => { const p = 'parent' in r ? r.parent : undefined; return p ? renderTree(p) : '' }).filter((s, i, a) => a.indexOf(s) === i).join('') + renderTree()
  return '<section class="role-page" data-role-page data-state="' + e(JSON.stringify({ ...data, definitions, selected: chosen.id, token, org, language, copy: c, dependencies: Object.fromEntries(data.permissions.filter(p => p.requires).map(p => [p.id, p.requires])) })) + '">' +
    '<div class="role-workspace" data-role-workspace><aside class="role-tree"><header><div class="role-tree-heading"><h2>' + c.treeTitle + '</h2>' + (data.superadmin ? button('+ ' + c.add, 'data-new-role=""', 'role-add') : '') + '</div><input type="search" data-role-search aria-label="' + c.roleSearch + '" placeholder="' + c.roleSearch + '"></header><ul>' + treeMarkup + '</ul><p data-no-roles hidden>' + c.noRoles + '</p></aside>' +
    '<section class="role-detail"><header class="role-detail-heading"><h2>' + e(chosen.name) + '</h2>' + button(c.view, 'data-view-role', 'role-text') + '</header><p class="role-description">' + e(chosen.description) + '</p><div class="role-toolbar"><input type="search" data-role-member-search placeholder="' + c.memberSearch + '" aria-label="' + c.memberSearch + '"><div>' + (canEditMembers ? button(c.bulk, 'data-remove-selected disabled') + button('+ ' + c.addMember, 'data-add-role-members', 'role-primary') : '') + '</div></div><div class="role-table-scroll"><table><thead><tr><th><input type="checkbox" data-select-role-all aria-label="' + c.selectAll + '"' + (canEditMembers ? '' : ' disabled') + '></th><th>' + c.name + '</th><th>' + c.department + '</th><th>' + c.scope + '</th><th>' + c.actions + '</th></tr></thead><tbody>' + members.map(m => '<tr data-role-member="' + e(m.user) + '" data-search="' + e((m.name + ' ' + m.user).toLocaleLowerCase()) + '"><td><input type="checkbox" data-select-role-member="' + e(m.user) + '" aria-label="' + c.choose + ' · ' + e(m.name) + '"' + (canEditMembers ? '' : ' disabled') + '></td><td><span class="role-avatar" aria-hidden="true">' + e(m.name.slice(0, 1)) + '</span><span>' + e(m.name) + '</span><small>' + e(m.user) + '</small></td><td>' + e(department(m.department)) + '</td><td>' + e(scopeLabel(m.scope)) + '</td><td><div class="role-actions">' + (canEditMembers ? (chosen.id !== 'superadmin' ? button(c.editMember, 'data-edit-scope="' + e(m.user) + '"', 'role-text') : '') + button(c.remove, 'data-remove-member="' + e(m.user) + '"', 'role-text') : '—') + '</div></td></tr>').join('') + '<tr data-empty-role' + (members.length ? ' hidden' : '') + '><td colspan="5">' + c.empty + '</td></tr></tbody></table></div><footer class="role-count">' + c.total + ' ' + String(members.length) + ' ' + c.people + '</footer></section></div>' +
    '<section class="role-wizard" data-role-wizard hidden><header>' + button('‹ ' + c.back, 'data-cancel-role', 'role-text') + '<h2 data-editor-title>' + c.add + '</h2></header><ol class="role-steps">' + [c.stepInfo, c.stepPermissions, c.stepMembers].map((s, n) => '<li data-step-label="' + String(n) + '"><span>' + String(n + 1) + '</span>' + s + '</li>').join('') + '</ol><form data-role-form><section data-step="0" class="role-info-fields"><label>' + c.roleName + ' <i>*</i><input name="roleName" maxlength="32" required placeholder="' + c.namePlaceholder + '"></label><label>' + c.description + '<textarea name="description" maxlength="80" rows="4" placeholder="' + c.descriptionPlaceholder + '"></textarea><small data-description-count>0/80</small></label><div class="role-distribute"><label><input type="checkbox" name="distribute" role="switch">' + c.distribute + '</label><p>' + c.distributeHint + '</p></div><p data-parent-name class="role-muted"></p></section><section data-step="1" hidden>' + matrix + '</section><section data-step="2" hidden><p class="role-muted">' + c.optional + '</p>' + picker() + scopes() + '</section><p data-role-error class="role-error" role="alert" hidden></p><footer class="role-editor-footer">' + button(c.cancel, 'data-cancel-role') + '<div>' + button(c.previous, 'data-role-back') + button(c.next, 'data-role-next', 'role-primary') + '<button type="submit" class="role-primary" data-role-save>' + c.save + '</button></div></footer></form></section>' +
    '<dialog class="role-dialog role-assignment" data-role-assignment><form data-assignment-form><header><h2 data-assignment-title>' + c.addMember + '</h2>' + button('×', 'data-close-dialog aria-label="' + c.cancel + '"', 'role-close') + '</header>' + picker() + scopes() + '<p data-role-error class="role-error" role="alert" hidden></p><footer>' + button(c.cancel, 'data-close-dialog') + '<button class="role-primary" type="submit">' + c.confirm + '</button></footer></form></dialog>' +
    '<dialog class="role-dialog role-permission-drawer" data-role-drawer><header><h2>' + e(chosen.name) + '</h2>' + button('×', 'data-close-dialog aria-label="' + c.cancel + '"', 'role-close') + '</header><p>' + e(chosen.description) + '</p><div data-drawer-permissions></div><p class="role-muted">' + c.privateEdition + '</p><footer>' + (chosen.editable ? button(c.edit, 'data-edit-role="' + e(chosen.id) + '"', 'role-primary') : button(c.confirm, 'data-close-dialog')) + '</footer></dialog>' +
    '<dialog class="role-dialog role-confirm" data-role-confirm><form data-confirm-form><header><h2 data-confirm-title></h2>' + button('×', 'data-close-dialog aria-label="' + c.cancel + '"', 'role-close') + '</header><p data-confirm-description></p><p data-confirm-targets></p><fieldset data-removal-mode><label><input type="radio" name="removeMode" value="current" checked>' + c.removeCurrent + '</label>' + (data.superadmin ? '<label><input type="radio" name="removeMode" value="all">' + c.removeAll + '</label><small>' + c.removeAllHint + '</small>' : '') + '</fieldset><p data-role-error class="role-error" role="alert" hidden></p><footer>' + button(c.cancel, 'data-close-dialog') + '<button class="role-primary" type="submit">' + c.confirm + '</button></footer></form></dialog></section>'
}
