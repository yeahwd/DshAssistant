/** Live team review against a private S3 endpoint, real Agent Sessions and separate browser contexts. */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { chromium } from 'playwright'
import { boot,bucket,keys,objectServer,prepare,query } from '../../../cli/tests/profiles/workplace/profile-fixture.mjs'

const root=await mkdtemp(join(tmpdir(),'team-library-')), input='Title\n\nFirst\n\nMiddle\n\nLast\n',id=randomUUID()
process.env.DSH_TEST_COLLAB='1'
const filename=process.env.DSH_TEST_COLLAB_TEXT === 'txt' ? 'notes.txt' : 'notes.md'
const capture=process.env.DSH_COLLAB_CAPTURE
let app,s3,browser
const http=(token,path,body)=>fetch(app.origin+'/library/'+path,{method:body?'POST':'GET',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:body?JSON.stringify(body):undefined})
const row=()=>JSON.parse(query(root,'select value from u_workplace_collaboration_documents')[0].value)
async function until(f,message){const end=Date.now()+10000;do{if(await f())return;await pause(70)}while(Date.now()<end);throw new Error(message)}
async function shot(p,n){if(capture){await mkdir(capture,{recursive:true});await p.screenshot({path:join(capture,n+'.png'),fullPage:true})}}
async function client(user,lang,small){
 const ctx=await browser.newContext({locale:lang,colorScheme:small?'dark':'light',viewport:{width:small?390:1100,height:820}})
 const p=await ctx.newPage();p.setDefaultTimeout(10000);await p.goto(app.origin+'/library?lang='+lang)
 const login=p.locator('#login');await login.locator('[name=user]').fill(user);await login.locator('[name=key]').fill(keys[user]);await login.locator('button').click()
 await p.locator('#home').waitFor()
 const token=await p.evaluate(()=>JSON.parse(sessionStorage.getItem('workplace.library.login')).token)
 return {ctx,p,token}
}
try{
 await prepare(root)
 s3=await objectServer(root)
 app=await boot(root,s3.endpoint)
 if(process.env.DSH_TEST_COLLAB_ENTRY){
   const {stdout}=await promisify(execFile)(process.execPath,['node_modules/vitest/vitest.mjs','run','--config','vitest.web.config.ts','apps/web/tests/office-library.e2e.ts','-t','opens the configured team sign-in'],{
     env:{...process.env,DSH_WORKPLACE_LIBRARY_URL:app.origin+'/library'},timeout:110000,
   })
   assert.match(stdout,/1 passed/)
   console.log('PASS office library opens the configured team sign-in page in a separate browser tab')
 }
 browser=await chromium.launch()
 const owner=await client('ada','zh',false),member=await client('sam','en',true)
 const a=owner.p,b=member.p
 const expected=new URL('../expected/team-library-empty.expected.md',import.meta.url)
 const empty=(await b.locator('main').ariaSnapshot())+'\n'
 if(process.env.DSH_SNAPSHOT==='refresh')await writeFile(expected,empty);else assert.equal(empty,await readFile(expected,'utf8'))
 assert.ok(await b.evaluate(()=>document.documentElement.scrollWidth <= innerWidth))
 await shot(b,'empty')
 const key=await fetch(app.origin+'/objects/'+id,{method:'PUT',headers:{authorization:'Bearer '+owner.token,'content-type':'application/octet-stream'},body:input})
 assert.equal(key.status,200)
 await a.locator('#import summary').click()
 await a.locator('#upload [name=id]').fill(id)
 await a.locator('#upload [name=name]').fill(filename)
 await a.locator('#upload button').click()
 await a.locator('#accepted').getByText('Title',{exact:false}).waitFor()
 const grant=async(scope,role)=>{const form=a.locator('#grant');await form.locator('[name=user]').fill('sam');await form.locator('[name=scope]').selectOption(scope);await form.locator('[name=role]').selectOption(role??'viewer');await form.locator(role?'button:not([name])':'[name=revoke]').click()}
 await grant('library','editor');await b.locator('#invites button').click()
 await b.getByRole('button',{name:filename,exact:true}).click()
 await b.locator('#editing').waitFor()
 const accepted=async(p,text)=>until(async()=>await p.locator('#accepted').textContent()===text,'accepted text differs')
 await member.ctx.setOffline(true)
 await b.locator('#text').fill(input.replace('Last','Member'))
 await a.locator('#text').fill(input.replace('First','Owner'));await a.locator('#publish').click()
 await until(()=>row().versions.length===2,'owner publish')
 await member.ctx.setOffline(false)
 await b.locator('#publish').click()
 const merged=input.replace('First','Owner').replace('Last','Member')
 await accepted(a,merged);await accepted(b,merged)
 console.log('PASS inherited library editor permission; offline disjoint changes merged against their common version')
 await b.locator('#text').fill(merged.replace('Middle','Draft middle'))
 await a.locator('#text').fill(merged.replace('Middle','Official middle'));await a.locator('#publish').click()
 await until(()=>row().versions.length===4,'conflict setup')
 await b.locator('#publish').click();await b.getByText(/Edits overlap/).waitFor()
 assert.match(await b.locator('#text').inputValue(),/Draft middle/)
 assert.match(row().versions.at(-1).text,/Official middle/)
 assert.equal(await b.locator('#accepted').textContent(),row().versions.at(-1).text)
 await shot(b,'conflict')
 await b.reload();await b.locator('#editing').waitFor();assert.match(await b.locator('#text').inputValue(),/Draft middle/)
 await b.locator('#discard').click()
 const live=row().versions.at(-1).text
 await b.locator('#comment [name=text]').fill('Please review the middle paragraph');await b.locator('#comment button').click()
 await a.locator('#comments').getByText(/Please review/).waitFor()
 await b.locator('#text').fill(live+'Review pending\n');await b.locator('#suggest').click()
 await a.locator('#proposals button').first().waitFor();assert.equal(row().versions.at(-1).text,live)
 await shot(a,'review');await a.getByRole('button',{name:'拒绝修订',exact:true}).click()
 await until(()=>row().suggestions[0].state==='rejected','reject')
 const shared={owner:'ada',id}
 const suggest=(u,agent,base,text,op=randomUUID())=>app.teamAgent({token:u.token,agent,name:'suggest_shared_document',args:{...shared,op,base,text}})
 let base=row().versions.length-1
 assert.equal((await suggest(owner,'team-author-one',base,live.replace('Title','Reviewed title'))).failed,false)
 assert.equal((await suggest(member,'team-author-two',base,live.replace('Member','Reviewed end'))).failed,false)
 assert.equal(row().versions.length,base+1)
 for(let n=0;n<2;n++){await a.getByRole('button',{name:'接受修订',exact:true}).first().click();await until(()=>row().versions.length===base+2+n,'review publication')}
 let final=live.replace('Title','Reviewed title').replace('Member','Reviewed end')
 await accepted(b,final)
 assert.ok(await b.evaluate(()=>document.documentElement.scrollWidth <= innerWidth))
 await shot(b,'approved')
 assert.deepEqual(row().suggestions.map(s=>s.by),['sam','ada','sam'])
 console.log('PASS conflict, retained draft after reload, comments, rejected proposal, two task-bound Agents and explicit owner approval')
 if (filename.endsWith('.md')) {
   const submitRange = async replacement => {
     await b.locator('#range summary').click()
     await until(async()=> (await b.locator('#rangeSource').inputValue()) === final,'anchor did not load accepted version')
     await b.locator('#rangeSource').evaluate(input => input.setSelectionRange(0, 'Reviewed'.length))
     await b.locator('#replacement').fill(replacement)
     const [response] = await Promise.all([b.waitForResponse(res=>res.url().endsWith('/library/edit')), b.locator('#submitRange').click()])
     assert.equal(response.status(),200,await response.text())
     await until(()=>row().suggestions.at(-1).text.startsWith(replacement),'selected text proposed')
   }
   await submitRange('Rejected')
   await a.getByRole('button',{name:'拒绝修订',exact:true}).click()
   await until(()=>row().suggestions.at(-1).state==='rejected','selected edit rejected')
   assert.equal(row().versions.at(-1).text,final)
   await submitRange('Accepted')
   await a.getByRole('button',{name:'接受修订',exact:true}).click()
   final=final.replace('Reviewed','Accepted')
   await accepted(b,final)
   const range = { ...shared, op:randomUUID(), kind:'suggest-selection', base:row().versions.length-1,
     start:0,end:8,expected:'Accepted',text:'Changed' }
   assert.equal((await http(member.token,'edit',{...range,expected:'obsolete'})).status,409)
   assert.equal((await http(member.token,'edit',range)).status,200)
   assert.equal((await http(member.token,'edit',range)).status,200)
   assert.equal(row().suggestions.filter(s=>s.id===range.op).length,1)
   final=final.replace('Accepted','Concurrent')
   assert.equal((await http(owner.token,'edit',{...shared,op:randomUUID(),kind:'publish',base:range.base,text:final})).status,200)
   assert.equal((await http(owner.token,'edit',{...shared,op:randomUUID(),kind:'review',suggestion:range.op,accept:true})).status,409)
   assert.equal(row().versions.at(-1).text,final)
   console.log('PASS two team members reviewed Markdown selections, preserved other text, rejected overlaps and duplicate requests')
 }
 await grant('document','viewer');await b.locator('#invites button').click()
 await b.getByRole('button',{name:filename,exact:true}).click();await b.locator('#rights').getByText(/Viewer/).waitFor()
 assert.equal(await b.locator('#editing').isVisible(),false)
 const denied={...shared,op:randomUUID(),base:row().versions.length-1,text:'viewer text'}
 assert.equal((await http(member.token,'edit',{...denied,kind:'publish'})).status,403)
 assert.equal((await suggest(member,'team-author-two',denied.base,denied.text)).failed,true)
 assert.equal((await http(member.token,'edit',{...denied,kind:'suggest-selection',start:0,end:1,expected:'C'})).status,403)
 await shot(b,'viewer')
 await grant('document',null);await b.locator('#document').waitFor({state:'hidden'});assert.equal(await b.locator('#accepted').textContent(),'')
 assert.equal((await http(member.token,'document?'+new URLSearchParams(shared))).status,404)
 assert.equal((await http(owner.token,'share',{id,name:'binary.xlsx'})).status,415)
 for(const ext of ['docx','pptx'])assert.equal((await http(owner.token,'share',{id,name:'binary.'+ext})).status,415)
 const south=await (await http('','login',{user:'lee',key:keys.lee})).json()
 assert.equal((await http(south.token,'document?'+new URLSearchParams(shared))).status,404)
 assert.equal((await http(owner.token,'permission',{owner:'ada',scope:id,user:'lee',role:'editor'})).status,403)
 const paths=await readdir(join(root,'objects',bucket),{recursive:true})
 const path=paths.find(p=>p.endsWith(id))
 assert.ok(path,'existing S3 object was not found');assert.equal(await readFile(join(root,'objects',bucket,path),'utf8'),input)
 assert.equal(row().versions.at(-1).text,final)
 console.log('PASS viewer API and Agent writes rejected, open editor revoked, organization isolation, immutable S3 original and accepted SQLite version')
 await browser.close();browser=undefined
 await app.close();app=undefined
 app=await boot(root,s3.endpoint)
 const reopened=await (await http('','login',{user:'ada',key:keys.ada})).json()
 const back=await(await http(reopened.token,'document?'+new URLSearchParams(shared))).json()
 assert.equal(back.versions.at(-1).text,final);assert.equal(back.suggestions.filter(s=>s.state==='accepted').length,filename.endsWith('.md') ? 3 : 2)
 const sam=await (await http('','login',{user:'sam',key:keys.sam})).json()
 assert.equal((await http(sam.token,'document?'+new URLSearchParams(shared))).status,404)
 const removed=await fetch(app.origin+'/objects/'+id,{method:'DELETE',headers:{authorization:'Bearer '+reopened.token}})
 assert.equal(removed.status,204);assert.equal((await http(reopened.token,'document?'+new URLSearchParams(shared))).status,404)
 await app.unload();await assert.rejects(fetch(app.origin+'/library/index'))
 console.log('PASS full profile restart, reviewed versions and permissions retained, source deletion and listener unload closed access')
}finally{try{await browser?.close()}finally{try{await app?.close()}finally{try{await s3?.close()}finally{await rm(root,{recursive:true,force:true})}}}}
