/** Excel import/update and batch member management drawers. */
import { escape as e } from './page.ts'
import { administrationEn, administrationZh } from './administration-copy.ts'
import { directoryPicker } from './directory-picker.ts'

/** Render workbook and batch controls for the current authorized directory.
 * @param locale Display locale.
 * @param context Current company, login and authorized choices.
 * @returns Drawers and their redacted initial state.
 */
export function memberTools(
  locale: string,
  context: {
    token: string
    org: string
    departments: { id: string; name: string }[]
    members: { user: string; name: string }[]
    canWrite: boolean
    canExport: boolean
  },
): string {
  const c = locale === 'en' ? administrationEn : administrationZh
  const button = (label: string, attr: string) => '<button type="button" ' + attr + '>' + e(label) + '</button>'
  const modal = (kind: string, title: string, content: string) => '<dialog class="member-dialog member-drawer" data-member-tool="' + kind + '"><header><h2>' + title + '</h2>' + button('×', 'data-tool-close aria-label="' + c.close + '"') + '</header><div class="member-dialog-body">' + content + '<p class="a1-error" role="alert" hidden></p><section data-tool-results hidden><h3>' + c.results + '</h3><p>' + c.batchHint + '</p><div data-tool-result-list></div>' + button(c.retry, 'data-tool-retry') + (kind === 'workbook' ? button(c.failureFile, 'data-tool-failures') : '') + '</section></div><footer>' + button(c.cancel, 'data-tool-close') + button(c.save, 'data-tool-submit class="primary"') + '</footer></dialog>'
  return '<section class="a1-page" data-member-tools data-state="' + e(JSON.stringify({ ...context, copy: c })) + '">' + (context.canWrite ? modal('workbook', c.import, '<div class="a1-tabs" role="tablist">' + button(c.importTab, 'role="tab" data-workbook-tab="import" aria-selected="true"') + button(c.updateTab, 'role="tab" data-workbook-tab="update" aria-selected="false"') + '</div><p>' + c.importHint + '</p><section data-workbook-import><h3>1. ' + c.template + '</h3>' + button(c.template, 'data-workbook-template') + '</section><section data-workbook-update hidden>' + directoryPicker(locale, 'export', c.select, [], context.members, false) + (context.canExport ? button(c.downloadSelected, 'data-workbook-export') : '') + '</section><h3>2. ' + c.upload + '</h3><label class="a1-upload" data-workbook-drop>' + c.drop + '<input type="file" accept=".xlsx" data-workbook-file><span data-workbook-filename></span></label>') + modal('batch', c.batch, '<p>' + c.batchHint + '</p><label>' + c.actions + '<select data-batch-operation>' + (['move', 'enable', 'disable', 'delete'] as const).map(op => '<option value="' + op + '">' + c[op === 'delete' ? 'deleteMember' : op] + '</option>').join('') + '</select></label><label data-batch-department-label>' + c.department + '<select data-batch-department>' + context.departments.map(d => '<option value="' + d.id + '">' + e(d.name) + '</option>').join('') + '</select></label>' + directoryPicker(locale, 'batch', c.select, [], context.members, false)) : '') + '<form data-tools-return action="/console" method="post" hidden>' + Object.entries({ session: context.token, org: context.org, lang: locale, view: 'members', screen: 'directory' }).map(([k, v]) => '<input type="hidden" name="' + k + '" value="' + e(v) + '">').join('') + '</form></section>'
}
/** The file remains local until the administrator submits; exports are reauthorized on the server. */
export const memberToolsScript = `
const memberTools=document.querySelector('[data-member-tools]');
if(memberTools){
 const state=JSON.parse(memberTools.dataset.state),c=state.copy;let busy=false,trigger,changed=false;
 const download=(result,name)=>{const bytes=Uint8Array.from(atob(result.file),n=>n.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 const exportMembers=async(users)=>download(await a1Send(state,'member-workbook-export',{kind:'members',...(users?{users}:{})}),'members.xlsx');
 document.querySelectorAll('[data-export-all],[data-export-selected]').forEach(button=>button.addEventListener('click',async()=>{const users=[...document.querySelectorAll(button.hasAttribute('data-export-selected')?'[data-select-member]:checked':'[data-select-member]')].map(n=>n.value);button.disabled=true;try{await exportMembers(users);}catch(reason){const notice=document.querySelector('[data-selection-count]');notice.textContent=reason.message;}finally{button.disabled=false;}}));
 document.querySelectorAll('[data-open-member-tool]').forEach(button=>button.addEventListener('click',()=>{trigger=button;const dialog=memberTools.querySelector('[data-member-tool="'+button.dataset.openMemberTool+'"]');document.querySelectorAll('[data-directory-popup]:popover-open').forEach(p=>p.hidePopover());if(button.dataset.openMemberTool==='batch')a1SetPicker(dialog.querySelector('[data-selector=batch]'),{all:false,departments:[],users:[...document.querySelectorAll('[data-select-member]:checked')].map(n=>n.value)});dialog.showModal();}));
 memberTools.querySelectorAll('[data-member-tool]').forEach(dialog=>{
   let requestId=crypto.randomUUID(),file,results=[],operation;
   const notice=dialog.querySelector('[role=alert]'),kind=dialog.dataset.memberTool;
   const display=rows=>{results=rows;changed ||= rows.some(r=>r.ok);const list=dialog.querySelector('[data-tool-result-list]');list.replaceChildren();rows.forEach(row=>{const p=document.createElement('p'),name=row.label||state.members.find(m=>m.user===row.user)?.name||row.user,reason={'403':c.denied,'409':c.rowConflict,unconfirmed:c.rowUnconfirmed}[row.reason]||(row.reason.includes('password:')?c.rowPassword:c.invalid);p.textContent=(row.line?c.line+' '+row.line+' · ':'')+name+' · '+(row.ok?c.completed:c.failed+' ('+reason+')');list.append(p);});dialog.querySelector('[data-tool-results]').hidden=false;dialog.querySelector('[data-tool-retry]').disabled=!rows.some(r=>!r.ok);};
   const run=async(retry)=>{if(busy)return;busy=true;notice.hidden=true;dialog.querySelectorAll('button,input,select').forEach(b=>b.disabled=true);try{let result;if(kind==='workbook'){if(!file)throw Error(c.invalid);result=await a1Send(state,'member-workbook-import',{file,requestId,...(retry?{lines:results.filter(r=>!r.ok).map(r=>r.line)}:{})});}else{if(!retry)operation={operation:dialog.querySelector('[data-batch-operation]').value,department:dialog.querySelector('[data-batch-department]').value,users:a1Selection(dialog.querySelector('[data-selector=batch]')).users};result=await a1Send(state,'member-batch',{...operation,requestId,...(retry?{users:results.filter(r=>!r.ok).map(r=>r.user)}:{})});}display(retry?[...results.filter(r=>r.ok),...result.rows]:result.rows);}catch(reason){notice.textContent=reason.message;notice.hidden=false;}finally{busy=false;dialog.querySelectorAll('button,input,select').forEach(b=>b.disabled=false);dialog.querySelector('[data-tool-retry]').disabled=!results.some(r=>!r.ok);}};
   dialog.querySelector('[data-tool-submit]').addEventListener('click',()=>run(false));dialog.querySelector('[data-tool-retry]').addEventListener('click',()=>run(true));
   dialog.querySelectorAll('[data-tool-close]').forEach(button=>button.addEventListener('click',()=>{if(!busy)dialog.close();}));dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});dialog.addEventListener('close',()=>{if(changed)memberTools.querySelector('[data-tools-return]').submit();else trigger?.focus();});
   if(kind==='workbook'){
     const read=async(input)=>{if(busy)return;notice.hidden=true;if(!input?.name.toLowerCase().endsWith('.xlsx')){notice.textContent=c.invalid;notice.hidden=false;return;}const bytes=new Uint8Array(await input.arrayBuffer());let raw='';for(const b of bytes)raw+=String.fromCharCode(b);file=btoa(raw);dialog.querySelector('[data-workbook-filename]').textContent=c.fileReady+' · '+input.name;requestId=crypto.randomUUID();results=[];dialog.querySelector('[data-tool-results]').hidden=true;};
     dialog.querySelector('[data-workbook-file]').addEventListener('change',event=>read(event.target.files[0]));const drop=dialog.querySelector('[data-workbook-drop]');drop.addEventListener('dragover',event=>event.preventDefault());drop.addEventListener('drop',event=>{event.preventDefault();read(event.dataTransfer.files[0]);});
     dialog.querySelectorAll('[data-workbook-tab]').forEach(button=>button.addEventListener('click',()=>{dialog.querySelectorAll('[data-workbook-tab]').forEach(b=>b.setAttribute('aria-selected',String(b===button)));dialog.querySelector('[data-workbook-import]').hidden=button.dataset.workbookTab!=='import';dialog.querySelector('[data-workbook-update]').hidden=button.dataset.workbookTab!=='update';}));
     const exporting=async(fn)=>{try{await fn();}catch(reason){notice.textContent=reason.message;notice.hidden=false;}};
     dialog.querySelector('[data-workbook-template]').addEventListener('click',()=>exporting(async()=>download(await a1Send(state,'member-workbook-export',{kind:'template'}),'member-template.xlsx')));
     dialog.querySelector('[data-workbook-export]')?.addEventListener('click',()=>exporting(()=>exportMembers(a1Selection(dialog.querySelector('[data-selector=export]')).users)));
     dialog.querySelector('[data-tool-failures]').addEventListener('click',()=>exporting(async()=>download(await a1Send(state,'member-workbook-export',{kind:'failures',file,lines:results.filter(r=>!r.ok).map(r=>r.line)}),'member-failures.xlsx')));
   }else dialog.addEventListener('change',()=>{dialog.querySelector('[data-batch-department-label]').hidden=dialog.querySelector('[data-batch-operation]').value!=='move';requestId=crypto.randomUUID();results=[];dialog.querySelector('[data-tool-results]').hidden=true;});
 });
}
`
