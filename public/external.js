import {app,$,$$,esc,api,icon,format,toast,run,brand,path,blank,loading,bytes,modal,dialog} from './app.js'
import {workspace,reselected,missingFiles} from './drafts.js'
import {editRecord,renderRecords} from './records.js'
const [token,access='']=location.hash.slice(1).split('~')
const viewer=access.startsWith('view.')
const edits=new Map()
let device,refreshId=0
const headers=()=>viewer?{'X-View-Key':access.slice(5)}:device?.headers||{}
const request=(path,body)=>api(path,body,token,undefined,headers())
const save=(instant=false)=>device?.save(instant)
window.addEventListener('hashchange',()=>location.reload())
const preview=!token&&new URLSearchParams(location.search).get('preview')==='1'
const example={company:'大健康企业',title:'企业知识采集表',intro:'按栏目填写，可一次提交多项，也可分多次补充。',questions:[
 ['企业介绍','请介绍企业的主营业务、品牌定位、服务地区和主要客户。'],
 ['产品与服务','填写服务内容、规格、流程与限制，可附说明书或包装图片。'],
 ['课程与培训','请提供课程大纲、课件和培训手册，并注明适用版本。'],
 ['常见问答','分享客户最常提出的问题和您认可的回答。'],
 ['销售话术','提供可对外使用的销售文案或客户沟通话术，去除顾客个人信息。'],
 ['表述限制','说明禁止出现的承诺、宣传用语和需要保留的限制条件。']
].map(([label,prompt],i)=>({id:i+1,label,prompt,filled:false})).concat([{id:999,supplementary:true}])}
const examples=[
 [/企业|品牌|公司/,'南城生活馆在广州设有两家门店，面向社区家庭提供到店体验和会员课程。周六可预约产品讲解，具体时段由门店确认。'],
 [/产品|服务/,'服务名称：周末体验课。地点：南城店。每场 45 分钟，一人一席，需至少提前 48 小时预约。'],
 [/课程|培训/,'《新员工接待课》第一节讲解预约核对，第二节演练产品介绍。使用 2026 年 12 月版课件，旧版已停止使用。'],
 [/问答|售后/,'问：临时有事能改约吗？答：请提前一天联系预约门店，由工作人员确认可选时段。'],
 [/话术|营销/,'顾客询问体验课时，可以先问“您更方便工作日还是周末到店？我可以帮您查一下可预约的场次。”'],
 [/限制|边界|禁止/,'活动仅限南城店。未经门店确认不承诺名额，不使用“保证见效”等绝对化表述。']
]
const drafts=new Map(),custom=[]
let active,task,client='',lastReceipt,extra,sending=false
const sizeLimit=512*1024*1024
const key=()=>crypto.randomUUID()
const b64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0))
const fresh=()=>({text:'',files:[],testQuestion:'',expected:'',requestKey:key(),uploads:new Map(),slice:0})
const has=d=>!!d&&(d.text.trim()||d.files.length||d.missing?.length||d.testQuestion.trim()||d.expected.trim())
const sections=()=>[...task.questions.filter(x=>!x.supplementary||x.showFollowup),...custom]
const pending=()=>sections().filter(x=>has(drafts.get(x.id)))
export async function mount(){
 app.innerHTML=loading
 if(path==='/review')await review()
 else{
  task=preview?example:await request('intake')
  if(viewer)return openRecords()
  extra=task.questions.find(x=>x.supplementary)
  // 已提交的自定义原文不对外回显，单独展示管理员要求补交的栏目。
  if(extra?.followup)extra.showFollowup=true
  active=(sections().find(q=>q.followup)||sections().find(q=>!q.filled)||sections()[0]).id
  if(!preview){
   device=await workspace(token,access.startsWith('mine.')?access.slice(5):'',task.title)
   const state=device.saved
   if(state){
    client=state.client||''
    custom.push(...state.custom)
    if(extra&&state.drafts.some(([id])=>id===extra.id))extra.showFollowup=true
    for(const [id,d] of state.drafts){
     if(sections().some(q=>q.id===id))drafts.set(id,{...fresh(),...d})
    }
    for(const [id,d] of state.edits)edits.set(id,{files:[],uploads:new Map(),...d})
    if(sections().some(q=>q.id===state.active)&&!sections().some(q=>q.followup))active=state.active
   }
   device.watch(()=>({
    active,client,custom:custom.filter(q=>!q.filled||has(drafts.get(q.id))),
    drafts:[...drafts].filter(([,draft])=>has(draft)),edits:[...edits]
   }))
   if(device.isPersonal)return openRecords()
  }
  render()
 }
}
function render(){
 const list=sections(),q=list.find(x=>x.id===active)
 if(!drafts.has(active))drafts.set(active,fresh())
 const d=drafts.get(active)
 const done=list.filter(x=>x.filled&&!x.followup).length
 const sample=examples.find(([re])=>re.test(q.label))?.[1]||'例如，南城店周末提供一对一讲解，每场 45 分钟，需提前 48 小时预约。请按实际情况写清时间、对象与限制。'
 if(!$('.fillbody'))app.innerHTML=`<header class="outside-header"><div class="public-title">${brand}${preview?'<small>表单预览，提交不会保存</small>':'<button id="my-records">'+icon('history',16)+'我的提交记录</button>'}</div></header><main class="public">
 <section class="cover"><div class="cover-content"><div class="line">${icon('building-2',16)}${esc(task.company)}</div>
 <h1>${esc(task.title)}</h1><p class="break">${esc(task.intro)}</p>${preview?'':`<p class="deadline">${icon('clock-3',15)} 截止 ${format(task.expires)}</p>`}</div><img src="/folder.png" alt=""></section>
 <div id="receipt-slot" hidden></div>
 <div class="fillbody">
 <div class="card pad filllist"><div class="between"><h2>采集目录</h2><small id="filled-count"></small></div><progress></progress><div class="choices"></div><button class="new-topic" id="new-topic">${icon('plus',17)}添加自定义主题</button>
 <button id="all" class="primary full">${icon('send',16)}<span>提交全部已填内容</span></button>
 </div>
 <form id="submit" class="card pad stack"></form></div></main>`
 const slot=$('#receipt-slot')
 slot.hidden=!lastReceipt
 slot.innerHTML=lastReceipt?.error?`<div class="warnbox break" role="alert">${esc(lastReceipt.error)}</div>`:
  lastReceipt?.success?`<div class="receipt" role="status">${icon('circle-check')}<span class="flex">${esc(lastReceipt.success)}</span>${preview?'':'<button id="view-receipt" class="link">查看记录</button>'}</div>`:''
 $('#filled-count').textContent=done+' / '+list.length+' 已填'
 const track=$('.filllist progress')
 track.max=list.length;track.value=done
 const choices=$('.filllist .choices')
 const previousScroll=choices.scrollTop
 const existing=new Map($$('[data-cat]').map(el=>[Number(el.dataset.cat),el]))
 list.forEach((x,i)=>{
  let item=existing.get(x.id)
  if(!item){
   item=document.createElement('button')
   item.dataset.cat=x.id;item.className='filter-row'
   item.innerHTML='<span class="step-num"></span><span class="flex"></span><span data-ind="'+x.id+'"></span>'
  }
  if(item!==choices.children[i])choices.insertBefore(item,choices.children[i]||null)
  existing.delete(x.id)
  item.setAttribute('aria-pressed',String(active===x.id))
  item.querySelector('.step-num').textContent=String(i+1).padStart(2,'0')
  item.querySelector('.flex').textContent=x.label
  item.disabled=false
 })
 existing.forEach(el=>el.remove())
 choices.scrollTop=previousScroll
 for(const el of $$('#new-topic,#all,#my-records'))el.disabled=false
 const form=$('#submit')
 form.scrollTop=0
 form.innerHTML=`
 <div class="between draft-line"><small id="draft-status" aria-live="polite">${esc(device?.notice())}</small>${preview?'':'<button type="button" class="link" id="discard">清空本栏草稿</button>'}</div>
 <div class="subject"><div class="between"><h2 class="break">${esc(q.label)}</h2>${q.custom?'<button class="link" type="button" id="rename">修改标题</button>':''}</div><p class="muted break">${esc(q.prompt)}</p></div>
 ${q.followup?`<div class="warnbox break"><b>请补充</b>　${esc(q.followup)}</div>`:''}
 <details class="example" open><summary>填写示例</summary><p>${esc(sample)}</p></details>
 <label><span>填写人 <small>选填</small></span><input name="contributor" maxlength="80" value="${esc(client)}" placeholder="姓名或部门"></label>
 <label>文字资料<textarea name="text" rows="4" maxlength="29500" placeholder="输入或粘贴正文，也可以只上传文件">${esc(d.text)}</textarea></label>
 <div><div class="between"><b>图片与文件</b><small id="file-count"></small></div>
 <label class="dropzone">${icon('cloud-upload',26)}<strong>点击多选或拖入文件</strong><span class="muted">支持批量添加，系统会自动分批上传</span>
 <input type="file" id="files" multiple accept=".pdf,.docx,.doc,.xls,.xlsx,.ppt,.pptx,.png,.jpg,.jpeg,.webp,.txt,.md,.csv"></label>
 <div id="missing"></div><div id="attachments"></div></div>
 <details ${d.testQuestion||d.expected?'open':''} class="optional"><summary>验收问题与期望回答（选填）</summary>
 <div class="stack space"><label>学员或代理可能怎么问？<textarea rows="2" name="testQuestion" maxlength="500" placeholder="例如，距离开课还有 36 小时，能预约吗？">${esc(d.testQuestion)}</textarea></label>
 <label>理想的回答要包含哪些要点？<textarea name="expected" rows="3" maxlength="3000" placeholder="例如，需提前 48 小时预约，建议向门店咨询下一场。">${esc(d.expected)}</textarea></label></div></details>
 <progress class="upload-meter" hidden max="100" id="upload-meter"></progress>
 <div class="muted" id="transfer" aria-live="polite">可切换栏目继续填写，完成后再统一提交。同一链接可多次补充。</div>
 <div class="end"><button type="button" id="next">下一栏目 ${icon('arrow-right',15)}</button><button class="primary big" type="submit">${icon('send',17)}${q.filled?'提交补充资料':'提交本栏目'}</button></div>
 `
 if(matchMedia('(min-width:791px)').matches)form.prepend(slot)
 else $('.public .fillbody').before(slot)
 if(!preview){
  $('#my-records').onclick=e=>run(e.currentTarget,openRecords)
  if($('#view-receipt'))$('#view-receipt').onclick=$('#my-records').onclick
  $('#discard').onclick=()=>{
   modal('清空本栏草稿','<p>只清除本机当前栏目的草稿，不影响已提交资料。</p><div class="end space"><button class="danger" id="discard-confirm">确认清空</button></div>')
   $('#discard-confirm').onclick=()=>{
    drafts.delete(active)
    if(q.custom&&!q.filled){custom.splice(custom.indexOf(q),1);active=sections()[0].id}
    dialog.close();render();save(true)
   }
  }
 }
 if(task.textOnly){
  $('.dropzone').innerHTML='<span>云存储尚未启用，暂可提交文字资料。</span>'
 }
 function indicator(){
   $('#all span').textContent='提交全部已填内容'+(pending().length?'（'+pending().length+'）':'')
   for(const item of list){
    const el=$('[data-ind="'+item.id+'"]')
    el.innerHTML=has(drafts.get(item.id))?'<small class="inwork">待提交</small>':item.followup?'<span class="tag warn">待补</span>':item.filled?icon('circle-check',17):active===item.id?icon('chevron-right',16):''
   }
 }
 function fileList(){
   missingFiles(d,$('#missing'),()=>{fileList();save(true)})
   $('#file-count').textContent=d.files.length?d.files.length+' 个文件，共 '+bytes(d.files.reduce((n,f)=>n+f.size,0)):''
   $('#attachments').innerHTML=d.files.map((f,i)=>`<div class="fileline">${icon(f.type.startsWith('image/')?'image':'file')}<span class="flex break">${esc(f.name)} <small>${bytes(f.size)}</small></span><button type="button" data-remove="${i}" aria-label="移除附件" class="square ghost">${icon('x')}</button></div>`).join('')
   $$('[data-remove]').forEach(b=>b.onclick=()=>{const [removed]=d.files.splice(Number(b.dataset.remove),1);d.uploads.delete(removed);fileList();save(true)})
   indicator()
 }
 fileList()
 form.oninput=e=>{
   const name=e.target.name
   if(name==='contributor')client=e.target.value
   else if(['text','expected','testQuestion'].includes(name))d[name]=e.target.value
   indicator();save()
 }
 function addFiles(files){
  for(const f of files){
   if(!f.size||f.size>sizeLimit||!/\.(pdf|docx?|xlsx?|pptx?|png|jpe?g|webp|txt|md|csv)$/i.test(f.name)){toast(f.name+' 为空、格式不支持或超过 512 MB',true);continue}
   if(!d.files.some(x=>x.name===f.name&&x.size===f.size&&x.lastModified===f.lastModified)){d.files.push(f);reselected(d,[f])}
  }
  fileList();save(true)
 }
 if($('#files'))$('#files').onchange=e=>{addFiles(e.target.files);e.target.value=''}
 $('.dropzone').ondragover=e=>e.preventDefault()
 $('.dropzone').ondrop=e=>{e.preventDefault();if(!sending&&!task.textOnly)addFiles(e.dataTransfer.files)}
 function choose(id){
  active=id;lastReceipt=null;render()
  if(matchMedia('(max-width:790px)').matches)form.scrollIntoView({block:'start',behavior:'instant'})
 }
 $$('[data-cat]').forEach(b=>b.onclick=()=>choose(Number(b.dataset.cat)))
 const next=list[list.indexOf(q)+1]
 $('#next').hidden=!next
 $('#next').onclick=()=>choose(next.id)
 function customForm(rename){
  modal(rename?'修改主题':'添加自定义主题',`<form id="custom" class="stack"><label>主题名称<input id="topic" autofocus required maxlength="64" placeholder="例如，加盟政策、产品手册、节日活动" value="${rename?esc(q.label):''}"></label><button class="primary">${rename?'保存':'添加并填写'}</button></form>`)
  $('#custom').onsubmit=e=>{
    e.preventDefault();const label=$('#topic').value.trim()
    if(!label)return
    if(rename)q.label=label
    else{active=-1-crypto.getRandomValues(new Uint32Array(1))[0];custom.push({id:active,label,prompt:'填写您希望补充的内容，可以添加文字和附件。',custom:true})}
    dialog.close();choose(active);save(true)
  }
 }
 $('#new-topic').onclick=()=>customForm(false)
 if($('#rename'))$('#rename').onclick=()=>customForm(true)
 form.onsubmit=e=>{e.preventDefault();send([q],form.querySelector('[type=submit]'))}
 $('#all').onclick=e=>send(pending(),e.currentTarget)
}
async function send(rows,btn){
 if(sending)return
 if(!rows.length||rows.some(q=>!has(drafts.get(q.id))))return toast('请先填写资料或选择附件',true)
 const incomplete=rows.find(q=>drafts.get(q.id).missing?.length)
 if(incomplete)return toast('请先在“'+incomplete.label+'”重新选择附件或确认放弃',true)
 const weak=rows.find(q=>{const d=drafts.get(q.id);return !d.text.trim()&&!d.files.length&&!(d.testQuestion.trim()&&d.expected.trim())})
 if(weak)return toast('请补全“'+weak.label+'”的问答，或添加文字、附件',true)
 await run(btn,async()=>{
  sending=true
  const previous=active,controls=$$('#my-records,#view-receipt,#submit input,#submit textarea,#submit button,[data-cat],#all,#new-topic')
  controls.forEach(el=>el.disabled=true)
  let ok=0,receipt=''
  try{
   for(const q of rows){
    const d=drafts.get(q.id)
    if(!preview){
     do{
      let n=0,total=0
      for(const f of d.files){
        if(n>=6||(n>0&&total+f.size>60*1024*1024))break
        total+=f.size;n++
      }
      const batch=d.files.slice(0,n)
      const prefix=q.custom?'【自定义主题】'+q.label+'\n':''
      const continuation=d.slice&&batch.length&&!d.text.trim()?'附件续传 · '+q.label+'（第 '+(d.slice+1)+' 批）':''
      const fields={questionId:String(q.custom?(extra?.id||task.questions[0].id):q.id),requestKey:d.requestKey,contributor:client,
       text:prefix+continuation+d.text,testQuestion:d.testQuestion,expected:d.expected}
      let body
      const progress=(note,value)=>{
       const bar=$('#upload-meter')
       bar.hidden=value===undefined
       if(!bar.hidden)bar.value=value
       $('#transfer').textContent=q.label+'　'+note
       if(btn.id==='all')$('#all span').textContent='正在提交 '+(ok+1)+' / '+rows.length
      }
      if(task.kodo){
        const receipts=[]
        for(const file of batch)receipts.push(await uploadCloud(file,fields,d,progress,receipts.length,batch.length))
        body={...fields,receipts}
      }else{
        body=new FormData()
        Object.entries(fields).forEach(([k,v])=>body.set(k,v))
        batch.forEach(f=>body.append('files',f))
      }
      progress('正在提交第 '+(d.slice+1)+' 批')
      // 仅在服务端确认本次正文和附件与已收版本一致后清除草稿。
      await save(true)
      let result
      try{result=await request('intake',body)}
      catch(error){
       if(error.conflict){d.requestKey=key();d.uploads.clear();await save(true)}
       throw error
      }
      receipt=result.id.slice(0,8).toUpperCase()
      d.files.splice(0,batch.length)
      d.text='';d.testQuestion='';d.expected=''
      delete d.attempt
      d.uploads.clear();d.slice++;d.requestKey=key();save(true)
     }while(has(d))
    }
    if(q.custom&&extra){extra.filled=true;extra.followup=''}
    q.filled=true;q.followup='';drafts.delete(q.id);ok++
   }
   lastReceipt={success:preview?'预览完成，共 '+ok+' 个栏目，未上传或保存。':'已收到 '+ok+' 个栏目的资料。最近回执 '+receipt+'，可继续补充。'}
   active=(sections().find(q=>q.followup)||sections().find(x=>!x.filled)||sections().find(x=>x.id===previous)||sections()[0]).id
  }catch(e){
   active=rows[ok]?.id??previous
   const batches=drafts.get(active)?.slice||0
   const completed=(ok?'已完成 '+ok+' 个栏目。':'')+(batches?'当前栏目已收到 '+batches+' 批。':'')
   lastReceipt={error:'提交中断。'+completed+'未完成的内容已保留在当前页面，请勿刷新，确认后重试。'+e.message}
  }finally{
   sending=false;render();await save(true);if(matchMedia('(max-width:790px)').matches)window.scrollTo({top:0,behavior:'smooth'})
  }
 })
}
async function uploadCloud(file,fields,d,progress,offset,total){
 let state=d.uploads.get(file)
 if(!state||state.requestKey!==fields.requestKey||state.until<Date.now()+10000){
  const ticket=await request('upload-ticket',{name:file.name,size:file.size,questionId:Number(fields.questionId),requestKey:fields.requestKey})
  state={ticket,requestKey:fields.requestKey,index:0,until:Math.min(ticket.expiry,Date.now()+(ticket.parts?3500000:850000))}
  d.uploads.set(file,state)
 }
 const {ticket}=state
 const parts=ticket.parts||[ticket]
 while(state.index<parts.length){
  const i=state.index,part=parts[i]
  const report=()=>progress('附件 '+(offset+1)+' / '+total+'　'+file.name+(parts.length>1?'（分片 '+(i+1)+' / '+parts.length+'）':''),Math.round(100*(offset+state.index/parts.length)/total))
  report()
  const segment=ticket.parts?file.slice(i*ticket.chunkSize,(i+1)*ticket.chunkSize):file
  const k=await crypto.subtle.importKey('raw',b64(part.fileKey),{name:'AES-GCM'},false,['encrypt'])
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv:b64(part.iv),additionalData:new TextEncoder().encode(part.key)},k,await segment.arrayBuffer())
  const data=new FormData()
  data.append('token',part.token);data.append('key',part.key);data.append('file',new Blob([ciphertext],{type:'application/octet-stream'}),'upload.bin')
  const response=await fetch(ticket.endpoint,{method:'POST',body:data,credentials:'omit',redirect:'error'})
  if(!response.ok&&response.status!==614)throw Error('云端上传中断，请检查网络后重试')
  state.index++;report();save(true)
 }
 return ticket.receipt
}
async function review(){
 const data=preview?{company:'大健康企业',title:'企业知识',samples:[
  {query:'距离体验课还有 36 小时，现在还能预约吗？',answer:'南城店的体验课需要至少提前 48 小时预约。现在距离开课还有 36 小时，已过常规预约时限。您可以联系门店确认下一场的时间。',source:'体验课预约须知，第 2 页',result:'pending'},
  {query:'初次到店可以安排一对一讲解吗？',answer:'可以。请在预约时说明希望安排一对一讲解，具体名额以门店确认为准。',source:'门店接待流程，第 3 节',result:'pending'}]}:await api('review',undefined,token)
 app.innerHTML=`<header class="outside-header"><div class="public-title">${brand}<small>${preview?'样例预览，反馈不会保存':'效果验收'}</small></div></header><main class="public narrow">
 <section class="cover"><div class="cover-content"><div class="line">${icon('circle-check',17)}${esc(data.company)}</div><h1>问答效果验收</h1><p class="break">${esc(data.title)}　共 ${data.samples.length} 组问答</p><p class="deadline">${preview?'以下为演示样例，未调用真实模型。':'请逐条核对回答和依据，并留下修改建议。'}</p></div><img src="/folder.png" alt=""></section>
 ${data.samples.map((s,i)=>`<form class="card pad stack" data-review="${i}">
 <div class="between"><span class="tag">问题 ${i+1} / ${data.samples.length}</span><span class="result tag ${s.result==='accepted'?'good':''}">${{accepted:'符合预期',pending:'待评价',change:'需要修改'}[s.result]}</span></div>
 <h2 class="break">${esc(s.query)}</h2><div class="callout break">${esc(s.answer)}</div>
 <p class="muted break">依据　${esc(s.source)}</p>
 <label>反馈意见<textarea placeholder="需要调整时，请写明原因或建议" maxlength="2000" rows="3">${esc(s.comment)}</textarea></label>
 <div class="line"><button type="submit" value="accepted" class="primary">${icon('thumbs-up',16)}符合预期</button><button type="submit" value="change">${icon('pencil',16)}需要修改</button></div>
 </form>`).join('')||blank('file-clock','暂未发布样例')}</main>`
 $$('[data-review]').forEach(f=>f.onsubmit=e=>{
  e.preventDefault()
  const s=data.samples[Number(f.dataset.review)],result=e.submitter.value,comment=f.querySelector('textarea').value.trim()
  if(result==='change'&&!comment)return toast('请填写修改意见',true)
  run(e.submitter,async()=>{
   const other=[...f.querySelectorAll('button')].find(b=>b!==e.submitter)
   other.disabled=true
   try{if(!preview)await api('review',{id:s.id,result,comment},token)
    const el=f.querySelector('.result')
    el.className='result tag '+(result==='accepted'?'good':'warn');el.textContent=result==='accepted'?'符合预期':'需要修改'
    toast(preview?'预览完成，未保存反馈':'反馈已保存')
   }finally{other.disabled=false}
  })
 })
}

