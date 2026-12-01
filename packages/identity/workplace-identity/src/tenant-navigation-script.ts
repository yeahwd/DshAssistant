/** Keep the selected menu reachable and keyboard focus visible when the navigation changes layout. */
export const tenantNavigationScript = `
const tenantRail=document.querySelector('aside>.tenant-nav'),tenantMobile=document.querySelector('aside>.mobile-nav');
if(tenantRail&&tenantMobile){
  const narrow=matchMedia('(max-width:650px)');
  let lastNavFocus;
  document.addEventListener('focusin',event=>{
    if(event.target!==document.body)lastNavFocus=tenantRail.contains(event.target)||tenantMobile.contains(event.target)?event.target:undefined;
  });
  if(!narrow.matches)tenantRail.querySelector('[aria-current=page]')?.scrollIntoView({block:'nearest'});
  tenantMobile.addEventListener('toggle',()=>{
    if(tenantMobile.open&&narrow.matches)tenantMobile.querySelector('[aria-current=page]')?.scrollIntoView({block:'nearest'});
  });
  const dismiss=()=>{
    if(!tenantMobile.open)return;
    const restore=tenantMobile.contains(document.activeElement);
    tenantMobile.open=false;
    if(restore)tenantMobile.querySelector(':scope>summary').focus();
  };
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&tenantMobile.open){event.preventDefault();dismiss();}
  });
  document.addEventListener('click',event=>{
    if(!tenantMobile.contains(event.target))dismiss();
  });
  narrow.addEventListener('change',event=>{
    const active=document.activeElement===document.body?lastNavFocus:document.activeElement;
    if(event.matches&&tenantRail.contains(active)){
      tenantMobile.querySelector(':scope>summary').focus();
    }else if(!event.matches&&tenantMobile.contains(active)){
      const key=active.dataset.menuKey;
      const target=(key&&tenantRail.querySelector('[data-menu-key="'+CSS.escape(key)+'"]'))||tenantRail.querySelector('[aria-current=page]')||tenantRail.querySelector('button,summary');
      const category=target?.closest('details');
      if(category&&target.tagName!=='SUMMARY')category.open=true;
      target?.focus();
    }
    if(!event.matches)tenantMobile.open=false;
  });
}
`
