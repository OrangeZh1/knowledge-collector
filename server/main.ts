import {createServer} from 'node:http'
import {createApp,eventHandler,toNodeListener,getRequestURL,setResponseHeaders,sendStream,sendRedirect} from 'h3'
import {createReadStream,readFileSync} from 'node:fs'
import iconsData from '@iconify-json/lucide/icons.json' with {type:'json'}
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import api from './api/[...route].ts'
import {configured,db,hasSession,origin} from './utils/collector.ts'
import {loadStorageSettings} from './utils/storage-settings.ts'
import {checkStorage} from './utils/kodo.ts'
const app=createApp({debug:false})
const root=fileURLToPath(new URL('../public/',import.meta.url))
const icons=iconsData as {icons:Record<string,{body:string}>,aliases:Record<string,{parent:string}>}
const routes:Record<string,string>={'/':'工作台','/projects':'采集任务','/new':'新建采集','/task':'任务详情','/inbox':'收到的资料','/logs':'操作记录','/login':'管理员登录','/fill':'填写资料','/review':'效果验收'}
const assets:Record<string,string>={'/app.js':'text/javascript','/admin.js':'text/javascript','/sections.js':'text/javascript','/external.js':'text/javascript','/ui.css':'text/css','/mark.svg':'image/svg+xml','/folder.png':'image/png'}
routes['/storage']='云存储'
assets['/storage.js']='text/javascript'
assets['/storage.css']='text/css'
assets['/records.js']='text/javascript'
assets['/drafts.js']='text/javascript'
assets['/records.css']='text/css'
configured()
loadStorageSettings()
checkStorage()
await db.$connect()
// 首装期间仅允许无业务数据的预览。逐表确认迁移完成后再开始服务。
async function schemaReady(){
 try{
  await db.$queryRawUnsafe('SELECT p.reviewRev,p.reviewExpires,q.followup,e.testQuestion,e.expected,a.digest,s.visible,l.token,g.action FROM Project p JOIN Question q JOIN Entry e JOIN Attachment a JOIN Sample s JOIN Login l JOIN Log g LIMIT 0')
  await db.$queryRawUnsafe('SELECT p.viewerRev,p.viewerEnabled,e.ownerDigest,e.revision,e.version,e.status,e.note,e.updatedAt,m.fileIds,a.active FROM Project p JOIN Entry e JOIN EntryVersion m JOIN Attachment a LIMIT 0')
  return true
 }catch{return false}
}
let ready=await schemaReady(),retryAfter=Date.now()+5000
app.use(eventHandler(async event=>{
 const path=getRequestURL(event).pathname
 setResponseHeaders(event,{'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Cache-Control':'no-store','X-Frame-Options':'DENY',"Content-Security-Policy":"default-src 'self'; connect-src 'self' https://upload-z2.qiniup.com; img-src 'self' blob: data:; frame-src blob:; style-src 'self' 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'"})
 if(!ready&&Date.now()>=retryAfter){retryAfter=Date.now()+5000;ready=await schemaReady()}
 if(!ready&&!assets[path]&&!path.startsWith('/lucide/')){
   const preview=['/fill','/review'].includes(path)&&getRequestURL(event).searchParams.get('preview')==='1'
   if(!preview){
     event.node.res.statusCode=503
     setResponseHeaders(event,{'Retry-After':'60'})
     if(path==='/healthz'||path.startsWith('/api/'))return {ready:false,message:'采集服务尚未开放'}
     setResponseHeaders(event,{'Content-Type':'text/html; charset=utf-8'})
     return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>知识采集台 · 准备中</title><link rel="icon" href="/mark.svg"><link rel="stylesheet" href="/ui.css"><main class="error-page"><img src="/mark.svg" width="48" alt=""><h1>知识采集台</h1><p>服务准备中，暂未开放正式提交。</p><div class="line"><a class="btn primary" href="/fill?preview=1">填写页预览</a><a class="btn" href="/review?preview=1">验收页预览</a></div></main></html>'
   }
 }
 if(path.startsWith('/api/'))return api(event)
 if(path==='/healthz'){
   await db.project.count()
   return {ready:true,version:process.env.RELEASE_ID||'local'}
 }
 if(assets[path]){
   setResponseHeaders(event,{'content-type':assets[path]+'; charset=utf-8','Cache-Control':path==='/folder.png'?'private,max-age=86400':'no-cache'})
   return sendStream(event,createReadStream(join(root,path.slice(1))))
 }
 if(path.startsWith('/lucide/')&&/^\/lucide\/[a-z0-9-]+\.svg$/.test(path)){
   const name=path.slice(8,-4)
   const glyph=icons.icons[name]||icons.icons[icons.aliases?.[name]?.parent]
   if(!glyph){event.node.res.statusCode=404;return '未找到图标'}
   setResponseHeaders(event,{'content-type':'image/svg+xml','cache-control':'public,max-age=86400'})
   return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${glyph.body}</svg>`
 }
 if(!Object.hasOwn(routes,path)){event.node.res.statusCode=404;return '页面不存在'}
 if(!['/fill','/review'].includes(path)){
   const ok=await hasSession(event)
   if(!ok&&path!=='/login')return sendRedirect(event,'/login?to='+encodeURIComponent(event.node.req.url||'/'))
   if(ok&&path==='/login')return sendRedirect(event,'/')
 }
 setResponseHeaders(event,{'Content-Type':'text/html; charset=utf-8'})
 return readFileSync(join(root,'index.html'),'utf-8').replace('%%TITLE%%',routes[path]!)
}))
const server=createServer(toNodeListener(app))
server.requestTimeout=240000
server.listen(Number(process.env.COLLECT_PORT||4812),'127.0.0.1',()=>console.log('知识采集台已启动',origin))
function shutdown(){server.close(()=>db.$disconnect());server.closeIdleConnections()}
process.on('SIGTERM',shutdown)
process.on('SIGINT',shutdown)
