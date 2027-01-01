import {app,esc} from './app.js'

const valid=key=>/^[a-f0-9]{64}$/.test(key||'')
const newKey=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('')
function openDB(){
 return new Promise((resolve,reject)=>{
  const request=indexedDB.open('kc-drafts',1)
  request.onupgradeneeded=()=>request.result.createObjectStore('forms')
  request.onsuccess=()=>resolve(request.result)
  request.onerror=request.onblocked=()=>reject(new Error('草稿存储不可用'))
 })
}
function disk(db,id,operation,value){
 return new Promise((resolve,reject)=>{
  const tx=db.transaction('forms',operation==='get'?'readonly':'readwrite')
  const table=tx.objectStore('forms')
  const request=operation==='put'?table.put(value,id):table[operation](id)
  tx.oncomplete=()=>resolve(request.result)
  tx.onabort=tx.onerror=()=>reject(tx.error)
 })
}
export async function workspace(token,personal,title){
 const device='kc-writer:'+token.split('.')[0]
 let key,persistent=true
 try{key=localStorage.getItem(device)}catch{persistent=false}
 if(personal){
  if(!valid(personal))throw Error('个人管理链接不完整，请重新复制')
  history.replaceState({},'',location.pathname+'#'+token)
  if(personal!==key){
   const accept=await new Promise(resolve=>{
    app.innerHTML='<main class="public narrow"><section class="card pad stack"><h1>'+esc(title)+'</h1><p>这是个人管理链接。继续后，这台设备将能查看和修改链接所属人的提交记录。仅在自己的设备上使用。</p>'+
     (valid(key)?'<div class="warnbox">当前设备已绑定另一位填写人。请先保管好原来的个人管理链接，再切换身份。</div>':'')+
     '<div class="end"><button id="stay">返回填写页</button><button class="primary" id="restore">使用个人管理链接</button></div></section></main>'
    document.querySelector('#restore').onclick=()=>resolve(true)
    document.querySelector('#stay').onclick=()=>resolve(false)
   })
   if(accept){
    const check=await fetch('/api/records',{headers:{'X-Collector':'1','X-Form-Key':token,'X-Submitter-Key':personal}})
    if(!check.ok||!(await check.json()).length)throw Error('未找到对应的个人记录，请检查管理链接')
    key=personal
   }
  }
 }
 if(!valid(key))key=newKey()
 try{localStorage.setItem(device,key)}catch{persistent=false}
 const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token+':'+key)))
 const id='kc-draft:'+Array.from(hash,n=>n.toString(16).padStart(2,'0')).join('')
 let db,saved,dirty=false,timer,seq=0,notice=''
 try{db=await openDB();saved=await disk(db,id,'get')}catch{}
 try{
  const fallback=JSON.parse(localStorage.getItem(id)||'null')
  if(fallback&&(!saved||fallback.time>saved.time)){
   saved=fallback
   notice='已恢复文字草稿，请重新选择未保存的附件。'
  }
 }catch{}
 if(saved&&Date.now()-saved.time>30*86400000){
  saved=null
  if(db)await disk(db,id,'delete').catch(()=>{})
  try{localStorage.removeItem(id)}catch{}
 }
 if(saved&&!notice)notice='已恢复本机草稿'
 if(!persistent)notice='浏览器未允许保存个人身份，请在提交后复制个人管理链接。'
 let snapshot
 function show(value){
  notice=value
  const el=document.querySelector('#draft-status')
  if(el)el.textContent=value
 }
 async function flush(){
  clearTimeout(timer)
  if(!snapshot)return
  const ticket=++seq
  const state=snapshot()
  const value=state?{...state,time:Date.now()}:null
  try{
   if(!db||!persistent)throw Error()
   await disk(db,id,value?'put':'delete',value)
   if(ticket!==seq)return
   try{localStorage.removeItem(id)}catch{}
   dirty=false;show(value?'草稿已自动保存到本机':'')
  }catch{
   if(ticket!==seq)return
   try{
    if(!persistent)throw Error()
    if(value){
     const light=JSON.stringify(value,(k,v)=>k==='files'||k==='attempt'||k==='uploads'?undefined:v)
     localStorage.setItem(id,light)
    }else localStorage.removeItem(id)
    show(value?'本机仅能保存文字草稿，关闭前请先提交附件。':'')
    dirty=!!value
   }catch{show('无法保存本机草稿，请在关闭前完成提交并保管个人管理链接。');dirty=!!value}
  }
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
 window.addEventListener('storage',e=>{if(e.key===device&&e.newValue!==key)location.reload()})
 return {
  saved,headers:{'X-Submitter-Key':key},isPersonal:personal===key,
  link:location.origin+'/fill#'+token+'~mine.'+key,
  watch:fn=>{snapshot=fn},save,notice:()=>notice,
  async forget(){
   clearTimeout(timer);seq++;dirty=false;snapshot=null
   if(db)await disk(db,id,'delete')
   try{localStorage.removeItem(id);localStorage.removeItem(device)}catch{}
   location.replace('/fill#'+token)
   location.reload()
  }
 }
}
