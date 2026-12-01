/** Progressive role editor; authorization and atomic writes remain on the server. */
export const roleScript = String.raw`
;(() => {
  const root = document.querySelector('[data-role-page]');
  if (!root) return;
  const state = JSON.parse(root.dataset.state), c = state.copy;
  const one = (s, el = root) => el.querySelector(s);
  const all = (s, el = root) => [...el.querySelectorAll(s)];
  const workspace = one('[data-role-workspace]'), wizard = one('[data-role-wizard]');
  const form = one('[data-role-form]'), assignment = one('[data-role-assignment]');
  const confirm = one('[data-role-confirm]'), drawer = one('[data-role-drawer]');
  const selected = state.definitions.find(r => r.id === state.selected);
  const labels = Object.fromEntries(state.permissions.map(p=>[p.id,p.module[state.language==='en'?'en':'zh']+' · '+p.title[state.language==='en'?'en':'zh']]));
  let editing, parent, step = 0, previousFocus, pendingCommand, busy = false, scopeUser;
  let retry;
  const escape = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  const notice = (el, message) => { const p = one('[data-role-error]', el); p.hidden = !message; p.textContent = message; if (message) { p.tabIndex = -1; p.focus(); } };
  const showDialog = dialog => { notice(dialog, ''); dialog.showModal(); };
  const navigate = id => {
    const f = document.createElement('form'); f.method = 'post'; f.action = '/console';
    Object.entries({ session: state.token, lang: state.language, org: state.org, view: 'access', screen: 'roles', selectedRole: id }).forEach(([name, value]) => { const input = document.createElement('input'); input.type = 'hidden'; input.name = name; input.value = value; f.append(input); });
    document.body.append(f); f.submit();
  };
  const save = async (command, el) => {
    if (busy) return;
    notice(el, ''); busy = true;
    const controls = all('button,input,select,textarea', el).map(e => [e, e.disabled]);
    controls.forEach(([e]) => { e.disabled = true; }); el.setAttribute('aria-busy', 'true');
    const submit = one('[type=submit]', el), caption = submit?.textContent;
    if (submit) submit.textContent = c.saving;
    const serialized = JSON.stringify(command);
    if (!retry || retry.command !== serialized) retry = { command: serialized, id: crypto.randomUUID() };
    try {
      const response = await fetch('/api/role-change', { method: 'POST', headers: { authorization: 'Bearer ' + state.token, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ org: state.org, payload: JSON.stringify({ revision: state.revision, requestId: retry.id, command }) }) });
      const result = await response.json();
      if (!response.ok) { notice(el, result.reason === 'scope' ? c.scopeError : c[result.reason] || (response.status === 403 ? c.denied : c.failure)); return; }
      navigate(command.operation === 'delete' ? '' : result.id);
    } catch (_error) { notice(el, c.failure); }
    finally { busy = false; el.removeAttribute('aria-busy'); controls.forEach(([e, disabled]) => { e.disabled = disabled; }); if (submit) submit.textContent = caption; }
  };
  const departmentPath = id => { const parts = []; let d = state.departments.find(d => d.id === id); while (d && !parts.includes(d.name)) { parts.unshift(d.name); d = state.departments.find(p => p.id === d.parentId); } return parts.join(' / ') || c.unassigned; };
  const branch = id => { const result = new Set([id]); for (let n = 0; n < state.departments.length; n++) state.departments.forEach(d => { if (result.has(d.parentId)) result.add(d.id); }); return result; };
  const picked = el => all('[data-pick-user]:checked', el).map(e => e.dataset.pickUser);
  const updatePicker = el => {
    const users = picked(el); one('[data-pick-count]', el).textContent = String(users.length);
    one('[data-picked-list]', el).innerHTML = users.map(user => { const m = state.members.find(m => m.user === user); return '<div class="role-picked"><span>' + escape(m.name) + '<small>' + escape(departmentPath(m.department)) + '</small></span><button type="button" data-unpick="' + escape(user) + '" aria-label="' + escape(c.remove + ' · ' + m.name) + '">×</button></div>'; }).join('');
    all('[data-unpick]', el).forEach(b => { b.disabled = !!scopeUser; });
  };
  const setupPicker = el => {
    const search = one('[data-pick-search]', el); let dep = '';
    const filter = () => { const query = search.value.trim().toLocaleLowerCase(), ids = dep ? branch(dep) : undefined; all('[data-pick-user]', el).forEach(input => { const m = state.members.find(m => m.user === input.dataset.pickUser), hidden = !((m.name + ' ' + m.user).toLocaleLowerCase().includes(query)) || (!!ids && !ids.has(m.department)); input.closest('label').hidden = hidden; one('[data-pick-detail="' + CSS.escape(m.user) + '"]', el).hidden = hidden; }); };
    search.addEventListener('input', filter);
    all('[data-pick-department]', el).forEach(b => b.addEventListener('click', () => { dep = b.dataset.pickDepartment; filter(); all('[data-pick-department]', el).forEach(e => e.setAttribute('aria-pressed', String(e === b))); }));
    el.addEventListener('change', event => { if (event.target.matches('[data-pick-user]')) updatePicker(el); if (event.target.name === 'managementScope') one('[data-scope-departments]', el).hidden = event.target.value !== 'departments'; });
    el.addEventListener('click', event => { const unpick = event.target.closest('[data-unpick]'); if (unpick) { one('[data-pick-user="' + CSS.escape(unpick.dataset.unpick) + '"]', el).checked = false; updatePicker(el); } if (event.target.closest('[data-clear-picked]') && !scopeUser) { all('[data-pick-user]', el).forEach(e => { e.checked = false; }); updatePicker(el); } });
    return () => { dep = ''; search.value = ''; filter(); all('[data-pick-department]', el).forEach(e => e.removeAttribute('aria-pressed')); };
  };
  const resetWizardPicker = setupPicker(one('[data-step="2"]'));
  const resetAssignmentPicker = setupPicker(assignment);
  const setScope = (el, scope) => { all('[name=managementScope]', el).forEach(r => { r.checked = r.value === scope.kind; }); all('[data-scope-department]', el).forEach(e => { e.checked = scope.kind === 'departments' && scope.departments.includes(e.dataset.scopeDepartment); }); one('[data-scope-departments]', el).hidden = scope.kind !== 'departments'; };
  const scope = el => { const kind = one('[name=managementScope]:checked', el).value; const departments = all('[data-scope-department]:checked', el).map(e => e.dataset.scopeDepartment); return kind === 'departments' ? { kind, departments } : { kind }; };
  const validScope = el => { const value = scope(el); if (value.kind === 'departments' && !value.departments.length) { notice(el, c.chooseDepartment); return false; } return true; };
  const permissions = () => all('[data-permission]:checked', form).map(e => e.dataset.permission);
  const updatePermissions = () => {
    const permitted = parent ? state.definitions.find(r => r.id === parent).permissions : Object.keys(labels);
    let active = new Set(permissions());
    for (let n = 0; n < Object.keys(labels).length; n++) for (const p of [...active]) if (state.dependencies[p]) active.add(state.dependencies[p]);
    const required = new Set([...active].flatMap(p => state.dependencies[p] ? [state.dependencies[p]] : []));
    all('[data-permission]', form).forEach(e => { const key = e.dataset.permission; e.checked = permitted.includes(key) && active.has(key); e.disabled = !permitted.includes(key) || required.has(key); e.closest('label').title = required.has(key) ? c.dependency : !permitted.includes(key) ? c.inherited : ''; });
    one('[data-permission-count]').textContent=permissions().length;
  };
  const showStep = n => {
    step = n; all('[data-step]', form).forEach(e => { e.hidden = Number(e.dataset.step) !== n; });
    all('[data-step-label]').forEach(e => { e.setAttribute('aria-current', Number(e.dataset.stepLabel) === n ? 'step' : 'false'); e.classList.toggle('is-complete', Number(e.dataset.stepLabel) < n); e.hidden = !!editing && e.dataset.stepLabel === '2'; });
    one('[data-role-back]').hidden = n === 0; one('[data-role-next]').hidden = n === (editing ? 1 : 2); one('[data-role-save]').hidden = n !== (editing ? 1 : 2);
    notice(form, ''); const focus = one('[data-step="' + n + '"] input:not(:disabled)', form); focus?.focus();
  };
  const openEditor = (id, parentId) => {
    if (drawer.open) drawer.close(); all('[popover]').forEach(e => { if (e.matches(':popover-open')) e.hidePopover(); });
    previousFocus = document.activeElement; editing = id ? state.definitions.find(r => r.id === id) : undefined; parent = editing?.parent || parentId || undefined; retry = undefined; scopeUser = undefined;
    form.reset(); resetWizardPicker(); one('[name=roleName]', form).value = editing?.name || ''; one('[name=description]', form).value = editing?.description || ''; one('[name=distribute]', form).checked = editing?.distribute || false;
    one('[data-description-count]').textContent = String((editing?.description || '').length) + '/80';
    all('[data-permission]', form).forEach(e => { e.disabled = false; e.checked = !!editing?.permissions.includes(e.dataset.permission); });
    one('[data-parent-name]').textContent = c.parent + '：' + (parent ? state.definitions.find(r => r.id === parent).name : c.root);
    one('[data-editor-title]').textContent = editing ? c.edit : c.add; updatePermissions(); updatePicker(one('[data-step="2"]')); setScope(form, { kind: state.superadmin ? 'all' : 'own' });
    workspace.hidden = true; wizard.hidden = false; showStep(0);
  };
  const cancelEditor = () => { if (busy) return; wizard.hidden = true; workspace.hidden = false; previousFocus?.focus(); };
  all('[data-cancel-role]').forEach(b => b.addEventListener('click', cancelEditor));
  one('[data-role-next]').addEventListener('click', () => { if (step === 0 && !one('[name=roleName]', form).reportValidity()) return; showStep(step + 1); });
  one('[data-role-back]').addEventListener('click', () => showStep(step - 1));
  one('[name=description]', form).addEventListener('input', event => { one('[data-description-count]').textContent = String(event.target.value.length) + '/80'; });
  form.addEventListener('change', event => { if (event.target.matches('[data-permission]')) updatePermissions(); });
  form.addEventListener('submit', event => { event.preventDefault(); if (step !== (editing ? 1 : 2)) { one('[data-role-next]').click(); return; } if (!validScope(form)) return; save({ operation: 'save', ...(editing ? { id: editing.id } : {}), ...(parent ? { parent } : {}), name: one('[name=roleName]', form).value.trim(), description: one('[name=description]', form).value.trim(), distribute: one('[name=distribute]', form).checked, permissions: permissions(), users: editing ? [] : picked(form), scope: scope(form) }, form); });
  root.addEventListener('click', event => {
    const newRole = event.target.closest('[data-new-role]'), editRole = event.target.closest('[data-edit-role]');
    if (newRole) openEditor(undefined, newRole.dataset.newRole);
    if (editRole) openEditor(editRole.dataset.editRole);
    if (event.target.closest('[data-close-dialog]') && !busy) event.target.closest('dialog').close();
    if (event.target.closest('[data-view-role]')) {
      const container=one('[data-drawer-permissions]');container.replaceChildren();
      const nav=document.createElement('div');nav.className='a1-tabs';nav.setAttribute('role','tablist');container.append(nav);
      ['platform','extension'].forEach((category,index)=>{const button=document.createElement('button');button.type='button';button.textContent=c[category];button.setAttribute('role','tab');button.setAttribute('aria-selected',String(index===0));nav.append(button);const panel=document.createElement('div');panel.hidden=index!==0;container.append(panel);const entries=state.permissions.filter(p=>(p.category==='extension')===(category==='extension'));[...new Set(entries.map(p=>p.module.id))].forEach(id=>{const group=document.createElement('details');group.open=true;const summary=document.createElement('summary');summary.textContent=entries.find(p=>p.module.id===id).module[state.language==='en'?'en':'zh'];group.append(summary);entries.filter(p=>p.module.id===id).forEach(p=>{const label=document.createElement('label');label.className='role-check';const input=document.createElement('input');input.type='checkbox';input.disabled=true;input.checked=selected.permissions.includes(p.id);label.append(input,document.createTextNode(p.title[state.language==='en'?'en':'zh']));group.append(label);});panel.append(group);});if(!entries.length)panel.textContent=c.privateEdition;button.addEventListener('click',()=>{[...container.children].filter(n=>n!==nav).forEach(n=>n.hidden=n!==panel);nav.querySelectorAll('button').forEach(b=>b.setAttribute('aria-selected',String(b===button)));});});
      drawer.showModal();
    }
    const editScope = event.target.closest('[data-edit-scope]');
    if (event.target.closest('[data-add-role-members]') || editScope) {
      retry = undefined; scopeUser = editScope?.dataset.editScope; one('[data-assignment-title]').textContent = scopeUser ? c.editMember : c.addMember;
      one('[data-assignment-form]').reset(); resetAssignmentPicker();
      all('[data-pick-user]', assignment).forEach(e => { e.checked = e.dataset.pickUser === scopeUser; e.disabled = !!scopeUser; });
      one('[data-clear-picked]', assignment).disabled = !!scopeUser;
      const existing = scopeUser && state.bindings.find(b => b.role === state.selected && b.user === scopeUser);
      setScope(assignment, existing?.scope || { kind: state.superadmin ? 'all' : 'own' });
      all('[name=managementScope]', assignment).forEach(e => { e.disabled = selected.id === 'superadmin' && e.value !== 'all'; });
      updatePicker(assignment); showDialog(assignment);
    }
    const remove = event.target.closest('[data-remove-member]'), bulk = event.target.closest('[data-remove-selected]'), del = event.target.closest('[data-delete-role]');
    if (remove || bulk || del) {
      retry = undefined; const users = remove ? [remove.dataset.removeMember] : bulk ? all('[data-select-role-member]:checked').map(e => e.dataset.selectRoleMember) : [];
      pendingCommand = del ? { operation: 'delete', id: del.dataset.deleteRole } : { operation: 'remove', id: state.selected, users, all: false };
      one('[data-confirm-title]').textContent = del ? c.deleteTitle : c.removeTitle;
      one('[data-confirm-description]').textContent = del ? c.deleteHint : c.removeHint;
      one('[data-confirm-targets]').textContent = del ? state.definitions.find(r => r.id === del.dataset.deleteRole).name : users.map(u => state.members.find(m => m.user === u).name).join('、');
      one('[data-removal-mode]').hidden = !!del; one('[name=removeMode][value=current]').checked = true; showDialog(confirm);
    }
  });
  one('[data-assignment-form]').addEventListener('submit', event => { event.preventDefault(); const users = picked(assignment); if (!users.length) return notice(assignment, c.chooseOne); if (validScope(assignment)) save({ operation: 'assign', id: selected.id, users, scope: scope(assignment) }, assignment); });
  one('[data-confirm-form]').addEventListener('submit', event => { event.preventDefault(); const cmd = { ...pendingCommand }; if (cmd.operation === 'remove') cmd.all = one('[name=removeMode]:checked').value === 'all'; save(cmd, confirm); });
  all('dialog').forEach(d => d.addEventListener('cancel', event => { if (busy) event.preventDefault(); }));
  all('.role-menu').forEach(menu => menu.addEventListener('toggle', event => {
    if (event.newState !== 'open') return;
    const trigger = one('[popovertarget="' + CSS.escape(menu.id) + '"]');
    const box = trigger.getBoundingClientRect(), rect = menu.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(box.left, innerWidth - rect.width - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(box.bottom + 4, innerHeight - rect.height - 8)) + 'px';
  }));
  one('[data-role-search]').addEventListener('input', event => {
    const query = event.target.value.trim().toLocaleLowerCase(); all('[data-role-node]').reverse().forEach(node => { node.hidden = !node.dataset.roleNode.includes(query) && !all('[data-role-node]', node).some(child => !child.hidden); }); one('[data-no-roles]').hidden = all('[data-role-node]').some(e => !e.hidden);
  });
  const updateSelection = () => { const checks = all('[data-select-role-member]').filter(e => !e.closest('tr').hidden); const chosen = checks.filter(e => e.checked); const toggle = one('[data-select-role-all]'); toggle.checked = checks.length > 0 && chosen.length === checks.length; toggle.indeterminate = chosen.length > 0 && chosen.length < checks.length; const bulk = one('[data-remove-selected]'); if (bulk) bulk.disabled = !all('[data-select-role-member]:checked').length; };
  one('[data-select-role-all]').addEventListener('change', event => { all('[data-select-role-member]').filter(e => !e.disabled && !e.closest('tr').hidden).forEach(e => { e.checked = event.target.checked; }); updateSelection(); });
  all('[data-select-role-member]').forEach(e => e.addEventListener('change', updateSelection));
  one('[data-role-member-search]').addEventListener('input', event => { const query = event.target.value.trim().toLocaleLowerCase(); all('[data-role-member]').forEach(row => { row.hidden = !row.dataset.search.includes(query); }); one('[data-empty-role]').hidden = all('[data-role-member]').some(row => !row.hidden); updateSelection(); });
})();
`
