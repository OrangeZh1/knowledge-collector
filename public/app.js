export const $=q=>document.querySelector(q)
export const $$=q=>[...document.querySelectorAll(q)]
export const app=$('#app'),dialog=$('#modal')
export let path=location.pathname,params=new URLSearchParams(location.search)
let epoch=0,activeRead=new AbortController()
export function moveRoute(){
 activeRead.abort();activeRead=new AbortController()
 path=location.pathname;params=new URLSearchParams(location.search)
 return ++epoch
}
export function navigate(url,replace=false){
 history[replace?'replaceState':'pushState']({},'',url)
 window.dispatchEvent(new Event('collector-route'))
}
export const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const icon=(name,size=18)=>`<i aria-hidden="true" class="ico" style="--symbol:url('/lucide/${name}.svg');--is:${size}px"></i>`
export const brand=`<span class="brand"><img src="/mark.svg" width="36" height="36" alt="">知识采集台</span>`
export const format=iso=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(iso))
export const bytes=n=>n<1024?n+' B':n<1048576?Math.ceil(n/1024)+' KB':(n/1048576).toFixed(1)+' MB'
let noticeTimer
export function toast(message,err=false){
 const box=$('#notice')
 if(dialog.open)dialog.appendChild(box);else document.body.appendChild(box)
 box.textContent=message;box.className=err?'error show':'show';clearTimeout(noticeTimer)
 noticeTimer=setTimeout(()=>box.className='',3600)
}
export function modal(title,body,wide=false){
 if(dialog.contains($('#notice')))document.body.appendChild($('#notice'))
 dialog.className=wide?'wide':''
 dialog.innerHTML=`<header class="between"><h2>${esc(title)}</h2><button class="ghost square" id="dismiss" aria-label="关闭">${icon('x')}</button></header><div class="pad">${body}</div>`
 $('#dismiss').onclick=()=>dialog.close()
 if(!dialog.open)dialog.showModal()
}
dialog.addEventListener('close',()=>{const msg=$('#notice');if(msg)document.body.appendChild(msg)})
// 生产环境的 H3 响应可能只有状态码。登录失败时不展示上游的原始错误。
function loginFailure(status){
 if(status===401)return '账号或密码错误，请重新输入'
 if(status===429)return '登录尝试过于频繁，请稍后再试'
 if(status===403)return '请从本站登录页重新登录'
 if(status===400)return '请检查账号和密码的填写格式'
 return '登录服务暂时不可用，请稍后再试'
}
export async function api(route,data,token,signal,identity={}){
 const current=epoch
 if(!signal&&data===undefined)signal=activeRead.signal
 const multi=data instanceof FormData
 const response=await fetch('/api/'+route,{method:data===undefined?'GET':'POST',signal,headers:{'X-Collector':'1',...identity,...(multi?{}:{'Content-Type':'application/json'}),...(token?{'X-Form-Key':token}:{})},body:multi?data:JSON.stringify(data)})
 const result=await response.json().catch(()=>null)
 if(current!==epoch)throw new DOMException('页面已切换','AbortError')
 if(route==='login'&&(!response.ok||result?.logged!==true))throw Error(loginFailure(response.status))
 if(!response.ok){
   if(response.status===401&&!token&&path!=='/login')location.replace('/login?to='+encodeURIComponent(path+location.search))
   throw Object.assign(Error(result?.message||'请求失败，请稍后重试'),{conflict:response.status===409&&result?.conflict===true})
 }
 return result
}
export async function run(control,fn){
 if(control?.disabled)return
 if(control){control.disabled=true;control.setAttribute('aria-busy','true')}
 try{return await fn()}catch(e){if(e.name!=='AbortError')toast(e.message||'操作失败',true)}
 finally{if(control){control.disabled=false;control.removeAttribute('aria-busy')}}
}
export const blank=(name,msg)=>`<div class="empty">${icon(name,30)}<span>${esc(msg)}</span></div>`
function login(){
 app.innerHTML=`<main class="auth">
  <section class="art">${brand}<div class="art-title">客户知识采集</div><img src="/folder.png" alt="" class="illustration"><div class="art-caption">资料收集<span></span>按客户归档<span></span>效果验收</div></section>
  <section class="login-side"><form id="signin" class="login-form">
   <div class="mini-brand">${brand}</div>
   <h1>登录管理台</h1><p class="subline">使用管理员账号登录</p>
   <label for="username">账号</label>
   <div class="input-with">${icon('user-round',19)}<input id="username" name="username" placeholder="请输入账号" required maxlength="120" autocomplete="username"></div>
   <label for="password">密码</label>
   <div class="input-with">${icon('lock-keyhole',19)}<input id="password" name="password" placeholder="请输入密码" required type="password" maxlength="255" autocomplete="current-password" aria-describedby="loginerror"><button type="button" class="ghost square" id="reveal" aria-controls="password" aria-label="显示密码">${icon('eye')}</button></div>
   <div id="loginerror" role="alert"></div>
   <button type="submit" class="primary login-submit">登 录 ${icon('arrow-right',19)}</button>
  </form></section>
 </main>`
 const pw=$('#password'),message=$('#loginerror')
 $('#signin').oninput=()=>{message.textContent=''}
 $('#reveal').onclick=e=>{
  const show=pw.type==='password';pw.type=show?'text':'password'
  e.currentTarget.innerHTML=icon(show?'eye-off':'eye');e.currentTarget.setAttribute('aria-label',show?'隐藏密码':'显示密码')
 }
 $('#signin').onsubmit=e=>{
  e.preventDefault()
  const form=e.currentTarget
  run($('.login-submit'),async()=>{
   message.textContent=''
   const username=$('#username')
   username.readOnly=pw.readOnly=true
   try{
    await api('login',Object.fromEntries(new FormData(form)),undefined,AbortSignal.timeout(15000))
    let next=params.get('to')||'/'
    if(!/^\/(?:projects|task|new|inbox|logs|storage)?(?:\?[^#]*)?$/.test(next))next='/'
    location.replace(next)
   }catch(err){
    message.textContent=err.name==='TimeoutError'?'登录超时，请重试':
     err instanceof TypeError?'无法连接登录服务，请检查网络后重试':err.message
   }finally{username.readOnly=pw.readOnly=false}
  })
 }
}
export const loading=`<div class="empty"><span class="spinner"></span>正在加载</div>`
export function fail(e){app.innerHTML=`<div class="error-page">${brand}<div class="card pad"><h2>无法打开页面</h2><p>${esc(e.message)}</p><button id="again">重试</button></div></div>`;$('#again').onclick=()=>location.reload()}
async function start(){try{
 if(path==='/login')login()
 else if(path==='/fill'||path==='/review'){const mod=await import('./external.js');await mod.mount()}
 else{const mod=await import('./admin.js');await mod.mount()}
}catch(e){fail(e)}
app.removeAttribute('aria-busy')
}
start()
