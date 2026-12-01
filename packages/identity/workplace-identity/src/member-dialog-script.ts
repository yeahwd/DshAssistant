/** Same-origin progressive enhancement for the native add-member dialog. */
export const memberDialogScript = `
const dialog=document.querySelector('#member-dialog');
if(dialog){
  const c=JSON.parse(dialog.dataset.copy),form=dialog.querySelector('form'),notice=dialog.querySelector('[role=alert]');
  const refresh=form.querySelector('[data-refresh-member]');
  refresh.addEventListener('click',()=>document.querySelector('#member-created-return').submit());
  const submit=form.querySelector('button[type=submit]'),picker=dialog.querySelector('.member-department-picker');
  const otherPicker=dialog.querySelector('[data-other-picker]');
  const syncOther=()=>{const checked=[...otherPicker.querySelectorAll('[data-other-department]:checked')];form.elements.otherDepartments.value=checked.map(n=>n.value).join(',');otherPicker.querySelector('#member-other-title').textContent=checked.map(n=>n.dataset.title).join('、')||c.selectDepartment;};
  otherPicker.addEventListener('change',syncOther);
  otherPicker.querySelector('input[type=search]').addEventListener('input',event=>{const q=event.target.value.trim().toLowerCase();otherPicker.querySelectorAll('.member-department-option').forEach(row=>row.hidden=!row.dataset.path.includes(q));});
  let busy=false,trigger,mode='';
  const initialDepartment=picker.querySelector('input:checked')?.value,initialTitle=picker.querySelector('#member-department-title').textContent;
  const showNotice=text=>{notice.textContent=text;notice.hidden=false;};
  const close=()=>{if(!busy)dialog.close();};
  document.querySelectorAll('[data-open-member],[data-edit-member]').forEach(button=>button.addEventListener('click',()=>{
    const data=button.dataset.editMember?JSON.parse(button.dataset.editMember):null,target=data?.target||'';
    if(mode!==target){
      form.reset();form.elements.requestId.value=crypto.randomUUID();notice.hidden=true;refresh.hidden=true;
      dialog.querySelectorAll('[data-error]').forEach(node=>node.textContent='');dialog.querySelectorAll('[aria-invalid]').forEach(node=>node.removeAttribute('aria-invalid'));
      if(data){Object.entries(data).forEach(([key,value])=>{const input=form.elements.namedItem(key);if(input&&key!=='department'&&key!=='departmentName'&&key!=='otherDepartments')input.value=value??'';});}
      form.querySelectorAll('input[name=department]').forEach(input=>input.checked=input.value===(data?.department??initialDepartment));
      otherPicker.querySelectorAll('[data-other-department]').forEach(input=>input.checked=(data?.otherDepartments??[]).includes(input.value));syncOther();
      picker.querySelector('#member-department-title').textContent=data?.departmentName??initialTitle;mode=target;
    }
    form.elements.target.value=target;form.elements.userId.readOnly=!!data;
    dialog.querySelector('h2').textContent=data?c.edit:c.add;submit.textContent=data?c.save:c.add;
    picker.querySelector('summary').setAttribute('aria-disabled',String(!!data));picker.open=false;
    dialog.querySelector('[data-edit-department-note]').hidden=!data;
    otherPicker.open=false;trigger=button;dialog.showModal();
    if(matchMedia('(pointer:coarse)').matches){dialog.querySelector('h2').tabIndex=-1;dialog.querySelector('h2').focus();}
    else form.elements.name.focus();
  }));
  picker.querySelector('summary').addEventListener('click',event=>{if(form.elements.target.value)event.preventDefault();});
  dialog.querySelectorAll('[data-close-member]').forEach(button=>button.addEventListener('click',close));
  dialog.addEventListener('close',()=>trigger?.focus());
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  dialog.addEventListener('click',event=>{
    const rect=dialog.getBoundingClientRect();
    if(event.target===dialog && (event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom))close();
    if(!picker.contains(event.target))picker.open=false;if(!otherPicker.contains(event.target))otherPicker.open=false;
  });
  dialog.addEventListener('keydown',event=>{
    if(event.key==='Escape'){const open=[picker,otherPicker].find(p=>p.open);if(open){event.preventDefault();open.open=false;open.querySelector('summary').focus();}}
    if(event.key==='Enter' && event.target.matches('input[type=search]'))event.preventDefault();
  });
  picker.querySelector('input[type=search]').addEventListener('input',event=>{
    const text=event.target.value.trim().toLowerCase();
    picker.querySelectorAll('.member-department-option').forEach(row=>row.hidden=!row.dataset.path.includes(text));
  });
  picker.addEventListener('change',event=>{
    if(event.target.name!=='department')return;
    picker.querySelector('#member-department-title').textContent=event.target.dataset.title;picker.open=false;picker.querySelector('summary').focus();
  });
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(busy)return;
    notice.hidden=true;refresh.hidden=true;
    dialog.querySelectorAll('[data-error]').forEach(node=>node.textContent='');
    dialog.querySelectorAll('[aria-invalid]').forEach(node=>node.removeAttribute('aria-invalid'));
    const body=new URLSearchParams();
    new FormData(form).forEach((value,key)=>body.set(key,String(value).trim()));
    const token=body.get('session');body.delete('session');
    const phone=body.get('phone').replace(/[\\s()-]/g,'');
    body.set('phone',phone?(phone.startsWith('+')?phone:body.get('callingCode')+phone):'');
    body.delete('callingCode');body.set('email',body.get('email').toLowerCase());
    const editing=!!body.get('target');if(editing)body.set('department',trigger?JSON.parse(trigger.dataset.editMember).department:'');
    busy=true;form.setAttribute('aria-busy','true');submit.textContent=editing?c.saving:c.adding;
    form.querySelectorAll('button').forEach(button=>button.disabled=true);
    try{
      const response=await fetch(editing?'/api/member-update':'/api/member-create',{method:'POST',headers:{authorization:'Bearer '+token},body});
      const result=await response.json();
      if(response.ok){
        if(typeof result.user!=='string')throw Error('Invalid member receipt');
        const back=document.querySelector('#member-created-return'),input=document.createElement('input');
        input.type='hidden';input.name=editing?'updatedReceipt':'createdReceipt';input.value=result.id;back.append(input);back.elements.departmentFilter.value=body.get('department');back.submit();return;
      }
      if(result.errors){
        const messages={'duplicate':c.duplicate,'identity-required':c.identityHint,'department-depth':c.depth};
        let first;
        Object.entries(result.errors).forEach(([key,code])=>{
          const error=dialog.querySelector('[data-error="'+key+'"]');
          if(!error)return;
          const field=key==='department'?picker.querySelector('summary'):key==='otherDepartments'?otherPicker.querySelector('summary'):form.elements.namedItem(key);
          error.textContent=messages[code]||field?.dataset.invalid||c.invalidDepartment;
          field?.setAttribute('aria-invalid','true');
          const more=error.closest('.member-more');if(more)more.open=true;
          first??=field;
        });
        showNotice(c.check);first?.focus();
      }else{refresh.hidden=response.status!==409;showNotice([401,403].includes(response.status)?c.denied:response.status===409?(editing?c.editConflict:c.conflict):(editing?c.editFailed:c.failed));notice.focus();}
    }catch(error){showNotice(editing?c.editFailed:c.failed);notice.focus();}
    finally{busy=false;form.removeAttribute('aria-busy');submit.textContent=editing?c.save:c.add;form.querySelectorAll('button').forEach(button=>button.disabled=false);}
  });
}
`
