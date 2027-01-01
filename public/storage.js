import {api,esc,icon,format,toast,run} from './app.js'

let version=0
export async function storagePage(page){
 const generation=++version
 const state=await api('storage')
 if(generation!==version)return
 function render(s){
  const host=s.bucket?'https://'+s.bucket+'.s3.cn-south-1.qiniucs.com':'暂未配置空间'
  page.innerHTML=`<div class="between heading"><h1>云存储</h1><span class="tag ${s.enabled?'good':''}">${s.enabled?'七牛云 Kodo 已启用':s.production?'仅接收文字':'当前使用本地存储'}</span></div>
  <div class="storage-layout">
   <section class="card pad">
    <header class="line"><span class="tile">${icon('cloud',22)}</span><div><h2>七牛云 Kodo</h2><small>华南 · 广东（cn-south-1）</small></div></header>
    <form class="stack space" autocomplete="off">
     <label>空间名称<input required name="bucket" autocapitalize="none" spellcheck="false" maxlength="63" pattern="[a-z0-9][a-z0-9\\-]{1,61}[a-z0-9]" value="${esc(s.bucket)}" ${s.bucketLocked?'readonly':''}></label>
     <small class="bucket-tip">${s.bucketLocked?'已绑定该空间，切换前需要先迁移历史附件。':'首次保存后将锁定空间名称，请确认在华南区域。'}</small>
     <label><span class="between">AccessKey<span class="tag ${s.accessKeySet?'good':''}">${s.accessKeySet?'已配置':'待填写'}</span></span><input type="password" name="accessKeyId" autocomplete="new-password" spellcheck="false" maxlength="128" placeholder="${s.accessKeySet?'留空保留已保存的 AccessKey':'请输入 AccessKey'}" ${s.accessKeySet?'':'required'}></label>
     <label><span class="between">SecretKey<span class="tag ${s.secretKeySet?'good':''}">${s.secretKeySet?'已配置':'待填写'}</span></span><input type="password" name="secretAccessKey" autocomplete="new-password" spellcheck="false" maxlength="128" placeholder="${s.secretKeySet?'留空保留已保存的 SecretKey':'请输入 SecretKey'}" ${s.secretKeySet?'':'required'}></label>
     <label class="line storage-check"><input name="enabled" type="checkbox" ${s.enabled?'checked':''} ${s.enabled&&s.production?'disabled':''}>新附件直传七牛云</label>
     ${s.masterReady?'':'<div class="warnbox">服务器尚未配置附件加密主密钥。可先保存凭据，启用前需配置 KODO_ENCRYPTION_KEY。</div>'}
     <div id="kc-check-result" aria-live="polite" hidden></div>
     <div class="end storage-actions">
      <button type="button" id="kc-probe">${icon('plug',17)}检测连接</button>
      <button type="submit" class="primary" id="kc-save">${icon('save',17)}保存配置</button>
     </div>
    </form>
   </section>
   <section class="card pad stack">
    <h2>当前配置</h2>
    <dl>
     <div><dt>新附件位置</dt><dd>${s.enabled?'七牛云 Kodo':s.production?'未启用':'本地私有目录'}</dd></div>
     <div><dt>附件主密钥</dt><dd>${s.masterReady?'已配置':'未配置'}</dd></div>
     <div><dt>配置来源</dt><dd>${s.fromFile?'后台加密配置':'服务器环境'}</dd></div>
     ${s.savedAt?`<div><dt>更新时间</dt><dd>${format(s.savedAt)}</dd></div>`:''}
    </dl>
    <div><h3>S3 访问地址</h3><p class="storage-domain">${esc(host)}</p></div>
    <div class="muted storage-hints"><p>客户端先加密再上传，原件通过管理台下载或导出。</p><p>连接检测仅查询空间访问权限，不写入文件。检测通过后仍需单独验证上传与下载。</p><p>已保存的后台配置优先于环境变量。请备份配置文件及两把服务器密钥，避免原件无法恢复。</p></div>
   </section>
  </div>`
  const form=page.querySelector('form')
  const save=page.querySelector('#kc-save')
  const test=page.querySelector('#kc-probe')
  const result=page.querySelector('#kc-check-result')
  form.oninput=()=>{result.hidden=true}
  function act(action){
   if(!form.reportValidity()||test.disabled||save.disabled)return
   const payload={...Object.fromEntries(new FormData(form)),enabled:form.elements.enabled.checked,action,revision:s.revision}
   const current=action==='save'?save:test
   const related=action==='save'?test:save
   related.disabled=true
   const inputs=[...form.querySelectorAll('input:not(:disabled)')]
   inputs.forEach(x=>x.disabled=true)
   result.hidden=true
   run(current,async()=>{
    try{
     const response=await api('storage',payload)
     if(generation!==version||!form.isConnected)return
     if(action==='save'){
      render(response)
      toast('云存储配置已保存')
     }else{
      result.textContent=response.message
      result.className=response.ok?'receipt':'warnbox'
      result.hidden=false
     }
    }finally{
     related.disabled=false
     inputs.forEach(x=>x.disabled=false)
    }
   })
  }
  form.onsubmit=event=>{event.preventDefault();act('save')}
  test.onclick=()=>act('test')
 }
 render(state)
}
