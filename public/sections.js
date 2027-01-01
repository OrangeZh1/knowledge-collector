import {app,$,$$,path,params,esc,api,icon,format,toast,run,modal,dialog,blank,loading,bytes,navigate} from './app.js'
import {badge,actionBar,bindActions,showLink} from './records.js'
const templates=[
 ['企业介绍','企业名称、业务范围、品牌特点、服务地区和联系方式。'],
 ['产品与服务','请介绍产品名称、规格、服务流程及价格规则，支持上传说明书或宣传图片。'],
 ['课程与培训','课程大纲、讲义或学习资料。请注明适用版本。'],
 ['常见问答','客户经常问哪些问题？你们通常怎么回答？可按问题分批提交。'],
 ['销售话术','可对外使用的介绍方式和优秀文案。请去掉真实顾客的姓名和联系方式。'],
 ['表述限制','哪些内容仅限内部使用？哪些承诺不能出现在对外文案中？']
]
const createTemplates={health:[0,1,2,3,4,5],product:[1,3,5],blank:[]}
const heading=(name,actions='')=>`<div class="between heading"><h1>${esc(name)}</h1><div class="line">${actions}</div></div>`
const back=`<a href="/projects" class="btn">${icon('arrow-left',16)}返回任务</a>`
let taskId,url,present=''
let page,task,current=params.get('tab')||'input',showShare=params.get('share')==='1',generation=0
let filter={q:'',project:params.get('project')||'',page:1}
export async function view(host){
 if(present!==location.href){
  taskId=params.get('id');url='projects/'+taskId
  current=params.get('tab')||'input';showShare=params.get('share')==='1'
  filter={q:'',project:params.get('project')||'',page:1}
  present=location.href
 }
 page=host
 if(path==='/new')return create()
 if(path==='/inbox')return inbox()
 if(path==='/task')return detail()
 if(path==='/logs'){
  const data=await api('logs')
  page.innerHTML=heading('操作记录')+`<section class="card pad">${data.map(e=>`<div class="listrow"><span class="tile">${icon('activity')}</span><div class="flex"><b>${esc(e.action)}</b><div class="muted break">${esc(e.subject)}</div></div><small>${format(e.createdAt)}</small></div>`).join('')||blank('history','暂无操作记录')}</section>`
 }
}
function create(){
 let type=Object.hasOwn(createTemplates,params.get('template'))?params.get('template'):'health'
 page.innerHTML=`<form id="create" class="stack">${heading('新建采集',back+`<button class="primary" type="submit">${icon('link',17)}生成填写链接</button>`)}
 <div class="builder">
 <section class="card pad stack">
 <h2>基本信息</h2>
 <label>客户名称<input required name="company" maxlength="100" autocomplete="off" placeholder="客户或企业名称"></label>
 <label>采集表标题<input required name="title" maxlength="100" value="企业知识采集表"></label>
 <label>填写说明<textarea name="intro" maxlength="1200" rows="4">请按栏目填写，可分多次提交。上传前请移除顾客个人信息、病历和账号凭据。</textarea></label>
 <label>链接有效期（天）<input required type="number" min="1" max="365" name="days" value="30"></label>
 <small>每个任务有独立链接，关闭链接后已收资料仍会保留。</small>
 </section>
 <section class="card pad stack">
 <div class="between"><h2>采集栏目</h2><small id="counter"></small></div>
 <div class="line" id="templates"><button type="button" data-tpl="health">大健康企业</button><button type="button" data-tpl="product">产品与服务</button><button type="button" data-tpl="blank">自定义</button></div>
 <div id="fields"></div>
 <div class="between"><button type="button" id="add">${icon('plus')}添加栏目</button><a class="btn" href="#create">回到顶部 ${icon('arrow-up',15)}</a></div>
 </section></div></form>`
 const form=$('#create'),fields=$('#fields')
 function update(){
  const n=fields.children.length
  $('#counter').textContent=n+' / 30'
  $('#add').disabled=n>=30
  ;[...fields.children].forEach((el,i)=>{
   el.querySelector('b').textContent=String(i+1).padStart(2,'0')
   el.querySelector('button').disabled=n===1
  })
 }
 function add(label='',prompt=''){
  const box=document.createElement('div')
  box.className='compose'
  box.innerHTML=`<b></b><div class="stack"><input aria-label="栏目名称" required maxlength="80" placeholder="栏目名称" value="${esc(label)}"><textarea rows="2" aria-label="填写提示" maxlength="1200" placeholder="填写提示">${esc(prompt)}</textarea></div><button type="button" class="ghost square" aria-label="移除栏目">${icon('trash-2',17)}</button>`
  box.querySelector('button').onclick=()=>{box.remove();update()}
  fields.appendChild(box);update()
  return box
 }
 function fill(){
  fields.innerHTML=''
  createTemplates[type].forEach(i=>add(...templates[i]))
  if(!fields.children.length)add()
  $$('[data-tpl]').forEach(b=>{b.setAttribute('aria-pressed',String(b.dataset.tpl===type))})
 }
 fill()
 $('#add').onclick=()=>add().querySelector('input').focus()
 $$('[data-tpl]').forEach(b=>b.onclick=()=>{
  if(type===b.dataset.tpl)return
  modal('切换模板',`<p>仅替换当前栏目及填写提示，客户信息会保留。</p><div class="end space"><button id="apply" class="primary">切换模板</button></div>`)
  $('#apply').onclick=()=>{type=b.dataset.tpl;fill();dialog.close()}
 })
 form.onsubmit=e=>{
  e.preventDefault()
  const data=Object.fromEntries(new FormData(form))
  data.days=Number(data.days)
  data.questions=[...fields.children].map(el=>({label:el.querySelector('input').value,prompt:el.querySelector('textarea').value}))
  run(form.querySelector('[type=submit]'),async()=>{const r=await api('projects',data);navigate('/task?id='+r.id+'&share=1',true)})
 }
}
function entry(row,project=false){
 return `<article class="record" data-status="${row.status}">
  <div class="between"><div class="line"><span class="tile">${icon(row.files.length?'paperclip':'file-text')}</span><div><div class="line"><h3>${esc(row.question.label)}</h3>${badge(row)}<small>第 ${row.version} 版</small></div><small>${esc(row.contributor||'未署名')}　${format(row.createdAt)}</small></div></div>
  ${project?`<a href="/task?id=${row.question.project.id}">${esc(row.question.project.company)} ${icon('arrow-up-right',14)}</a>`:''}</div>
  ${row.note?'<div class="warnbox break">'+(row.status==='requested'?'修改申请':'补充要求')+'　'+esc(row.note)+'</div>':''}
  ${row.text?`<div class="break textblock">${esc(row.text)}</div>`:''}
  ${row.testQuestion||row.expected?`<div class="callout"><div class="break"><b>验收问题　</b>${esc(row.testQuestion||'未填写')}</div><div class="break"><b>期望要点　</b>${esc(row.expected||'未填写')}</div></div>`:''}
  ${row.files.map(f=>`<div class="fileline">${f.kind==='image'?`<a href="/api/files/${f.id}/preview" target="_blank" rel="noopener"><img src="/api/files/${f.id}/preview" alt="预览" loading="lazy"></a>`:icon('file',19)}<div class="flex"><div class="break">${esc(f.filename)}</div><small>${bytes(f.size)}</small></div><a href="/api/files/${f.id}" download class="btn">${icon('download',16)}下载</a></div>`).join('')}
  ${!project&&row.status!=='withdrawn'&&row.testQuestion?`<div class="end"><button data-prepare="${row.id}" class="link">录入验收样例 ${icon('arrow-right',15)}</button></div>`:''}
  ${actionBar(row,true)}
 </article>`
}
function manageRecords(host,rows,refresh){
 bindActions(host,rows,{admin:true,request:api,refresh,fetchFile:(_id,file,inline)=>fetch('/api/files/'+file+(inline?'/preview':''))})
}
async function inbox(){
 const ticket=++generation
 const q=new URLSearchParams(filter)
 const result=await api('inbox?'+q)
 if(ticket!==generation)return
 page.innerHTML=heading('收到的资料',`<span class="muted">共 ${result.count} 份</span>`)+`<section class="card pad">
 <form id="filter" class="line toolbar">
 <input type="search" aria-label="关键词" name="q" placeholder="搜索文件、正文、提交人" value="${esc(filter.q)}">
 <select aria-label="采集任务" name="project"><option value="">全部采集任务</option>${result.projects.map(p=>`<option value="${p.id}" ${p.id===filter.project?'selected':''}>${esc(p.company)} / ${esc(p.title)}</option>`).join('')}</select>
 <button class="primary" type="submit">${icon('search',16)}搜索</button><button id="clear" type="button">重置</button>
 </form>
 ${result.rows.map(r=>entry(r,true)).join('')||blank('inbox','没有符合条件的资料')}
 <div class="end space"><button data-pg="-1" ${filter.page<=1?'disabled':''}>上一页</button><span>${filter.page} / ${Math.max(1,Math.ceil(result.count/12))}</span><button data-pg="1" ${filter.page*12>=result.count?'disabled':''}>下一页</button></div></section>`
 manageRecords(page,result.rows,inbox)
 $('#filter').onsubmit=e=>{e.preventDefault();filter={...Object.fromEntries(new FormData(e.currentTarget)),page:1};run($('#filter button[type=submit]'),inbox)}
 $('#clear').onclick=e=>{filter={q:'',project:'',page:1};run(e.currentTarget,inbox)}
 $$('[data-pg]').forEach(b=>b.onclick=()=>{filter.page+=Number(b.dataset.pg);run(b,inbox)})
}
function share(review=false){
 const link=review?task.reviewLink:task.link,kind=review?'review':'fill'
 if(!link)return
 const here=new URL(link)
 const local=['localhost','127.0.0.1'].includes(here.hostname)
 modal(review?'效果验收链接':'客户填写链接',`<div class="stack">
 <div class="callout">${review?'只向指定验收人分享。对方可查看已发布的问答并反馈。':'普通填写链接只展示栏目进度。每位填写人可用自己的凭证管理本人的提交。'}</div>
 ${local?'<p class="warnbox">本机开发链接仅限这台电脑使用。部署后请使用正式域名的链接。</p>':`<img class="qr" alt="访问二维码" src="/api/${url}/qr?kind=${kind}">`}
 <label>${esc(task.company)}<input id="address" readonly value="${esc(link)}"></label>
 <small>到期时间　${format(review?task.reviewExpires:task.expires)}</small>
 <div class="end"><a href="${esc(link)}" target="_blank" rel="noopener" class="btn">${icon('external-link',16)}打开页面</a><button class="primary" id="copy">${icon('copy',16)}复制链接</button></div></div>`)
 $('#copy').onclick=e=>run(e.currentTarget,async()=>{try{await navigator.clipboard.writeText(link);toast('已复制链接')}catch{$('#address').select();toast('已选中，请手动复制')}})
}
function confirmOp(title,content,action,data){
 modal(title,`<p class="break">${esc(content)}</p><div class="end space"><button id="confirm" class="primary">${esc(title)}</button></div>`)
 $('#confirm').onclick=e=>run(e.currentTarget,async()=>{
  await api(url+'/'+action,{revision:task.revision,...data})
  dialog.close();await detail();toast('操作成功')
  if(action==='review-link'&&data.issue)share(true)
 })
}
function prepare(row){
 modal('录入验收样例',`<form id="sample" class="stack">
 <label>客户问题<textarea name="query" required rows="2" maxlength="500">${esc(row?.testQuestion)}</textarea></label>
 ${row?.expected?`<div class="muted break">期望要点　${esc(row.expected)}</div>`:''}
 <label>实际回答<textarea name="answer" required rows="6" maxlength="14000" placeholder="粘贴资料处理后实际试问得到的回答"></textarea></label>
 <label>可公开的依据<input name="source" required maxlength="500" placeholder="例如《活动须知》第 2 页"></label>
 <small>保存为草稿。只有点击发布后，验收人才能查看。</small>
 <div class="end"><button class="primary">保存样例</button></div></form>`,true)
 $('#sample').onsubmit=e=>{
  e.preventDefault();const data=Object.fromEntries(new FormData(e.currentTarget))
  run($('#sample button'),async()=>{await api(url+'/samples',data);current='results';dialog.close();await detail();toast('已保存草稿')})
 }
}
function results(){
 const samples=task.samples
 return `<div class="card pad">
 <div class="between"><div><h2>效果验收</h2><p class="muted">录入处理后的真实问答，选择要向客户展示的样例。</p></div>
 <button id="sample-new" class="primary">${icon('plus')}录入样例</button></div>
 <div class="callout between"><span>${task.reviewLink?'验收链接有效至 '+format(task.reviewExpires):'尚未开放验收'}</span>
 <div class="line">${task.reviewLink?'<button id="review-share">分享链接</button><button class="danger" id="review-close">关闭验收</button>':''}
 <button id="review-issue">${task.reviewLink?'重置链接':'生成验收链接'}</button></div></div>
 ${samples.map(s=>`<article class="record">
 <div class="between"><div class="line"><span class="tag ${s.visible?'good':''}">${s.visible?'已发布':'草稿'}</span><span class="tag ${s.result==='accepted'?'good':s.result==='change'?'warn':''}">${{accepted:'符合预期',change:'需要修改',pending:'待评价'}[s.result]}</span></div>
 <button data-sample="${s.id}">${s.visible?'撤回样例':'发布样例'}</button></div>
 <h3 class="break space">${esc(s.query)}</h3><p class="break textblock">${esc(s.answer)}</p><small class="break">依据　${esc(s.source)}</small>
 ${s.comment?`<p class="break callout">客户反馈　${esc(s.comment)}</p>`:''}</article>`).join('')||blank('message-square-text','还没有验收样例')}
 </div>`
}
async function detail(){
 const ticket=++generation
 const data=await api(url)
 if(ticket!==generation)return
 task=data
 const open=task.state==='open'
 const withdrawn=task.rows.filter(r=>r.status==='withdrawn').length
 const activeTab=current==='results'
 page.innerHTML=heading(task.company,back+`<a class="btn" href="/api/${url}/archive" download>${icon('download',17)}导出 ZIP</a>`+(open?`<button id="share" class="primary">${icon('link',16)}填写链接</button>`:''))
 +`<section class="card pad"><div class="between"><div><div class="line"><h2>${esc(task.title)}</h2><span class="tag ${open?'good':''}">${open?'采集中':task.closed?'已关闭':'已到期'}</span></div>
 <p class="muted">已填 ${task.done} / ${task.total} 个栏目　收到 ${task.entries} 份资料　${format(task.expires)} 到期</p></div>
 <div class="line">${open?'<button id="viewer">'+(task.viewerLink?'查看授权':'授权负责人')+'</button><button id="renew">延期 30 天</button><button id="rotate">重置链接</button><button id="close" class="danger">关闭采集</button>':'<button id="reopen">重新开放</button>'}</div></div></section>
 <div class="navtabs"><button aria-pressed="${!activeTab}" data-tab="input">采集明细</button><button aria-pressed="${activeTab}" data-tab="results">效果验收</button></div>
 ${activeTab?results():`<div class="detail-layout"><div class="card pad"><h2>采集进度</h2><progress value="${task.done}" max="${task.total}"></progress>
 <button class="filter-row" data-filter="0" aria-pressed="true">全部记录 <small>${task.rows.length}</small></button>
  ${withdrawn?'<button class="filter-row" data-filter="-1">已撤回 <small>'+withdrawn+'</small></button>':''}
  ${task.questions.map(q=>`<button class="filter-row" data-filter="${q.id}" aria-pressed="false"><span class="cut">${esc(q.label)}</span><span class="tag ${q.followup?'warn':q._count.entries?'good':''}">${q.followup?'待补':q._count.entries+' 份'}</span></button>`).join('')}</div>
 <div class="card pad" id="entries"></div></div>`}`
 function bind(selector,fn){const el=$(selector);if(el)el.onclick=fn}
 bind('#share',()=>share())
 bind('#viewer',()=>{
  const viewer=task.viewerLink
  modal('负责人查看权限','<div class="stack"><p>该链接可查看本任务全部有效资料及附件，仅供指定负责人使用，不可修改。关闭或重置授权后旧链接失效。</p>'+
   (viewer?'<input id="viewer-link" aria-label="负责人链接" readonly value="'+esc(viewer)+'">':'')+
   '<div class="end">'+(viewer?'<button class="danger" id="viewer-close">关闭授权</button><button id="viewer-copy">复制链接</button>':'')+
   '<button class="primary" id="viewer-issue">'+(viewer?'重置授权链接':'确认授权并生成链接')+'</button></div></div>')
  const change=(issue,btn)=>run(btn,async()=>{
   const rev=task.viewerRev
   const currentUrl=url
   await api(currentUrl+'/viewer',{issue,viewerRev:rev})
   if(url!==currentUrl||!btn.isConnected)return
   dialog.close();await detail()
   if(issue&&task.viewerLink)showLink('负责人查看链接',task.viewerLink,'持有人可查看本任务全部有效资料及附件，请只交给指定负责人。')
   else toast('负责人授权已关闭')
  })
  bind('#viewer-issue',e=>change(true,e.currentTarget))
  bind('#viewer-close',e=>change(false,e.currentTarget))
  bind('#viewer-copy',e=>run(e.currentTarget,async()=>{
   try{await navigator.clipboard.writeText(viewer);toast('已复制链接')}catch{$('#viewer-link').select();toast('已选中，请手动复制')}
  }))
 })
 bind('#renew',()=>confirmOp('延期 30 天','从原到期时间增加 30 天，原链接继续有效。','extend',{days:30}))
 bind('#close',()=>confirmOp('关闭采集','原填写链接将停止接收资料，已收原件保留。验收链接单独管理。','close',{}))
 bind('#rotate',()=>confirmOp('重置填写链接','旧填写链接立即失效。请将新链接交给需要填写的客户。','rotate',{}))
 bind('#reopen',()=>confirmOp('重新开放','重新生成有效期 30 天的填写链接，旧链接保持失效。','open',{days:30}))
 bind('#sample-new',()=>prepare())
 bind('#review-share',()=>share(true))
 bind('#review-issue',()=>confirmOp('生成验收链接','仅显示已发布的样例。有效期 14 天，旧验收链接会失效。','review-link',{issue:true}))
 bind('#review-close',()=>confirmOp('关闭验收','当前验收链接将失效，反馈记录保留。','review-link',{issue:false}))
 $$('[data-sample]').forEach(b=>b.onclick=()=>{const s=task.samples.find(x=>x.id===b.dataset.sample);confirmOp(s.visible?'撤回样例':'发布样例',s.visible?'该条问答将不再对验收人显示。':'请确认内容和来源都可以提供给验收人。','visibility',{sampleId:s.id,visible:!s.visible})})
 $$('[data-tab]').forEach(b=>b.onclick=()=>{current=b.dataset.tab;history.replaceState({},'',path+'?id='+task.id+'&tab='+current);run(b,detail)})
 function list(id){
  const q=task.questions.find(item=>item.id===id)
  const rows=task.rows.filter(r=>id===-1?r.status==='withdrawn':!id||r.question.id===id)
  $$('[data-filter]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.filter)===id)))
  $('#entries').innerHTML=`<div class="between"><h2>${esc(id===-1?'已撤回':q?.label||'全部记录')}</h2>${q?'<button class="link" id="follow">填写补充要求</button>':''}</div>
  ${q?`<p class="muted break">${esc(q.prompt)}</p>`:''}${q?.followup?`<div class="warnbox space break">待补充　${esc(q.followup)}</div>`:''}
  ${rows.map(r=>entry(r)).join('')||blank('file-clock','暂未收到资料')}`
  manageRecords($('#entries'),rows,async()=>{await detail();if(!activeTab&&$('#entries'))list(id===-1&&!task.rows.some(r=>r.status==='withdrawn')?0:id)})
  bind('#follow',()=>{
   modal('补充要求',`<div class="stack"><label>客户下次打开填写页时可见<textarea id="supp" rows="4" maxlength="300" placeholder="留空可取消待补标记">${esc(q.followup)}</textarea></label><div class="end"><button id="save-note" class="primary">保存</button></div></div>`)
   $('#save-note').onclick=e=>run(e.currentTarget,async()=>{await api(url+'/followup',{questionId:q.id,note:$('#supp').value});dialog.close();await detail();list(id);toast('已保存')})
  })
  $$('[data-prepare]').forEach(b=>b.onclick=()=>prepare(rows.find(r=>r.id===b.dataset.prepare)))
 }
 if(!activeTab){$$('[data-filter]').forEach(b=>b.onclick=()=>list(Number(b.dataset.filter)));list(0)}
 if(showShare&&open){showShare=false;history.replaceState({},'',path+'?id='+task.id);share()}
}
