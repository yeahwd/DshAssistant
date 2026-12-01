/** Same-origin department dialogs, with retained drafts and idempotent retry receipts. */
export const departmentDialogScript = `
const departmentBack=document.querySelector('#department-return');
document.querySelectorAll('.department-action-popup').forEach(popup=>{
  popup.addEventListener('beforetoggle',event=>{
    if(event.newState!=='open')return;
    const trigger=document.querySelector('[popovertarget="'+popup.id+'"]'),rect=trigger.getBoundingClientRect();
    popup.style.left=Math.max(8,Math.min(innerWidth-186,rect.right-170))+'px';
    popup.style.top=Math.max(8,Math.min(innerHeight-150,rect.bottom+4))+'px';
  });
});
document.querySelectorAll('[data-direct-filter]').forEach(select=>select.addEventListener('change',()=>select.form.requestSubmit()));
for(const id of ['department-create','department-delete','department-edit']){
  const dialog=document.getElementById(id);if(!dialog)continue;
  const form=dialog.querySelector('form'),notice=dialog.querySelector('[role=alert]'),refresh=dialog.querySelector('[data-refresh-directory]');
  const c=JSON.parse(dialog.dataset.copy),creating=id==='department-create',editing=id==='department-edit',submit=form.querySelector('button[type=submit]');
  notice.id=id+'-error';let busy=false,trigger,identity;
  const close=()=>{if(!busy)dialog.close();};
  document.querySelectorAll(editing?'[data-department-details]':creating?'[data-create-department]':'[data-delete-department]').forEach(button=>button.addEventListener('click',()=>{
    trigger=button;
    const selection=editing?button.dataset.departmentDetails:creating?button.dataset.parent:button.dataset.deleteDepartment;
    if(identity!==undefined && identity!==selection){form.reset();form.elements.requestId.value=crypto.randomUUID();notice.hidden=true;refresh.hidden=true;}
    identity=selection;
    if(editing){
      const departments=JSON.parse(dialog.querySelector('[data-departments]').dataset.departments),row=departments.find(d=>d.id===selection);
      form.elements.id.value=row.id;form.elements.name.value=row.name;form.elements.parentId.value=row.parentId??'';form.elements.leader.value=row.leader??'';
      const facts=dialog.querySelector('[data-department-facts]');facts.replaceChildren();
      [[c.name,row.name],[c.parent,departments.find(d=>d.id===row.parentId)?.name??c.root],[c.leader,form.elements.leader.selectedOptions[0]?.textContent??c.noLeader],[c.identifier,row.id]].forEach(([title,value])=>{const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=title;dd.textContent=value;facts.append(dt,dd);});
      facts.hidden=false;dialog.querySelector('[data-department-edit-fields]').hidden=true;dialog.querySelector('[data-edit-department]').hidden=false;submit.hidden=true;
    }else if(creating)form.elements.parentId.value=selection;
    else{form.elements.id.value=selection;dialog.querySelector('.department-delete-name').textContent=button.dataset.name;}
    document.querySelectorAll('.department-action-popup:popover-open').forEach(popup=>popup.hidePopover());
    dialog.showModal();
    if(creating&&!matchMedia('(pointer:coarse)').matches)form.elements.name.focus();
    else{dialog.querySelector('h2').tabIndex=-1;dialog.querySelector('h2').focus();}
  }));
  dialog.querySelector('[data-edit-department]')?.addEventListener('click',event=>{event.target.hidden=true;dialog.querySelector('[data-department-facts]').hidden=true;dialog.querySelector('[data-department-edit-fields]').hidden=false;submit.hidden=false;form.elements.name.focus();});
  dialog.querySelectorAll('[data-close-department]').forEach(button=>button.addEventListener('click',close));
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  dialog.addEventListener('close',()=>{
    const popup=trigger?.closest('.department-action-popup');
    if(popup)document.querySelector('[popovertarget="'+popup.id+'"]')?.focus();else trigger?.focus();
  });
  dialog.addEventListener('click',event=>{const r=dialog.getBoundingClientRect();if(event.target===dialog&&(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom))close();});
  refresh.addEventListener('click',()=>departmentBack.submit());
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(busy)return;notice.hidden=true;refresh.hidden=true;
    if((creating||editing)&&!form.elements.name.value.trim()){notice.textContent=c.invalid;notice.hidden=false;form.elements.name.focus();return;}
    const body=new URLSearchParams();new FormData(form).forEach((value,key)=>body.set(key,String(value).trim()));
    const token=body.get('session');body.delete('session');
    busy=true;form.setAttribute('aria-busy','true');form.querySelectorAll('button').forEach(button=>button.disabled=true);submit.textContent=editing?c.saving:creating?c.creating:c.deleting;
    try{
      const response=await fetch('/api/group-change',{method:'POST',headers:{authorization:'Bearer '+token},body}),result=await response.json();
      if(response.ok){
        if(typeof result.id!=='string')throw Error('Invalid department receipt');
        departmentBack.elements.departmentFilter.value=creating||editing?result.id:'';departmentBack.elements.departmentReceipt.value=body.get('requestId');departmentBack.submit();return;
      }
      notice.textContent=c[result.reason]||([401,403].includes(response.status)?c.denied:response.status===409?c.conflict:response.status===400?c.invalid:c.failed);
      refresh.hidden=!(response.status===409&&!result.reason||result.reason==='missing');notice.hidden=false;notice.focus();
    }catch(error){notice.textContent=c.failed;notice.hidden=false;notice.focus();}
    finally{busy=false;form.removeAttribute('aria-busy');form.querySelectorAll('button').forEach(button=>button.disabled=false);submit.textContent=editing?c.save:creating?c.create:c.confirm;}
  });
}
`