async function openRecords(){
 const ticket=++refreshId
 const rows=await request('records')
 if(ticket!==refreshId||sending)return
 const back=async()=>{
  const id=++refreshId
  const next=await request('intake')
  if(id!==refreshId)return
  task=next;extra=next.questions.find(x=>x.supplementary)
  if(extra&&(extra.followup||has(drafts.get(extra.id))))extra.showFollowup=true
  if(!sections().some(q=>q.id===active))active=sections()[0].id
  lastReceipt=null;render();window.scrollTo(0,0)
 }
 const fetchFile=(id,file,inline)=>fetch('/api/records/'+id+'/'+file+(inline?'?preview=1':''),{
  headers:{'X-Form-Key':token,'X-Collector':'1',...headers()},redirect:'error'
 })
 renderRecords({task,rows,viewer,device,request,fetchFile,refresh:openRecords,back,
  edit:row=>editRecord(row,{edits,save,commit:commitEdit,refresh:openRecords,textOnly:task.textOnly})})
 window.scrollTo(0,0)
}
async function commitEdit(row,d,progress){
 const fields={questionId:String(row.question.id),requestKey:d.requestKey,contributor:d.contributor,text:d.text,
  testQuestion:d.testQuestion,expected:d.expected,editId:row.id,revision:String(d.revision),keep:JSON.stringify(d.kept)}
 let body
 if(task.kodo){
  const receipts=[]
  for(const f of d.files)receipts.push(await uploadCloud(f,fields,d,progress,receipts.length,d.files.length))
  body={...fields,receipts}
 }else{
  body=new FormData()
  Object.entries(fields).forEach(([k,v])=>body.set(k,v))
  d.files.forEach(f=>body.append('files',f))
 }
 progress('正在保存修改')
 d.attempted=true;edits.set(row.id,d);await save(true)
 await request('intake',body)
}
