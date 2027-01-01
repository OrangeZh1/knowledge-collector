import {app,$,$$,esc,icon,format,bytes,run,toast,modal,dialog,blank} from './app.js'

import {missingFiles,reselected} from './drafts.js'
const states={submitted:'已提交',modified:'已修改',confirmed:'已确认',requested:'申请修改中',supplement:'待补充',withdrawn:'已撤回'}
const actions={history:'版本记录',edit:'修改',withdraw:'撤回',request:'申请修改',confirm:'确认资料',supplement:'要求补充',reopen:'开放修改'}
const labels={contributor:'填写人',text:'文字资料',testQuestion:'验收问题',expected:'期望回答'}
const editable=r=>['submitted','supplement','modified'].includes(r.status)
export function badge(r){
 const tone=r.status==='confirmed'?'good':r.status==='withdrawn'?'closed':['supplement','requested'].includes(r.status)?'warn':''
 return '<span class="tag '+tone+'">'+esc(states[r.status])+'</span>'
}
export function actionBar(row,admin=false){
 const names=['history']
 if(admin&&row.status!=='withdrawn'){
  if(row.status!=='confirmed')names.push('confirm')
  if(row.canSupplement)names.push('supplement')
  if(['confirmed','requested'].includes(row.status))names.push('reopen')
 }else if(!admin&&editable(row))names.push('edit','withdraw')
 else if(!admin&&row.status==='confirmed')names.push('request')
 return '<div class="end record-actions">'+(admin&&row.canSupplement===false&&row.status!=='withdrawn'?'<small>无个人归属，请在栏目中填写补充要求</small>':'')+names.map(a=>'<button type="button" data-entry="'+row.id+'" data-action="'+a+'" class="'+
   (a==='withdraw'?'link danger':a==='confirm'||a==='edit'?'primary':'')+'">'+
   (a==='edit'&&row.status==='supplement'?'补充资料':actions[a])+'</button>').join('')+'</div>'
}
function fileMarkup(f){
 const preview=f.kind==='image'||/\.(pdf|txt|md|csv)$/i.test(f.filename)
 return '<div class="fileline">'+icon(f.kind==='image'?'image':'file',18)+'<span class="flex break">'+esc(f.filename)+' <small>'+bytes(f.size)+'</small></span>'+
  (preview?'<button type="button" class="link" data-preview="'+f.id+'">预览</button>':'')+
  '<button type="button" class="link" data-download="'+f.id+'">下载</button></div>'
}
function content(row){
 return (row.text?'<p class="break record-text">'+esc(row.text)+'</p>':'')+
  (row.testQuestion||row.expected?'<div class="callout break"><b>验收问题</b>　'+esc(row.testQuestion||'未填写')+'\n<b>期望回答</b>　'+esc(row.expected||'未填写')+'</div>':'')+
  row.files.map(fileMarkup).join('')
}
function bindFiles(host,rows,fetchFile){
 host.querySelectorAll('[data-download],[data-preview]').forEach(b=>b.onclick=()=>run(b,async()=>{
  const id=b.dataset.download||b.dataset.preview
  const row=rows.find(r=>r.files.some(f=>f.id===id))
  const f=row.files.find(a=>a.id===id)
  const preview=!!b.dataset.preview
  const response=await fetchFile(row.id,id,preview)
  if(!response.ok)throw Error('无法读取附件，请刷新后重试')
  const blob=await response.blob()
  const pdf=/\.pdf$/i.test(f.filename)
  const url=URL.createObjectURL(preview&&pdf?blob.slice(0,blob.size,'application/pdf'):blob)
  if(!preview){
   const a=document.createElement('a')
   a.href=url;a.download=f.filename
   document.body.appendChild(a);a.click();a.remove()
   setTimeout(()=>URL.revokeObjectURL(url),60000)
   return
  }
  const view=document.createElement('dialog')
  view.className='kc-preview'
  view.innerHTML='<header class="between"><h2 class="cut flex">'+esc(f.filename)+'</h2><button type="button">关闭</button></header>'
  const el=document.createElement(f.kind==='image'?'img':pdf?'iframe':'pre')
  if(f.kind==='image'||pdf){el.src=url;el.title=f.filename}
  else el.textContent=await blob.slice(0,300000).text()+(blob.size>300000?'\n…请下载查看全文':'')
  view.appendChild(el)
  view.querySelector('button').onclick=()=>view.close()
  view.onclose=()=>{URL.revokeObjectURL(url);view.remove()}
  document.body.appendChild(view);view.showModal()
 }))
}
function versions(entry,fetchFile){
 const rows=[entry,...entry.versions.map(v=>({...v,id:entry.id}))]
 function changes(a,b){
  const names=Object.keys(labels).filter(k=>(a[k]||'')!==(b[k]||'')).map(k=>labels[k])
  const diff=(x,y)=>x.files.filter(f=>!y.files.some(g=>g.id===f.id)).map(f=>f.filename)
  const add=diff(a,b),del=diff(b,a)
  if(add.length)names.push('新增附件 '+add.join('、'))
  if(del.length)names.push('移除附件 '+del.join('、'))
  return esc(names.join(' · ')||'内容无变更')
 }
 modal('版本记录','<div class="stack version-list">'+rows.map((r,i)=>
  '<details class="card pad" '+(i<2?'open':'')+'><summary><b>第 '+r.version+' 版'+(i?'':' · 当前')+'</b>　'+format(r.savedAt||r.updatedAt)+'　'+badge(r)+'</summary>'+
  (rows[i+1]?'<p class="delta break">与上一版相比　'+changes(r,rows[i+1])+'</p>':'')+
  '<p class="muted break">'+esc(r.contributor||'未署名')+'</p>'+content(r)+
  (r.note?'<p class="warnbox break">'+esc(r.note)+'</p>':'')+'</details>').join('')+'</div>',true)
 bindFiles(dialog,rows,fetchFile)
}
const prompts={confirm:'确认后，填写人需先申请修改才能再次编辑。',withdraw:'撤回后不再计入收集进度及默认导出。你和管理员仍能查看历史记录。',reopen:'允许原填写人重新修改这条资料。',request:'请告诉管理员希望修改的内容。',supplement:'补充要求只向该条资料的填写人展示。'}
export function bindActions(host,rows,{admin=false,request,fetchFile,refresh,edit}){
 host.querySelectorAll('[data-entry]').forEach(button=>button.onclick=()=>run(button,async()=>{
  const {entry,action}=button.dataset
  const row=rows.find(x=>x.id===entry)
  const path=(admin?'entries/':'records/')+row.id
  if(action==='edit')return edit(row)
  if(action==='history'){
   const result=await request(path)
   if(button.isConnected)versions(result,fetchFile)
   return
  }
  const note=action==='supplement'||action==='request'
  modal(actions[action],'<form id="change-record" class="stack"><p>'+prompts[action]+'</p>'+
   (note?'<label>'+(action==='request'?'修改原因':'补充要求')+'<textarea rows="4" name="note" required maxlength="300"></textarea></label>':'')+
   '<div class="end"><button type="submit" class="'+(action==='withdraw'?'danger':'primary')+'">'+(action==='withdraw'?'确认撤回':actions[action])+'</button></div></form>')
  const form=$('#change-record')
  form.onsubmit=e=>{
   e.preventDefault()
   const value=form.elements.namedItem('note')?.value.trim()||''
   if(note&&!value)return toast('请填写说明',true)
   run(form.querySelector('button'),async()=>{
    await request(path,{action,note:value,revision:row.revision})
    if(!form.isConnected)return
    dialog.close();toast('已更新')
    await refresh()
   })
  }
 }))
}
export function showLink(title,link,tip){
 modal(title,'<div class="stack"><p class="warnbox">'+esc(tip)+'</p><input id="private-address" aria-label="'+esc(title)+'" readonly value="'+esc(link)+'"><div class="end"><button class="primary" id="copy-private">'+icon('copy')+'复制链接</button></div></div>')
 $('#copy-private').onclick=e=>run(e.currentTarget,async()=>{
  try{await navigator.clipboard.writeText(link);toast('已复制链接')}
  catch{$('#private-address').select();toast('已选中，请手动复制')}
 })
}
export function renderRecords({task,rows,viewer,device,request,fetchFile,refresh,edit,back}){
 const title=viewer?'企业提交记录':'我的提交记录'
 app.innerHTML='<header class="outside-header"><div class="public-title"><span class="brand"><img src="/mark.svg" width="36" height="36" alt="">知识采集台</span>'+
  (viewer?'<span class="tag">负责人 · 只读</span>':'<button id="fill-back">'+icon('arrow-left',16)+'返回填写</button>')+'</div></header>'+
  '<main class="public narrow"><section class="card pad stack"><div class="between"><h1>'+title+'</h1><button id="history-refresh" class="square" aria-label="刷新记录">'+icon('refresh-cw')+'</button></div>'+
  '<div class="between record-meta"><div class="flex break">'+esc(task.company)+' · '+esc(task.title)+'</div>'+
  (viewer?'':'<div class="line">'+(rows.length?'<button id="personal-copy">'+icon('link',16)+'个人管理链接</button>':'')+'<button class="link" id="leave-device">换人填写</button></div>')+'</div></section>'+
  (device?.temporary?'<p class="warnbox">当前为临时身份。重新打开原填写链接可继续本机原来的草稿。</p>':'')+
  (rows.map(r=>'<article class="card pad my-record"><div class="between"><h2 class="flex break">'+esc(r.question.label)+'</h2>'+badge(r)+'</div>'+
   '<small class="break">'+esc(r.contributor||'未署名')+'　'+format(r.createdAt)+' 提交　·　第 '+r.version+' 版</small>'+
   (!viewer&&r.note?'<div class="warnbox break">'+(r.status==='requested'?'申请原因':'补充要求')+'　'+esc(r.note)+'</div>':'')+
   content(r)+(viewer?'':actionBar(r))+'</article>').join('')||'<section class="card pad">'+blank('inbox',viewer?'暂无有效资料':'暂无个人提交记录。换设备后请打开之前保存的个人管理链接。')+'</section>')+'</main>'
 $('#history-refresh').onclick=e=>run(e.currentTarget,refresh)
 bindFiles(app,rows,fetchFile)
 if(viewer)return
 $('#fill-back').onclick=()=>run($('#fill-back'),back)
 if($('#personal-copy'))$('#personal-copy').onclick=()=>showLink('个人管理链接',device.link,'仅供本人换设备时使用。持有此链接的人可查看并修改你的资料，请勿转发。未提交草稿只保存在当前浏览器。')
 $('#leave-device').onclick=()=>{
  modal('换人填写','<p>请先保存个人管理链接。继续后将清除这台设备上的个人凭证和未提交草稿，已提交的资料会保留。</p><div class="end space"><button id="forget" class="danger">清除本机身份和草稿</button></div>')
  $('#forget').onclick=e=>run(e.currentTarget,()=>device.forget())
 }
 bindActions(app,rows,{request,fetchFile,refresh,edit})
}

