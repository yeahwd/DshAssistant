/** Browser controllers for the redacted identity configuration workspace. */
export const integrationScript = String.raw`
for (const root of document.querySelectorAll('[data-integration-screen]')) {
  const c = JSON.parse(root.dataset.copy), screen = root.dataset.integrationScreen;
  let state = JSON.parse(root.dataset.state), editing, step = 0, busy = false, lastFocus;
  const $ = selector => root.querySelector(selector), $$ = selector => [...root.querySelectorAll(selector)];
  const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
  const button = (action, title, id = '', extra = '') => '<button type="button" data-integration-action="' + action + '" data-id="' + esc(id) + '" ' + extra + '>' + esc(title) + '</button>';
  const tag = enabled => '<span class="integration-tag' + (enabled ? '' : ' off') + '">' + esc(enabled ? c.enabled : c.disabled) + '</span>';
  const table = (heads, rows) => '<div class="tablewrap"><table><thead><tr>' + heads.map(h => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + (rows.length ? rows.map(row => '<tr>' + row.map(cell => '<td>' + cell + '</td>').join('') + '</tr>').join('') : '<tr><td colspan="' + heads.length + '" class="integration-empty">' + esc(c.noRecords) + '</td></tr>') + '</tbody></table></div>';
  const notice = (text, error = false) => { const el = $('dialog[open] [data-dialog-status]') || $('[data-integration-status]'); el.hidden = false; el.className = 'integration-status' + (error ? ' error' : ''); el.textContent = text; el.setAttribute('role', error ? 'alert' : 'status'); if(error)el.focus(); };
  const command = async cmd => {
    const response = await fetch('/api/integrations', { method: 'POST', headers: { authorization: 'Bearer ' + root.dataset.session, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ org: root.dataset.org, payload: JSON.stringify(cmd) }) });
    const result = await response.json();
    if (!response.ok) { const error = new Error(c[result.reason] || (response.status === 409 ? c.stale : response.status === 403 ? c.forbidden : response.status === 400 ? c.invalid : c.failedHint)); error.reason = result.reason; throw error; }
    return result;
  };
  const refresh = async () => { state = await command({ action: 'snapshot' }); render(); };
  const results = (title, html) => { $('[data-result-dialog] [data-dialog-status]').hidden = true; $('[data-result-title]').textContent = title; $('[data-result-content]').innerHTML = html; lastFocus = document.activeElement; $('[data-result-dialog]').showModal(); };
  const showSecret = secret => results(c.oneTimeSecret, '<p>' + esc(c.secretHint) + '</p><input class="integration-secret" readonly value="' + esc(secret) + '" aria-label="' + esc(c.secret) + '">' + button('copy-secret', c.copy));
  const listKey = screen === 'applications' ? 'apps' : screen;
  const time = value => new Date(value).toLocaleString(document.documentElement.lang === 'en' ? 'en-GB' : 'zh-CN');
  const render = () => {
    const rows = state[listKey];
    if (state.scheduleUnavailable) notice(c.scheduleUnavailable, true);
    if (screen === 'sources') {
      $('[data-integration-list]').hidden = rows.length === 0;
      $('[data-list-content]').innerHTML = rows.map(s => '<div class="integration-summary"><div><h2>' + esc(s.name) + tag(s.enabled) + '</h2><p class="integration-hint">' + [c[s.provider],s.clientId,c.member+' '+s.boundMembers,c.department+' '+s.boundDepartments].filter(Boolean).map(esc).join(' · ') + '</p></div><div class="integration-actions">' + button('edit', c.edit, s.id) + button('test-source', c.test, s.id) + button('toggle', s.enabled ? c.disable : c.enable, s.id) + button('sync', c.sync, s.id, 'class="primary"' + (s.enabled ? '' : ' disabled')) + button('remove', c.remove, s.id) + '</div></div>').join('') + '<h3>' + esc(c.history) + '</h3>' + table([c.mode, c.result, c.data, c.started, c.actor, c.operations], state.runs.map(run => [esc(c[run.mode]), '<span class="integration-tag' + (run.status === 'success' ? '' : ' off') + '">' + esc(c[run.status]) + '</span>', esc(c.department + ': ' + run.rows.filter(r => r.kind === 'department').length + ' / ' + c.member + ': ' + run.rows.filter(r => r.kind === 'member').length), esc(time(run.started)), esc(run.actor), button('run-details', c.details, run.id)]));
    } else if (screen === 'auth') {
      $('[data-integration-list]').hidden = rows.length === 0;
      $('[data-list-content]').innerHTML = table([c.name, c.description, c.status, c.updated, c.operations], rows.map(s => [esc(s.name), esc(s.description), tag(s.enabled), esc(time(s.updated)), '<div class="integration-actions">' + button('edit', c.edit, s.id) + button('toggle', s.enabled ? c.disable : c.enable, s.id) + button('remove', c.remove, s.id) + '</div>']));
    } else if (screen === 'workbenches') {
      $('[data-list-content]').innerHTML = table([c.name, c.description, c.status, c.entry, c.operations], rows.map(s => [esc(s.name), esc(s.description), tag(s.enabled), '<code>' + esc(state.origin + '/identity/workbench/' + s.id) + '</code>', button('edit', c.edit, s.id) + button('remove', c.remove, s.id)]));
    } else {
      $('[data-list-content]').innerHTML = table([c.name, 'Client ID', c.created, c.status, c.updated, c.operations], rows.map(s => [button('app-details', s.name, s.id), '<code>' + esc(s.id) + '</code>', esc(time(s.created)), tag(s.enabled), esc(time(s.updated)), button('edit', c.edit, s.id) + button('remove', c.remove, s.id)]));
    }
  };
  const mappingDefaults = () => [{target:'userId',path:'id'}, {target:'name',path:'name'}, {target:'username',path:'username'}, {target:'email',path:'email'}, {target:'phone',path:'phone'}].map(m => ({...m,transform:'string',prefix:'',suffix:''}));
  const values = (list, current) => list.map(value => '<option value="' + value + '"' + (value === current ? ' selected' : '') + '>' + esc(c[value] || value) + '</option>').join('');
  const mappingRow = (mapping, rule = false) => '<div data-map-entry><div class="integration-mapping-row"><input data-path aria-label="' + esc(c.sourceField) + '" required value="' + esc(mapping.path) + '"><span aria-hidden="true">→</span><select data-target aria-label="' + esc(c.targetField) + '">' + values(rule ? ['userId','username','email','phone'] : ['userId','name','username','email','phone','employeeNumber','position','joinedOn'], mapping.target) + '</select><select data-transform aria-label="' + esc(c.transform) + '">' + values(['string','lower','upper','trim'], mapping.transform) + '</select>' + button('remove-mapping', '×', '', 'aria-label="' + esc(c.deleteMapping) + '"') + '</div><details class="integration-map-extra"><summary>' + esc(c.transform) + '</summary><label>' + esc(c.prefix) + '<input data-prefix value="' + esc(mapping.prefix) + '"></label><label>' + esc(c.suffix) + '<input data-suffix value="' + esc(mapping.suffix) + '"></label></details></div>';
  const groupRules = rules => rules.map(group => '<div class="integration-rule-group" data-rule-group>' + group.map(row => mappingRow(row, true)).join('') + button('add-condition', c.addRule) + '</div>').join('<p>' + esc(c.or) + '</p>');
  const readMappings = container => [...container.querySelectorAll('[data-map-entry]')].map(row => ({ path: row.querySelector('[data-path]').value.trim(), target: row.querySelector('[data-target]').value, transform: row.querySelector('[data-transform]').value, prefix: row.querySelector('[data-prefix]').value, suffix: row.querySelector('[data-suffix]').value }));
  const field = (form, name) => form.elements.namedItem(name);
  const fill = (form, object) => { for (const [key, value] of Object.entries(object)) { const input = field(form, key); if (!input || !('value' in input)) continue; if (input.type === 'checkbox') input.checked = !!value; else input.value = Array.isArray(value) ? value.join('\n') : String(value ?? ''); } };
  const scalar = form => Object.fromEntries([...form.elements].filter(el => el.name && !['checkbox','radio'].includes(el.type)).map(el => [el.name, el.type === 'number' ? Number(el.value) : el.value]));
  const setStep = next => {
    step = next; const sections = $$('[data-step]');
    sections.forEach((el, i) => { el.hidden = i !== step; });
    $$('[data-step-label]').forEach((el, i) => { el.classList.toggle('active', i <= step); el.setAttribute('aria-current', i === step ? 'step' : 'false'); });
    $('[data-integration-action="previous"]').hidden = step === 0;
    $('[data-integration-action="next"]').hidden = step === sections.length - 1;
    $('[data-integration-action="save"]').hidden = step !== sections.length - 1;
    const enable = $('[data-integration-action="save-enable"]'); if (enable) enable.hidden = step !== sections.length - 1;
    [...$('[data-step="' + step + '"]').querySelectorAll('input,select')].find(el=>!el.closest('[hidden]'))?.focus();
  };
  const validStep = () => { for (const el of $('[data-step="' + step + '"]').querySelectorAll('input,select,textarea')) if (!el.closest('[hidden]') && !el.reportValidity()) return false; return true; };
  const back = () => { const secret=$('[name="secret"]'); if(secret)secret.value=''; if ($('[data-integration-editor]')) $('[data-integration-editor]').hidden = true; $('[data-application-detail]').hidden = true; $('[data-integration-base]').hidden = false; lastFocus?.focus(); };
  const protocolFields = provider => {
    const ldap = ['ldap','ad'].includes(provider), signed = ['jwt','saml'].includes(provider), oidc = ['oidc','entra'].includes(provider);
    const names = new Set(['name','description','clientId','authorizationEndpoint', ...(ldap ? ['secret','baseDN','filter'] : signed ? ['issuer','publicKey','clockSkewSeconds','maxAgeSeconds','callback'] : provider === 'cas' ? ['tokenEndpoint','callback'] : ['secret','tokenEndpoint','userinfoEndpoint','scope','tokenAuth','callback',...(oidc ? ['discovery','issuer','jwksUri','clockSkewSeconds'] : [])])]);
    if(provider==='cas')names.delete('clientId');
    if(['feishu','dingtalk'].includes(provider)){names.add('tenantId');names.delete('tokenAuth');}
    for(const label of $('[data-step="0"]').querySelectorAll('[data-field]')) label.hidden=!names.has(label.dataset.field);
    $('[data-integration-action="discover"]').hidden=!oidc;
    $('[data-ldap-fields]').hidden=!ldap; $('[data-ldap-fields]').open=ldap;
    $('[data-field="clientId"] span').textContent=ldap?c.bindDN:c.clientId;
  };
  const openEditor = (provider, existing) => {
    lastFocus = document.activeElement;
    const form = $('[data-config-form]'); form.reset();
    const common = { id: crypto.randomUUID(), revision: 0, provider, name: c[provider], enabled: false, clientId: '', secret: '', mapping: mappingDefaults() };
    editing = existing ? structuredClone(existing) : screen === 'sources' ? {...common, endpoint: ({feishu:'https://open.feishu.cn',dingtalk:'https://oapi.dingtalk.com',wecom:'https://qyapi.weixin.qq.com',entra:'https://graph.microsoft.com'})[provider] || '', tenantId:'', tokenEndpoint:'', rootDepartment:'', baseDN:'', filter:'(objectClass=person)', departmentFilter:'(objectClass=organizationalUnit)', deletionLimit:0, departmentDeletionLimit:0, fullIntervalMinutes:0, incrementalIntervalMinutes:0} : {...common, description:'', issuer:'', authorizationEndpoint:'', tokenEndpoint:'', userinfoEndpoint:'', jwksUri:'', publicKey:'', scope:'openid profile email phone', tokenAuth:'basic', clockSkewSeconds:30, maxAgeSeconds:300, baseDN:'', filter:'', rules:[[{target:'userId',path:'sub',transform:'string',prefix:'',suffix:''}]], unmatched:'reject', department:''};
    if(screen==='auth'){
      protocolFields(provider);
      if(!existing && ['feishu','dingtalk'].includes(provider)){
        Object.assign(editing,provider==='feishu'?{authorizationEndpoint:'https://accounts.feishu.cn/open-apis/authen/v1/authorize',tokenEndpoint:'https://accounts.feishu.cn/oauth/v3/token',userinfoEndpoint:'https://open.feishu.cn/open-apis/authen/v1/user_info',scope:'contact:user.base:readonly'}:{authorizationEndpoint:'https://login.dingtalk.com/oauth2/auth',tokenEndpoint:'https://api.dingtalk.com/v1.0/oauth2/userAccessToken',userinfoEndpoint:'https://api.dingtalk.com/v1.0/contact/users/me',scope:'openid corpid'}, {tenantId:'',tokenAuth:'post'});
      }
    }
    if(screen==='sources'){
      $('[data-field="description"]').hidden=true;
      const ldap=['ldap','ad'].includes(provider), entra=provider==='entra';
      for(const name of ['baseDN','filter','departmentFilter'])$('[data-field="'+name+'"]').hidden=!ldap;
      for(const name of ['tenantId','tokenEndpoint'])$('[data-field="'+name+'"]').hidden=!entra;
      $('[data-source-settings]').hidden=!ldap&&!entra; $('[data-source-settings]').open=ldap||entra;
      $('[data-field="clientId"] span').textContent=ldap?c.bindDN:c.clientId;
    }
    fill(form, editing); field(form,'secret').value = ''; field(form,'secret').placeholder = existing?.hasSecret ? c.secretKeep : '';
    $('[data-mapping]').innerHTML = editing.mapping.map(m => mappingRow(m)).join('');
    if ($('[data-rules]')) $('[data-rules]').innerHTML = groupRules(editing.rules);
    if ($('[data-callback]')) $('[data-callback]').textContent = state.origin + '/identity/callback/' + editing.id;
    if ($('[data-vendor-hint]')) $('[data-vendor-hint]').hidden = !['feishu','dingtalk','wecom'].includes(provider);
    $('[data-editor-title]').textContent = (existing ? c.edit : screen === 'sources' ? c.addSource : c.addAuth) + ' · ' + c[provider];
    $('[data-config-guide]').href = 'https://cloud.tencent.com/document/product/1831/' + (screen === 'sources' ? ({feishu:138251,dingtalk:138252,wecom:138253,ad:138255,entra:138256,ldap:138257,'wecom-private':138258})[provider] || 138259 : ({oidc:138266,oauth2:138268,saml:138269,jwt:138270,cas:138267})[provider] || 138265);
    $('[data-integration-base]').hidden = true; $('[data-integration-editor]').hidden = false; $('[data-integration-status]').hidden = true; setStep(0);
  };
  const sourcePayload = enabled => {
    const fields = scalar($('[data-config-form]')); const common = {id:editing.id,revision:editing.revision,provider:editing.provider,name:fields.name,enabled,clientId:fields.clientId,secret:fields.secret,mapping:readMappings($('[data-mapping]'))};
    if (screen === 'sources') return {...common,...Object.fromEntries(['endpoint','tenantId','tokenEndpoint','rootDepartment','baseDN','filter','departmentFilter','deletionLimit','departmentDeletionLimit','fullIntervalMinutes','incrementalIntervalMinutes'].map(key => [key, fields[key]]))};
    return {...common,...Object.fromEntries(['description','tenantId','issuer','authorizationEndpoint','tokenEndpoint','userinfoEndpoint','jwksUri','publicKey','scope','tokenAuth','clockSkewSeconds','maxAgeSeconds','baseDN','filter','unmatched','department'].map(key => [key, fields[key]])), rules:$$('[data-rule-group]').map(readMappings)};
  };
  const setScope = (key, value) => { const el = $('[data-scope="' + key + '"]'); el.querySelector('[data-scope-all]').checked = value.all; for (const item of el.querySelectorAll('[data-scope-user]')) item.checked = value.users.includes(item.value); for (const item of el.querySelectorAll('[data-scope-department]')) item.checked = value.departments.includes(item.value); };
  const getScope = key => { const el = $('[data-scope="' + key + '"]'); return {all:el.querySelector('[data-scope-all]').checked,users:[...el.querySelectorAll('[data-scope-user]:checked')].map(e=>e.value),departments:[...el.querySelectorAll('[data-scope-department]:checked')].map(e=>e.value)}; };
  const openModal = existing => {
    lastFocus = document.activeElement; const form = $('[data-modal-form]'); form.reset(); $('[data-edit-dialog] [data-dialog-status]').hidden = true;
    editing = existing ? structuredClone(existing) : screen === 'applications' ? {id:crypto.randomUUID(),revision:0,name:'',description:'',enabled:true,redirects:[],logoutRedirects:[],backchannelLogout:'',grants:['client_credentials'],scopes:['openid','profile','directory.read'],accessTtl:1800,idTtl:1800,refreshTtl:86400,directoryScope:{all:false,users:[],departments:[]},visibleTo:{all:false,users:[],departments:[]}} : {id:crypto.randomUUID(),revision:0,provider:'feishu',name:c.feishu,description:'',enabled:false,source:state.auth[0]?.id || '',landing:'assistants'};
    fill(form,editing);
    if (screen === 'applications') {
      $('[data-app-settings]').hidden = !existing;
      for(const input of $$('[name="grant"]')) input.checked = editing.grants.includes(input.value);
      for(const input of $$('[name="app-scope"]')) input.checked = editing.scopes.includes(input.value);
      setScope('directoryScope',editing.directoryScope); setScope('visibleTo',editing.visibleTo);
    }
    $('[data-modal-title]').textContent = existing ? c.edit : screen === 'applications' ? c.addApp : c.addBench;
    $('[data-edit-dialog]').classList.toggle('wide',screen === 'applications' && !!existing); $('[data-edit-dialog]').showModal(); field(form,'name').focus();
  };
  const appDetail = id => {
    const app = state.apps.find(a=>a.id === id); if(!app) return back();
    const base = state.origin + '/open/oidc';
    const endpointRows = [[c.discovery,base+'/.well-known/openid-configuration'],[c.issuer,base],[c.appTokenEndpoint,base+'/token'],[c.userinfoEndpoint,base+'/me'],[c.appAuthorizationEndpoint,base+'/auth'],[c.jwksUri,base+'/jwks']];
    $('[data-integration-base]').hidden = true; const detail = $('[data-application-detail]'); detail.hidden = false;
    detail.innerHTML = '<div class="integration-toolbar">' + button('back',c.back) + '<a href="/open/docs" target="_blank" rel="noreferrer">'+esc(c.apiDocs)+'</a></div><section class="panel"><div class="integration-summary"><div><h2>'+esc(app.name)+tag(app.enabled)+'</h2><p>'+esc(app.description)+'</p><code>Client ID: '+esc(app.id)+'</code><p>Client Secret: ••••••••</p></div><div class="integration-actions">'+button('edit',c.edit,app.id)+button('rotate',c.rotate,app.id)+button('remove',c.remove,app.id)+'</div></div></section><section class="panel"><div class="integration-detail-section"><h2>'+esc(c.endpoints)+'</h2><div class="integration-endpoints">'+endpointRows.map(([title,url])=>'<div><b>'+esc(title)+'</b><code>'+esc(url)+'</code></div>').join('')+'</div></div><div class="integration-detail-section"><div class="integration-toolbar"><h2>'+esc(c.authSettings)+'</h2>'+button('edit',c.edit,app.id)+'</div>'+table([c.name,c.configValue],[[c.redirects,esc(app.redirects.join('\n') || '—')],[c.logoutRedirects,esc(app.logoutRedirects.join('\n') || '—')],[c.grants,esc(app.grants.join(', '))],[c.accessTtl,String(app.accessTtl)],[c.refreshTtl,String(app.refreshTtl)]])+'</div><div class="integration-detail-section"><h2>'+esc(c.scope)+'</h2><p>'+esc(app.scopes.join(' · '))+'</p><p>'+esc(c.directoryScope)+': '+esc(app.directoryScope.all ? c.all : c.departments+' '+app.directoryScope.departments.length+' / '+c.users+' '+app.directoryScope.users.length)+'</p><p>'+esc(c.visibleTo)+': '+esc(app.visibleTo.all ? c.all : c.departments+' '+app.visibleTo.departments.length+' / '+c.users+' '+app.visibleTo.users.length)+'</p></div></section>';
  };
  root.addEventListener('submit',event=>event.preventDefault());
  root.addEventListener('click',async event => {
    const category = event.target.closest('[data-category]');
    if(category){ for(const tab of $$('[data-category]')) tab.setAttribute('aria-pressed',String(tab===category)); for(const card of $$('[data-provider-category]')) card.hidden=card.dataset.providerCategory!==category.dataset.category; return; }
    const trigger=event.target.closest('[data-integration-action]'); if(!trigger || busy) return;
    const action=trigger.dataset.integrationAction,id=trigger.dataset.id,row=state[listKey]?.find(r=>r.id===id);
    if(action==='new'){ if(screen==='sources'||screen==='auth'){ if(!trigger.dataset.provider){ $('[data-cards]').scrollIntoView({block:'start'}); return; } openEditor(trigger.dataset.provider); } else openModal(); return; }
    if(action==='edit'){ if(screen==='sources'||screen==='auth') openEditor(row.provider,row); else openModal(row); return; }
    if(action==='back'){ back(); return; }
    if(action==='close-dialog'){ $('[data-edit-dialog]').close(); lastFocus?.focus(); return; }
    if(action==='close-result'){ $('[data-result-dialog]').close(); $('[data-result-content]').replaceChildren(); lastFocus?.focus(); return; }
    if(action==='next'){ if(validStep()) setStep(step+1); return; }
    if(action==='previous'){ setStep(step-1); return; }
    if(action==='add-mapping'){ $('[data-mapping]').insertAdjacentHTML('beforeend',mappingRow({target:'email',path:'email',transform:'string',prefix:'',suffix:''})); return; }
    if(action==='remove-mapping'){ trigger.closest('[data-map-entry]').remove(); return; }
    if(action==='add-condition'){ trigger.insertAdjacentHTML('beforebegin',mappingRow({target:'email',path:'email',transform:'string',prefix:'',suffix:''},true)); return; }
    if(action==='add-rule-group'){ $('[data-rules]').insertAdjacentHTML('beforeend','<p>'+esc(c.or)+'</p>'+groupRules([[{target:'email',path:'email',transform:'string',prefix:'',suffix:''}]])); return; }
    if(action==='app-details'){ appDetail(id); return; }
    if(action==='run-details'){ const run=state.runs.find(r=>r.id===id); results(c.details,'<p>'+esc(c[run.status])+' · '+esc(run.reason ? c[run.reason] || c.failedHint : '')+'</p>'+table([c.data,c.external,c.operations,c.result,c.reason],run.rows.map(r=>[esc(c[r.kind]),esc(r.external),esc(c[r.action]),esc(c[r.status]),esc(r.reason ? c[r.reason] || c.failedHint : '')]))); return; }
    if(action==='sync'){ results(c.sync,'<p>'+esc(c.scheduleHint)+'</p>'+button('sync-full',c.full,id,'class="primary"')+button('sync-incremental',c.incremental,id, row.firstFull ? '' : 'disabled')); return; }
    if(action==='copy-secret'){ try{ await navigator.clipboard.writeText($('.integration-secret').value); trigger.textContent=c.copied; }catch(_error){ trigger.textContent=c.copyingFailed; }return; }
    if(['remove','rotate'].includes(action) && !confirm(action==='rotate' ? c.rotateConfirm : screen==='sources' ? c.removeSourceConfirm : c.removeConfirm))return;
    busy=true; root.setAttribute('aria-busy','true'); const disabled=$$('button').map(el=>[el,el.disabled]); disabled.forEach(([el])=>{el.disabled=true;});
    try{
      if(action==='save'||action==='save-enable'){
        if(!validStep())return; const result=await command({action:screen==='sources'?'save-source':'save-auth',payload:sourcePayload((screen==='sources' && editing.revision===0)||action==='save-enable'||!!editing.enabled)}); await refresh(); back(); notice(c.saved); if(result.secret)showSecret(result.secret);
      }else if(action==='modal-save'){
        const form=$('[data-modal-form]');
        for(const el of form.querySelectorAll('input,select,textarea')) if(!el.closest('[hidden]') && !el.reportValidity())return;
        const fields=scalar(form); let payload;
        if(screen==='applications'){
          payload={id:editing.id,revision:editing.revision,name:fields.name,description:fields.description,enabled:field(form,'enabled').checked,redirects:fields.redirects.split('\n').map(s=>s.trim()).filter(Boolean),logoutRedirects:fields.logoutRedirects.split('\n').map(s=>s.trim()).filter(Boolean),backchannelLogout:fields.backchannelLogout,grants:$$('[name="grant"]:checked').map(e=>e.value),scopes:$$('[name="app-scope"]:checked').map(e=>e.value),accessTtl:fields.accessTtl,refreshTtl:fields.refreshTtl,idTtl:fields.idTtl,directoryScope:getScope('directoryScope'),visibleTo:getScope('visibleTo')};
        }else payload={...fields,id:editing.id,revision:editing.revision,enabled:field(form,'enabled').checked};
        const result=await command({action:screen==='applications'?'save-app':'save-workbench',payload}); $('[data-edit-dialog]').close(); await refresh(); if(screen==='applications')appDetail(result.id); notice(c.saved); if(result.secret)showSecret(result.secret);
      }else if(action==='remove'){
        await command({action:screen==='applications'?'remove-app':screen==='workbenches'?'remove-workbench':screen==='sources'?'remove-source':'remove-auth',id,revision:row.revision}); await refresh(); back(); notice(c.saved);
      }else if(action==='rotate'){
        const result=await command({action:'rotate-app',id,revision:row.revision});await refresh();appDetail(id);showSecret(result.secret);
      }else if(action==='toggle'){
        openEditor(row.provider,row); await command({action:screen==='sources'?'save-source':'save-auth',payload:sourcePayload(!row.enabled)});await refresh();back();notice(c.saved);
      }else if(action==='sync-full'||action==='sync-incremental'){
        $('[data-result-dialog]').close();notice(c.testing);const run=await command({action:'sync',id,mode:action==='sync-full'?'full':'incremental'});await refresh();notice(c.synced,run.status!=='success');
      }else if(action==='test-source'){
        notice(c.testing);const result=await command({action:'test-source',id});results(c.test,'<pre>'+esc(JSON.stringify(result,null,2))+'</pre>');
      }else if(action==='discover'){
        const result=await command({action:'discover',payload:field($('[data-config-form]'),'discovery').value});fill($('[data-config-form]'),result);notice(c.saved);
      }else if(action==='mapping-test'){
        const result=await command({action:'mapping-test',payload:{mapping:readMappings($('[data-mapping]')),sample:JSON.parse(field($('[data-config-form]'),'sample').value)}});$('[data-mapping-result]').hidden=false;$('[data-mapping-result]').textContent=JSON.stringify(result,null,2);
      }
    }catch(error){notice(error instanceof SyntaxError ? c.invalid : error.message || c.failedHint,true);}
    finally{busy=false;root.removeAttribute('aria-busy');disabled.forEach(([el,was])=>{el.disabled=was;});}
  });
  $('[data-result-dialog]').addEventListener('close',()=>{ $('[data-result-content]').replaceChildren(); lastFocus?.focus(); });
  $('[data-edit-dialog]')?.addEventListener('close',()=>lastFocus?.focus());
  render(); if(screen==='auth')$('[data-category="preintegrated"]').click();
}
`
