import {app,$,$$,path,params,esc,api,icon,format,toast,run,brand,modal,dialog,blank,loading,bytes,moveRoute,navigate} from './app.js'
const links=[['/','工作台','layout-dashboard'],['/projects','采集任务','clipboard-list'],['/inbox','收到的资料','inbox'],['/storage','云存储','cloud'],['/logs','操作记录','history']]
const go=(href,text,ico='plus',cls='primary')=>`<a href="${href}" class="btn ${cls}">${icon(ico,17)}${text}</a>`
const head=(name,right='')=>`<div class="between heading"><h1>${esc(name)}</h1><div class="line">${right}</div></div>`
const create='<a href="/fill?preview=1" target="_blank" rel="noopener" class="btn">填写页预览</a><a href="/review?preview=1" target="_blank" rel="noopener" class="btn">验收页预览</a>'+go('/new','新建采集')
const status=p=>`<span class="tag ${p.state}">${{open:'采集中',closed:'已关闭',expired:'已到期'}[p.state]}</span>`
const prog=p=>`<div class="prog"><small>${p.done} / ${p.total} 栏</small><progress value="${p.done}" max="${p.total}"></progress></div>`
const entryLine=e=>`<a class="listrow" href="/task?id=${e.question.project.id}"><span class="tile">${icon('file-text')}</span><div class="flex"><b class="cut">${esc(e.question.project.company)}　${esc(e.question.label)}</b><small>${esc(e.contributor||'未署名')}　${e._count.files} 个附件</small></div><small>${format(e.createdAt)}</small>${icon('chevron-right',16)}</a>`
function row(p){return `<a class="listrow" href="/task?id=${p.id}"><span class="tile">${icon('folder')}</span><div class="flex"><b class="cut">${esc(p.company)}</b><small class="cut">${esc(p.title)}</small></div>${prog(p)}${status(p)}${icon('chevron-right',16)}</a>`}
const templates=[['health','大健康企业','产品、服务、课程及话术','heart-pulse','green'],['product','产品与服务','使用说明、常见问题与售后','package','blue'],['blank','自定义采集','自定义栏目和填写提示','pencil-ruler','purple']]
let page
export async function mount(){
 const active=['/task','/new'].includes(path)?'/projects':path
 const current=links.find(t=>t[0]===active)?.[1]||'工作台'
 app.innerHTML=`<div class="layout"><aside><a href="/" class="logo">${brand}</a><nav>${links.map(([url,name,ic])=>`<a href="${url}" class="${url===active?'selected':''}">${icon(ic,19)}${name}</a>`).join('')}</nav><div class="profile"><span class="avatar">${icon('user-round')}</span><div class="flex"><b>管理员</b></div><button id="logout" class="square ghost" aria-label="退出登录">${icon('log-out')}</button></div></aside>
 <div class="stage"><header class="top"><div class="line"><button class="square ghost" id="menutoggle" aria-label="导航">${icon('menu')}</button><span>知识采集台</span>${icon('chevron-right',15)}<b>${current}</b></div><div class="line"><button class="ghost square" id="refresh" aria-label="刷新">${icon('refresh-cw')}</button><button class="ghost square" id="help" aria-label="使用帮助">${icon('circle-help')}</button></div></header><main id="page">${loading}</main></div></div>`
 page=$('#page')
 if(path==='/')page.classList.add('dashboard')
 $('#menutoggle').onclick=()=>$('.layout').classList.toggle('toggled')
 $('#page').onclick=()=>$('.layout').classList.remove('toggled')
 $('#refresh').hidden=path==='/new'
 $('#logout').onclick=e=>run(e.currentTarget,async()=>{await api('logout',{});location.replace('/login')})
 $('#help').onclick=()=>modal('如何收集资料',`<div class="stack"><p>1. 新建采集任务，按客户调整栏目。</p><p>2. 将专属填写链接交给客户，分批收取文字和附件。</p><p>3. 在任务详情中核对缺项，按客户下载资料包。</p><p>4. 资料在外部处理后，录入真实回答和出处，单独发出效果验收链接。</p></div>`)
 const names={'/':'工作台','/projects':'采集任务','/new':'新建采集','/task':'任务详情','/inbox':'收到的资料','/storage':'云存储','/logs':'操作记录'}
 let pending=0
 async function routeChanged(){
  if(dialog.open)dialog.close()
  const seq=moveRoute()
  pending=seq
  const target=['/new','/task'].includes(path)?'/projects':path
  document.title=names[path]+' - 知识采集台'
  $('.top b').textContent=names[path]
  $('.layout').classList.remove('toggled')
  $$('nav a').forEach(a=>{
    a.classList.toggle('selected',a.pathname===target)
    if(a.pathname===target)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')
  })
  $('#refresh').hidden=path==='/new'
  page.inert=true
  page.setAttribute('aria-busy','true')
  try{
   await display()
   if(pending===seq){page.classList.toggle('dashboard',path==='/');window.scrollTo(0,0)}
  }catch(e){
   if(pending===seq&&e.name!=='AbortError'){
    page.innerHTML=`<div class="card empty">${esc(e.message)}<button id="recover">重新加载</button></div>`
    $('#recover').onclick=routeChanged
   }
  }finally{if(pending===seq){page.inert=false;page.removeAttribute('aria-busy')}}
 }
 document.addEventListener('click',e=>{
  const a=e.target.closest('a[href]')
  if(!a||e.defaultPrevented||e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||a.target||a.hasAttribute('download')||a.origin!==location.origin||a.hash||!Object.hasOwn(names,a.pathname))return
  e.preventDefault()
  if(location.href===a.href){$('.layout').classList.remove('toggled');return}
  navigate(a.href)
 })
 window.addEventListener('popstate',routeChanged)
 window.addEventListener('collector-route',routeChanged)
 $('#refresh').onclick=e=>run(e.currentTarget,display)
 await routeChanged()
}
async function display(){
 if(path==='/')return home()
 if(path==='/projects')return projects()
 if(path==='/storage')return (await import('./storage.js')).storagePage(page)
 const extra=await import('./sections.js')
 await extra.view(page)
}
async function home(){
 const data=await api('projects')
 const cards=[['采集任务',data.projects.length,'clipboard-list','/projects','purple'],['采集中',data.projects.filter(t=>t.state==='open').length,'send','/projects?state=open','green'],['已收资料',data.entryCount,'inbox','/inbox','blue'],['附件数量',data.files,'paperclip','/inbox','orange']]
 page.innerHTML=head('工作台',create)+`<div class="kpis">${cards.map(([k,v,i,url,c])=>`<a class="card kpi" href="${url}"><div><small>${k}</small><strong>${v}</strong></div><span class="tile ${c}">${icon(i,21)}</span></a>`).join('')}</div>
 <div class="twocol"><section class="card pad"><div class="between"><h2>最近采集</h2><a href="/projects" class="line">全部任务 ${icon('arrow-right',15)}</a></div>
 ${data.projects.length?data.projects.slice(0,4).map(row).join(''):`<div class="welcome"><div class="welcome-copy"><h2>创建第一份采集表</h2><p>向客户收集文字、文件和图片</p>${go('/new','开始采集','arrow-up-right','')}</div><img src="/folder.png" alt=""></div>`}</section>
 <section class="card pad"><h2>从模板开始</h2>${templates.map(([k,t,h,i,c])=>`<a class="listrow" href="/new?template=${k}"><span class="tile ${c}">${icon(i,20)}</span><div class="flex"><h3>${t}</h3><small>${h}</small></div>${icon('chevron-right',16)}</a>`).join('')}</section></div>
 <section class="card pad"><div class="between"><h2>最新提交</h2><a class="line" href="/inbox">查看资料 ${icon('arrow-right',15)}</a></div>${data.recent.length?data.recent.map(entryLine).join(''):blank('inbox','暂无客户提交')}</section>`
}
async function projects(){
 const data=await api('projects')
 page.innerHTML=head('采集任务',create)+`<section class="card pad"><form id="search" class="line toolbar"><input type="search" placeholder="客户名称或采集标题" aria-label="搜索任务"><select aria-label="采集状态"><option value="">全部状态</option><option value="open">采集中</option><option value="closed">已关闭</option><option value="expired">已到期</option></select></form><div id="results"></div></section>`
 const list=()=>{const q=$('#search input').value.trim().toLowerCase(),state=$('#search select').value
 const rows=data.projects.filter(p=>(!state||state===p.state)&&(p.company+p.title).toLowerCase().includes(q))
 $('#results').innerHTML=rows.map(p=>'<div class="projectrow">'+row(p)+'<div class="line">'+(p.state==='open'?'<a class="btn" href="/task?id='+p.id+'&share=1">填写链接</a>':'')+'<a class="btn" href="/task?id='+p.id+'&tab=results">验收链接</a></div></div>').join('')||blank('folder-open',q||state?'没有符合条件的任务':'暂无任务，点击新建采集开始')}
 $('#search select').value=params.get('state')||''
 $('#search').oninput=list;$('#search').onsubmit=e=>{e.preventDefault();list()};list()
}
