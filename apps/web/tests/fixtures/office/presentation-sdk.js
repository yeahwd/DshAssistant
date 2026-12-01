/** Controlled editor adapter. Objects remain separate for each document key. */
window.DocsAPI = {
  DocEditor: class {
    constructor(id, config) {
      if (config.documentType !== 'slide' || config.document.fileType !== 'pptx') throw new Error('Expected a presentation')
      const root = document.getElementById(id)
      root.dataset.grant = JSON.stringify({ key: config.document.key, callback: config.editorConfig.callbackUrl, source: config.document.url })
      root.innerHTML = '<style>body{font:14px Arial;color:#172634}section{position:relative;aspect-ratio:16/9;margin:12px;background:white;border:1px solid #aaa}section span{position:absolute;box-sizing:border-box;padding:4px}input{margin:6px}output{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}</style><label>Owner note<input value="Draft notes"></label><button>Switch page</button><section></section><output></output>'
      const note = root.querySelector('input'), stage = root.querySelector('section'), output = root.querySelector('output')
      const width = 9144000, height = 5143500
      const first = [
        { id:'title-1', kind:'shape', text:'Quarterly plan', x:548640, y:457200, width:4754880, height:731520, flipH:false, fill:'accent1' },
        { id:'note-1', kind:'shape', text:'Draft notes', x:548640, y:3474720, width:4572000, height:731520, flipH:false, fill:'none' },
        { id:'image-1', kind:'image', text:null, x:5943600, y:1645920, width:2468880, height:1371600, flipH:false, fill:'none' },
      ]
      const second = first.map((o,i)=>({...o,id:o.id.replace('1','2'),text:i===0?'Archived baseline':o.text}))
      const slides=[first,second]
      let active=0
      const paint=()=>{
        stage.replaceChildren()
        for(const obj of slides[active]){
          const el=document.createElement('span')
          el.style.cssText='left:'+obj.x/width*100+'%;top:'+obj.y/height*100+'%;width:'+obj.width/width*100+'%;height:'+obj.height/height*100+'%;overflow:hidden'
          if(obj.kind==='image'){
            el.style.background='linear-gradient(90deg,#33718c 30%,#e5edf5 30% 70%,#cf943c 70%)'
            el.style.transform=obj.flipH?'scaleX(-1)':''
          } else {
            el.textContent=obj.text
            if(obj.fill!=='none')el.style.background=obj.fill==='accent3'?'#afd2a1':'#accaeb'
          }
          stage.append(el)
        }
        output.textContent=JSON.stringify(slides)
      }
      const fill = color=>({ToJSON:()=>JSON.stringify({color})})
      const shape=(obj)=>({
        GetInternalId:()=>obj.id, GetClassType:()=>obj.kind,GetPosX:()=>obj.x,GetPosY:()=>obj.y,GetWidth:()=>obj.width,GetHeight:()=>obj.height,
        GetFlipH:()=>obj.flipH,GetFill:()=>fill(obj.fill),ToJSON:()=>JSON.stringify({spPr:{fill:obj.fill}}),
        GetDocContent:()=>({GetElementsCount:()=>1,GetElement:()=>({GetClassType:()=>'paragraph',GetElementsCount:()=>1,GetElement:()=>({
          GetClassType:()=>'run',GetText:()=>obj.text,ClearContent:()=>{obj.text='';return true},AddText:s=>{obj.text+=s},
        })})}),
        SetPosition(x,y){obj.x=x;obj.y=y},SetSize(w,h){obj.width=w;obj.height=h},SetFlipH(v){obj.flipH=v},SetFill(v){obj.fill=JSON.parse(v.ToJSON()).color},
      })
      const slide=objects=>({objects,GetAllDrawings:()=>objects.map(shape),GetSlideIndex:()=>slides.indexOf(objects),GetWidth:()=>width,GetHeight:()=>height,
        ToJSON:()=>JSON.stringify(objects),Select(){active=slides.indexOf(objects);paint()}})
      this.api={
        GetPresentation:()=>({GetCurrentSlide:()=>slide(slides[active]),GetSlidesCount:()=>slides.length,GetSlideByIndex:i=>slides[i]?slide(slides[i]):null,
          AddSlide(s){slides.push(s.objects);active=slides.length-1}}),
        GetSelection:()=>({GetShapes:()=>[0,2].map(i=>shape(slides[active][i]))}),
        FromJSON(json){const data=JSON.parse(json);return Array.isArray(data)?slide(data.map(o=>({...o,id:'preview-'+o.id}))):fill(data.color)},
        CreateSchemeColor:c=>c,CreateSolidFill:fill,
      }
      this.paint=paint
      note.oninput=()=>{first[1].text=note.value;paint()}
      root.querySelector('button').onclick=()=>{active=active===0?1:0;paint()}
      paint()
      setTimeout(()=>config.events.onDocumentReady(),0)
    }
    createConnector(){return {callCommand:(fn,receive)=>{
      const execute=new Function('Api','Asc','return ('+fn.toString()+')()')
      const invoke=()=>{const value=execute(this.api,window.Asc);this.paint();receive(value)}
      if(document.body.hasAttribute('data-pause')){document.body.removeAttribute('data-pause');document.addEventListener('resume-slide',invoke,{once:true})}else invoke()
    },disconnect(){}}}
    destroyEditor(){}
  },
}
