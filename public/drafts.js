import {app,esc} from './app.js'

const valid=key=>/^[a-f0-9]{64}$/.test(key||'')
const newKey=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('')
const empty=()=>({drafts:[],edits:[],custom:[],client:''})
const groupNames=['drafts','edits','custom']
const entries=(state,group)=>new Map(group==='custom'?state.custom.map(q=>[q.id,q]):state[group])
const signature=d=>JSON.stringify(d,(_,v)=>v instanceof File?[v.name,v.size,v.lastModified,v.type]:v instanceof Map?[...v]:v)
function fingerprints(state){
 return Object.fromEntries(groupNames.map(group=>[group,new Map([...entries(state,group)].map(([k,v])=>[k,signature(v)]))]))
}
class Conflict extends Error{}
function merge(local,previous,remote){
 const result={...remote,active:local.active,time:Math.max(Date.now(),(remote.time||0)+1)}
 if(local.client!==previous.client)result.client=local.client
 for(const group of groupNames){
  const base=previous.groups[group],latest=entries(remote,group),next=entries(local,group)
  for(const id of new Set([...base.keys(),...next.keys()])){
   const wanted=signature(next.get(id)),before=base.get(id)
   if(before===wanted)continue
   const stored=signature(latest.get(id))
   if(stored!==before&&stored!==wanted&&(!previous.disk||stored!==previous.disk[group].get(id)))throw new Conflict()
   if(next.has(id))latest.set(id,next.get(id))
   else latest.delete(id)
  }
  result[group]=group==='custom'?[...latest.values()]:[...latest]
 }
 if(!result.drafts.length&&!result.edits.length&&!result.custom.length)return null
 return result
}
function onlyText(value){
 if(!value)return null
 const light=d=>{
  const {files=[],attempt,uploads,...fields}=d
  return {...fields,missing:[...(d.missing||[]),...files.map(f=>({name:f.name,size:f.size}))]}
 }
 return {...value,drafts:value.drafts.map(([k,v])=>[k,light(v)]),edits:value.edits.map(([k,v])=>[k,light(v)])}
}
export function reselected(d,files){
 for(const file of files){
  const i=d.missing?.findIndex(x=>x.name===file.name&&x.size===file.size)??-1
  if(i>=0)d.missing.splice(i,1)
 }
}
export function missingFiles(d,host,change){
 host.replaceChildren()
 if(!d.missing?.length)return
 host.innerHTML='<div class="warnbox break">以下附件未能在本机保存，请重新选择，或确认不再上传。<br>'+
  d.missing.map(f=>esc(f.name)).join('、')+'<div><button type="button" class="link">确认放弃这些附件</button></div></div>'
 host.querySelector('button').onclick=()=>{d.missing=[];change()}
}
function openDB(){
 return new Promise((resolve,reject)=>{
  const request=indexedDB.open('kc-drafts',1)
  request.onupgradeneeded=()=>request.result.createObjectStore('forms')
  request.onsuccess=()=>resolve(request.result)
  request.onerror=request.onblocked=()=>reject(new Error('草稿存储不可用'))
 })
}
function stored(id,full){
 const lite=JSON.parse(localStorage.getItem(id)||'null')
 const latest=lite&&(!full||lite.time>full.time)?lite:full
 if(!latest||latest.deleted||Date.now()-latest.time>30*86400000)return null
 // 老版本降级快照没有记录缺少哪些附件，编辑时必须再次确认。
 if(latest===lite){
  for(const [,d] of latest.edits)if(!d.missing)d.missing=[{name:'旧版草稿中的待确认附件'}]
 }
 return latest
}
// 同一读写事务内复核当前快照，只合并本页实际变动的栏目和编辑记录。
function transaction(db,id,update){
 return new Promise((resolve,reject)=>{
  const tx=db.transaction('forms',update?'readwrite':'readonly')
  const store=tx.objectStore('forms'),req=store.get(id)
  let result
  req.onsuccess=()=>{
   try{
    result=stored(id,req.result)
    if(update){
     result=update(result)
     if(result)store.put(result,id)
     else store.delete(id)
    }
   }catch(error){reject(error);tx.abort()}
  }
  tx.oncomplete=()=>resolve(result)
  tx.onabort=tx.onerror=()=>reject(tx.error)
 })
}
function exclusive(id,work){
 return navigator.locks?navigator.locks.request(id,work):work()
}
async function draftId(token,key){
 const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token+':'+key)))
 return 'kc-draft:'+Array.from(hash,n=>n.toString(16).padStart(2,'0')).join('')
}
export async function workspace(token,personal,title){
 const device='kc-writer:'+token.split('.')[0]
 let key,persistent=true,temporary=false,db
 try{db=await openDB()}catch{}
 try{
  key=await exclusive(device,()=>{
   const prior=localStorage.getItem(device)
   if(valid(prior))return prior
   const created=newKey()
   localStorage.setItem(device,created)
   return created
  })
 }catch{persistent=false;key=newKey()}
 async function read(id){
  if(db)try{return await transaction(db,id)}catch{}
  try{return stored(id,null)}catch{return null}
 }
 if(personal){
  if(!valid(personal))throw Error('个人管理链接不完整，请重新复制')
  history.replaceState({},'',location.pathname+'#'+token)
  if(personal!==key){
   const oldKey=key
   const previous=await read(await draftId(token,key))
   const accept=await new Promise(resolve=>{
    app.innerHTML='<main class="public narrow"><section class="card pad stack"><h1>'+esc(title)+'</h1><p>这是个人管理链接。持有人可以查看和修改相应的资料，请仅在自己的设备上使用。</p>'+
     (previous?'<div class="warnbox">本机有未提交草稿。本次将临时使用个人链接，重新打开原填写链接即可继续原草稿。</div>':'<p>继续后这台设备将使用新的填写身份，请先保管原个人管理链接。</p>')+
     '<div class="end"><button id="stay">返回填写页</button><button class="primary" id="restore">使用个人管理链接</button></div></section></main>'
    document.querySelector('#restore').onclick=()=>resolve(true)
    document.querySelector('#stay').onclick=()=>resolve(false)
   })
   if(accept){
    const check=await fetch('/api/records',{headers:{'X-Collector':'1','X-Form-Key':token,'X-Submitter-Key':personal}})
    if(!check.ok||!(await check.json()).length)throw Error('未找到对应的个人记录，请检查管理链接')
    key=personal
    temporary=!!previous||!!(await read(await draftId(token,oldKey)))
    if(!temporary&&persistent){
     try{
      if(localStorage.getItem(device)===oldKey)localStorage.setItem(device,key)
      else temporary=true
     }catch{persistent=false}
    }
   }
  }
 }
 const id=await draftId(token,key)
 const saved=await read(id)
 let previous={client:saved?.client||'',groups:fingerprints(saved||empty())}
 let dirty=false,timer,seq=0,snapshot,queue=Promise.resolve()
 let notice=saved?'已恢复本机草稿':''
 if(!persistent)notice='无法保存个人身份，提交后请复制个人管理链接。'
 if(temporary)notice='临时使用个人链接，原填写身份和草稿已保留。'
 function show(value){
  notice=value
  const el=document.querySelector('#draft-status')
  if(el)el.textContent=value
 }
 async function persist(local,ticket){
  if(!persistent)throw Error()
  const combine=remote=>merge(local,previous,remote||empty())
  let value,limited=false
  await exclusive(id,async()=>{
   try{
    if(!db)throw Error()
    value=await transaction(db,id,combine)
    localStorage.removeItem(id)
   }catch(e){
    if(e instanceof Conflict)throw e
    const current=await read(id)
    value=onlyText(combine(current))
    limited=true
    localStorage.setItem(id,JSON.stringify(value||{deleted:true,time:Math.max(Date.now(),(current?.time||0)+1)}))
   }
  })
  const groups=fingerprints(local)
  // 降级存储的文件仅保留清单，后续比较以写入的清单为准。
  previous={client:local.client,groups,disk:limited?fingerprints(onlyText(local)):groups}
  if(ticket!==seq)return
  dirty=false
  const own=local.drafts.length||local.edits.length||local.custom.length
  show(own?(limited?'本机仅保存文字，关闭页面后需重选附件。':'草稿已自动保存到本机'):'')
 }
 function flush(){
  clearTimeout(timer)
  if(!snapshot)return
  const ticket=++seq
  const local=structuredClone(snapshot()||empty())
  queue=queue.then(()=>persist(local,ticket)).catch(e=>{
   if(ticket===seq)show(e instanceof Conflict?'另一页面已修改同一草稿。本页未覆盖它，请先保留当前内容再刷新。':'本机草稿未保存，请勿关闭页面。')
  })
  return queue
 }
 function save(immediate=false){
  dirty=true;seq++;clearTimeout(timer)
  if(immediate)return flush()
  show('正在保存草稿…')
  timer=setTimeout(flush,230)
 }
 window.addEventListener('pagehide',()=>{if(dirty)flush()})
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&dirty)flush()})
 window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}})
 window.addEventListener('storage',e=>{if(!temporary&&e.key===device&&e.newValue!==key)location.reload()})
 return {
  saved,headers:{'X-Submitter-Key':key},isPersonal:personal===key,
  link:location.origin+'/fill#'+token+'~mine.'+key,
  watch:fn=>{snapshot=fn},save,notice:()=>notice,temporary,
  async forget(){
   clearTimeout(timer);seq++;dirty=false;snapshot=null
   await queue
   if(db)await transaction(db,id,()=>null)
   try{localStorage.removeItem(id);if(!temporary&&localStorage.getItem(device)===key)localStorage.removeItem(device)}catch{}
   location.replace('/fill#'+token)
   location.reload()
  }
 }
}