export function editRecord(row,{edits,save,commit,refresh,textOnly}){
 const draft=edits.get(row.id)
 if(draft&&draft.revision!==row.revision){
  modal('资料已更新','<div class="stack"><p>本机修改草稿基于旧版本。请先复制需要的文字，再从最新版本开始。</p>'+
   '<pre class="break">'+esc([draft.text,draft.testQuestion,draft.expected].join('\n'))+'</pre><button id="edit-latest">放弃旧草稿，编辑最新版本</button></div>')
  $('#edit-latest').onclick=()=>{edits.delete(row.id);save(true);editRecord(row,{edits,save,commit,refresh,textOnly})}
  return
 }
 const d=draft||{revision:row.revision,contributor:row.contributor,text:row.text,testQuestion:row.testQuestion,expected:row.expected||'',
  kept:row.files.map(f=>f.id),files:[],uploads:new Map(),requestKey:crypto.randomUUID()}
 modal('修改资料 · '+row.question.label,`<form id="edit-record" class="stack">
  ${row.note?'<div class="warnbox break">'+esc(row.note)+'</div>':''}
  <label>填写人<input name="contributor" maxlength="80" value="${esc(d.contributor)}"></label>
  <label>文字资料<textarea rows="5" name="text" maxlength="30000">${esc(d.text)}</textarea></label>
  <div><b>原有附件</b><div id="existing-files"></div></div>
  ${textOnly?'':'<label>添加或替换附件<input type="file" multiple id="add-files" accept=".pdf,.docx,.doc,.xls,.xlsx,.ppt,.pptx,.png,.jpg,.jpeg,.webp,.txt,.md,.csv"></label>'}
  <div id="edit-missing"></div><div id="edit-files"></div>
  <label>验收问题<textarea rows="2" name="testQuestion" maxlength="500">${esc(d.testQuestion)}</textarea></label>
  <label>期望回答<textarea rows="3" name="expected" maxlength="3000">${esc(d.expected)}</textarea></label>
  <small id="draft-status">${draft?'已恢复修改草稿':''}</small><div id="edit-progress" role="status"></div><progress class="upload-meter" hidden max="100" id="edit-meter"></progress>
  <div class="end"><button id="discard-edit" type="button">放弃修改</button><button type="submit" class="primary">保存修改</button></div>
 </form>`,true)
 const form=$('#edit-record')
 function change(){
  if(d.attempted){d.requestKey=crypto.randomUUID();d.attempted=false;d.uploads.clear()}
  edits.set(row.id,d)
  save()
 }
 function draw(){
  missingFiles(d,$('#edit-missing'),()=>{change();draw()})
  $('#existing-files').innerHTML=row.files.map(f=>'<div class="fileline"><span class="flex break">'+esc(f.filename)+'</span><button type="button" data-keep="'+f.id+'" class="link">'+(d.kept.includes(f.id)?'移除':'撤销移除')+'</button></div>').join('')||'<small>无</small>'
  $$('[data-keep]').forEach(b=>b.onclick=()=>{
   const id=b.dataset.keep
   d.kept=d.kept.includes(id)?d.kept.filter(v=>v!==id):[...d.kept,id];change();draw()
  })
  $('#edit-files').innerHTML=d.files.map((f,i)=>'<div class="fileline"><span class="break flex">'+esc(f.name)+' · '+bytes(f.size)+'</span><button type="button" class="link" data-remove-new="'+i+'">移除</button></div>').join('')
  $$('[data-remove-new]').forEach(b=>b.onclick=()=>{const [f]=d.files.splice(Number(b.dataset.removeNew),1);d.uploads.delete(f);change();draw()})
 }
 draw()
 if($('#add-files'))$('#add-files').onchange=e=>{
  const added=Array.from(e.target.files),next=d.files.concat(added);e.target.value=''
  if(next.some(f=>!f.size||f.size>512*1024*1024||!(/\.(pdf|docx?|xlsx?|pptx?|png|jpe?g|webp|txt|md|csv)$/i.test(f.name))))return toast('请检查附件格式和大小',true)
  if(next.length>6||next.length>1&&next.reduce((n,f)=>n+f.size,0)>60*1024*1024)return toast('每次修改最多新增 6 个附件，超过 60 MB 的请单独添加',true)
  reselected(d,added);d.files=next;change();draw()
 }
 form.oninput=e=>{if(Object.hasOwn(labels,e.target.name)){d[e.target.name]=e.target.value;change()}}
 $('#discard-edit').onclick=()=>{edits.delete(row.id);save(true);dialog.close()}
 form.onsubmit=e=>{
  e.preventDefault()
  if(d.missing?.length)return toast('请先重选缺失的附件或明确放弃上传',true)
  if(!d.text.trim()&&!d.files.length&&!d.kept.length&&!(d.testQuestion.trim()&&d.expected.trim()))return toast('请保留文字、附件或完整问答',true)
  const btn=form.querySelector('[type=submit]')
  run(btn,async()=>{
   const controls=[...form.querySelectorAll('input,textarea,button[type=button]'),$('#dismiss')]
   const block=event=>event.preventDefault()
   dialog.addEventListener('cancel',block)
   controls.forEach(el=>el.disabled=true)
   const progress=$('#edit-progress')
   try{
    await commit(row,d,(note,value)=>{
     progress.textContent=note
     const bar=$('#edit-meter')
     bar.hidden=value===undefined
     if(!bar.hidden)bar.value=value
    })
    edits.delete(row.id);await save(true);dialog.close();toast('已保存新版本')
    await refresh()
   }finally{
    dialog.removeEventListener('cancel',block)
    controls.forEach(el=>el.disabled=false)
    progress.textContent=''
   }
  })
 }
}
