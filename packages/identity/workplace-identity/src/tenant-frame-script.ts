/** Progressive page tabs, modal drawers and keyboard access for the tenant console. */
export const tenantFrameScript = `
document.querySelectorAll('[data-tenant-tabs]').forEach(group=>{
  const tabs=[...group.querySelectorAll(':scope>[role=tablist]>[role=tab]')];
  const panels=tabs.map(tab=>document.getElementById(tab.getAttribute('aria-controls')));
  const select=(tab,focus=false)=>{
    tabs.forEach((item,index)=>{
      const selected=item===tab;
      item.setAttribute('aria-selected',String(selected));item.tabIndex=selected?0:-1;
      panels[index].hidden=!selected;
    });
    if(focus)tab.focus();
  };
  const reveal=()=>{
    const anchor=document.getElementById(location.hash.slice(1));
    const index=panels.findIndex(panel=>panel===anchor||panel.contains(anchor));
    if(index>=0)select(tabs[index]);
  };
  group.dataset.tabsReady='true';select(tabs[0]);reveal();
  addEventListener('hashchange',reveal);
  tabs.forEach((tab,index)=>{
    tab.addEventListener('click',()=>select(tab));
    tab.addEventListener('keydown',event=>{
      const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:event.key==='ArrowRight'?(index+1)%tabs.length:event.key==='ArrowLeft'?(index+tabs.length-1)%tabs.length:-1;
      if(next<0)return;event.preventDefault();select(tabs[next],true);
    });
  });
});
document.querySelectorAll('[data-tenant-editor]').forEach(editor=>{
  const trigger=editor.querySelector(':scope>summary'),dialog=editor.querySelector('dialog');
  const save=dialog.querySelector('form>.primary');
  if(save){
    const form=save.closest('form');form.id='form-'+dialog.id;
    save.setAttribute('form',form.id);dialog.querySelector('footer').prepend(save);
  }
  editor.dataset.drawerReady='true';
  trigger.addEventListener('click',event=>{event.preventDefault();editor.open=true;dialog.showModal();});
  dialog.querySelectorAll('[data-drawer-close]').forEach(button=>button.addEventListener('click',()=>dialog.close()));
  dialog.addEventListener('close',()=>{editor.open=false;trigger.focus();});
});
document.querySelectorAll('.tablewrap,.role-table-scroll').forEach(region=>{
  region.tabIndex=0;
});
`
