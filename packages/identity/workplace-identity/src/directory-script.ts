/** Page-local selection, export, column visibility and department navigation enhancements. */
export const directoryScript = `
const directory=document.querySelector('[data-member-directory]');
if(directory){
  const c=JSON.parse(directory.dataset.copy),table=directory.querySelector('.directory-table table');
  const rows=[...table.querySelectorAll('tbody tr[data-member]')],all=table.querySelector('[data-select-all]');
  const size=directory.querySelector('[data-page-size]'),previous=directory.querySelector('[data-page-previous]'),next=directory.querySelector('[data-page-next]');
  const selected=()=>rows.filter(row=>row.querySelector('[data-select-member]').checked);
  let page=0;
  const selection=()=>{
    const visible=rows.filter(row=>!row.hidden),chosen=visible.filter(row=>row.querySelector('[data-select-member]').checked);
    all.checked=visible.length>0&&chosen.length===visible.length;all.indeterminate=chosen.length>0&&chosen.length<visible.length;all.disabled=!visible.length;
    directory.querySelector('[data-selection-count]').textContent=c.selected+' '+selected().length;
    const exporting=directory.querySelector('[data-export-selected]');if(exporting)exporting.disabled=!selected().length;
  };
  const paginate=()=>{
    const count=Number(size.value),pages=Math.max(1,Math.ceil(rows.length/count));page=Math.min(page,pages-1);
    rows.forEach((row,index)=>row.hidden=index<page*count||index>=(page+1)*count);
    previous.disabled=page===0;next.disabled=page>=pages-1;
    directory.querySelector('[data-page-number]').textContent=(page+1)+' / '+pages;selection();
  };
  all.addEventListener('change',()=>{rows.filter(row=>!row.hidden).forEach(row=>row.querySelector('[data-select-member]').checked=all.checked);selection();});
  rows.forEach(row=>row.querySelector('[data-select-member]').addEventListener('change',selection));
  size.addEventListener('change',()=>{page=0;paginate();});previous.addEventListener('click',()=>{page--;paginate();});next.addEventListener('click',()=>{page++;paginate();});paginate();
  directory.querySelectorAll('[data-column-toggle]').forEach(input=>input.addEventListener('change',()=>table.querySelectorAll('[data-column="'+input.value+'"]').forEach(cell=>cell.hidden=!input.checked)));
  directory.querySelectorAll('[data-directory-popup]').forEach(popup=>popup.addEventListener('toggle',()=>{
    if(!popup.matches(':popover-open'))return;
    const button=directory.querySelector('[popovertarget="'+popup.id+'"]'),rect=button.getBoundingClientRect();
    popup.style.left=Math.max(8,Math.min(rect.right-popup.offsetWidth,innerWidth-popup.offsetWidth-8))+'px';
    popup.style.top=Math.max(8,Math.min(rect.bottom+5,innerHeight-popup.offsetHeight-8))+'px';
  }));
  directory.querySelectorAll('[data-show-assignment]').forEach(button=>button.addEventListener('click',()=>{
    button.closest('[popover]').hidePopover();const manage=document.querySelector('.department-manage');manage.open=true;
    const select=manage.querySelector('[name=user]');select.value=button.dataset.showAssignment;manage.querySelector('[name=department]').value=button.dataset.department;select.focus();manage.scrollIntoView({block:'nearest'});
  }));
}
const treePanel=document.querySelector('#department-tree');
if(treePanel){
  const toggle=treePanel.querySelector('[data-toggle-tree]');
  toggle?.addEventListener('click',()=>{
    const collapsed=treePanel.closest('.org-layout').classList.toggle('tree-collapsed');toggle.setAttribute('aria-expanded',String(!collapsed));
    toggle.setAttribute('aria-label',collapsed?toggle.dataset.expand:toggle.dataset.collapse);toggle.title=toggle.getAttribute('aria-label');
  });
  const search=treePanel.querySelector('input[name=keyword]');
  search?.addEventListener('input',()=>{
    const value=search.value.trim().toLowerCase();
    treePanel.querySelectorAll('.dept-node').forEach(node=>{
      node.hidden=!!value&&!node.textContent.toLowerCase().includes(value);
      if(value)node.querySelectorAll('details').forEach(detail=>detail.open=true);
    });
  });
}
`
