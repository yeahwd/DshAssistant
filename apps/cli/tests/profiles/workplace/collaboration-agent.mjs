/** Exercise actual task-bound tools in a disposable workplace profile. */
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import { sessionFormatCatalog } from '@deepseek-ai/dsh-session-format-catalog'
import { installLlmReplay } from '@deepseek-ai/dsh-llm-replay'

class Author extends LlmAdapter {
  async resolveModel(provider,id){return {provider,id,name:id}}
  async *stream(){
    if(this.measured) yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 2, totalTokens: 12 } }
    if(this.next){
      const {name,args}=this.next
      this.next=null
      yield {type:'block-start',index:0,blockType:'tool-call'}
      yield {type:'block-end',index:0,block:{type:'tool-call',id:'library-call',name,arguments:JSON.stringify(args)}}
      yield {type:'finish',reason:{kind:'tool-calls'}}
    }else{
      yield {type:'block-start',index:0,blockType:'text'}
      yield {type:'block-end',index:0,block:{type:'text',text:this.answer??'Review the document and its pending suggestions.'}}
      yield {type:'finish',reason:{kind:'stop'}}
    }
  }
}
export function createAgentDriver(ctx){
  const author=new Author(),handles=new Map(),provider='library-test'
  if(process.env.DSH_TEST_COLLAB_REPLAY)installLlmReplay(ctx,{file:process.env.DSH_TEST_COLLAB_REPLAY,providers:[{id:provider,models:[{id:'text'}]}]})
  else ctx.effect(()=>ctx.llm.registerAdapter([provider],author))
  ctx.effect(()=>async()=>{for(const h of handles.values())await h.dispose()})
  return async input=>{
    let h=handles.get(input.agent)
    if(!h){
      h=await ctx.agents.create({sessionId:input.agent,meta:{cwd:process.env.DSH_TEST_COLLAB_CWD??process.cwd(),agentPreset:'default'},agentOptions:{provider,model:'text'}})
      await ctx.workplace.directory.bindAgent(h.agent.session.id,input.token)
      handles.set(input.agent,h)
    }
    const before=h.agent.session.snapshotEvents().length
    author.measured=input.reportUsage
    author.answer=input.answer
    author.next={name:input.name,args:input.args}
    h.agent.followup(createUserMessage({source:{kind:'user'},content:[{type:'text',text:input.prompt??'Suggest the specified change to the shared document.'}]}))
    await h.agent.whenIdle()
    const events=h.agent.session.snapshotEvents()
    const result=events.slice(before).find(e=>e.type==='tool/result')
    if(!result)throw new Error('Agent did not execute the requested tool: '+events.slice(before).map(e=>e.type).join(','))
    const header=sessionFormatCatalog.encodeCurrentHeader({...h.agent.session.header,delegationDepth:h.agent.session.header.delegationDepth??0},h.agent.session.inheritedEventCount)
    return {failed:!!result.data.message.isError,log:input.capture?[header,...events.map(e=>sessionFormatCatalog.encodeCurrentEvent(e))].map(x=>JSON.stringify(x)).join('\n')+'\n':undefined}
  }
}
