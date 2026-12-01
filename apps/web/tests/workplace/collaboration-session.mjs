/** Keyless recorded review turn with a private byte-store fixture and independent SQLite assertions. */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtemp,mkdir,readFile,readdir,rm,writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addGovernanceConnector,boot,keys,prepare,query } from '../../../cli/tests/profiles/workplace/profile-fixture.mjs'

const root=await mkdtemp(join(tmpdir(),'library-session-')),cwd=join(root,'project')
await mkdir(cwd)
const governance=process.argv[4]==='governance'
const metering=process.argv[4]==='metering'
const departmentAssistant=process.argv[4]==='department-assistant'
if (governance || departmentAssistant) process.env.DSH_WORKPLACE_GOVERNANCE='1'
process.env.DSH_TEST_COLLAB='1'
process.env.DSH_TEST_COLLAB_CWD=cwd
if(process.argv[2])process.env.DSH_TEST_COLLAB_REPLAY=process.argv[2]
const objects=new Map()
const store=createServer(async(req,res)=>{
  if(req.method==='PUT'){const parts=[];for await(const part of req)parts.push(part);objects.set(req.url,Buffer.concat(parts));res.end();return}
  const bytes=objects.get(req.url)
  if(req.url!=='/tenant-data' && !bytes){res.writeHead(404).end();return}
  res.end(req.method==='GET'?bytes:undefined)
})
let app
try{
 store.listen(0,'127.0.0.1');await once(store,'listening')
 await prepare(root)
 if (departmentAssistant) {
   process.env.DSH_WORKPLACE_GROUP_FILE=join(root,'group.json')
   await writeFile(process.env.DSH_WORKPLACE_GROUP_FILE,JSON.stringify({name:'Group',headquarters:'south',administrators:['lee'],companies:[{org:'south',name:'Headquarters'},{org:'north',name:'East'}]}))
 }
 if (metering) {
   const file = join(root, 'observer.yml'), settingsFile = join(root, 'worker.json')
   const overlay = JSON.parse(await readFile(file, 'utf8'))
   await writeFile(settingsFile, JSON.stringify({ provider: 'adapter', port: 0, pollMs: 500, leaseMs: 10000,
     timeoutMs: 8000, maxPending: 8, maxBodyBytes: 8192, maxDelaySeconds: 10,
     metering: { priceVersion: 'snapshot', unitsPerJob: 1, organizationLimits: { north: 1 }, acceptNewJobs: true } }))
   overlay.push({ insert: [
     { id: 'snapshot-idle-worker', name: new URL('../../../cli/tests/profiles/workplace/idle-metering-worker.mjs', import.meta.url).href },
     { id: 'snapshot-usage', name: new URL('../../../../packages/workflow/cloud-execution/lib/index.js', import.meta.url).href,
       required: true, config: { settingsFile } },
   ] })
   await writeFile(file, JSON.stringify(overlay))
 }
 if(governance)await addGovernanceConnector(root)
 app=await boot(root,'http://127.0.0.1:'+store.address().port)
 const api=async(route,data,token)=>{
   const r=await fetch(app.origin+'/library/'+route,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(data)})
   assert.equal(r.status,200);return r.json()
 }
 const {token}=await api('login',{user:'ada',key:keys.ada})
 let log
 if (metering) {
   const agent = 'team-review-session'
   const run = await app.teamAgent({ agent, token, name: 'read_workplace_roster', args: {}, prompt: process.argv[3],
     answer: 'Your organization members are listed above.', reportUsage: true, capture: true })
   assert.equal(run.failed, false)
   const receipt = await fetch(app.jobs + '/mobile/usage/model?session=' + agent, { headers: { authorization: 'Bearer ' + token } })
   assert.equal(receipt.status, 200)
   assert.deepEqual((await receipt.json()).turns.map(row => row.usage?.totalTokens), [24])
   log = run.log
 } else if(departmentAssistant) {
   const org='north', id='5f81b912-d3d3-4295-9449-fef9052fbbd8', requestId='d8a6a945-c46d-4574-8eae-78831140486d'
   const apiPost=async (path,data,auth=token)=>{
     const res=await fetch(app.identity+'/api/'+path,{method:'POST',headers:{authorization:'Bearer '+auth},body:new URLSearchParams(data)})
     assert.equal(res.status,200,path);return res.json()
   }
   await apiPost('set-policy',{org,revision:'0',connectors:'',models:'library-test text',maxActiveJobs:'',retentionDays:''})
   assert.equal((await fetch(app.origin+'/objects/'+id,{method:'PUT',headers:{authorization:'Bearer '+token,'content-type':'application/octet-stream'},body:'Procurement requires department approval.'})).status,200)
   await api('share',{id,name:'Procurement.md'},token)
   await apiPost('group-change',{org,revision:'0',action:'department',name:'Procurement'})
   const department=(await apiPost('group-directory',{org})).departments[0].id
   await apiPost('group-change',{org,revision:'1',action:'assign',department,user:'ada'})
   const submission={org,revision:'2',action:'submit',department,title:'Procurement',version:'1',owner:'ada',document:id,requestId}
   await apiPost('group-change',submission)
   await apiPost('group-change',submission)
   const {session:reviewer}=await apiPost('login',{user:'lee',key:keys.lee})
   await apiPost('group-change',{org,revision:'3',action:'approve',id:requestId},reviewer)
   const run=await app.teamAgent({agent:'team-review-session',token,name:'read_department_assistant',args:{id:requestId},prompt:process.argv[3],
     answer:'Procurement requires department approval (Procurement.md, revision 0).',capture:true})
   assert.equal(run.failed,false)
   log=run.log
 } else if(governance) {
   const result=await fetch(app.identity+'/api/set-policy',{method:'POST',headers:{authorization:'Bearer '+token},
     body:new URLSearchParams({org:'north',revision:'0',connectors:'',models:'library-test text',maxActiveJobs:'',retentionDays:''})})
   assert.equal(result.status,200)
   const run=await app.teamAgent({agent:'team-review-session',token,name:'connector__mail__read',args:{},
     prompt:process.argv[3],answer:'The organization did not permit this connector action.',capture:true})
   assert.equal(run.failed,true)
   assert.ok(!(await readdir(root)).includes('connector-dispatch'))
   log=run.log
 }else{
 const id='5f81b912-d3d3-4295-9449-fef9052fbbd8',op='d8a6a945-c46d-4574-8eae-78831140486d'
 const upload=await fetch(app.origin+'/objects/'+id,{method:'PUT',headers:{authorization:'Bearer '+token,'content-type':'application/octet-stream'},body:'Opening paragraph.'})
 assert.equal(upload.status,200)
 await api('share',{id,name:'notes.md'},token)
 const result=await app.teamAgent({agent:'team-review-session',token,name:'suggest_shared_document',args:{owner:'ada',id,op,base:0,text:'Revised paragraph.'},prompt:process.argv[3]??'Propose the revised paragraph for owner review.',capture:true})
 log=result.log
 assert.equal(result.failed,false)
 const record=JSON.parse(query(root,'select value from u_workplace_collaboration_documents')[0].value)
 assert.deepEqual(record.versions.map(x=>x.text),['Opening paragraph.'])
 assert.deepEqual(record.suggestions.map(s=>[s.state,s.text]),[['pending','Revised paragraph.']])
 }
 assert.ok(!log.includes(keys.ada) && !log.includes(token))
 process.stdout.write(JSON.stringify({log,cwd,home:join(root,'home'),files:await readdir(cwd)}))
}finally{try{await app?.close()}finally{await new Promise(resolve=>store.close(resolve));await rm(root,{recursive:true,force:true})}}
