import { PrismaClient, type Project } from '@prisma/client'
import { type H3Event, createError, getRequestHeader, getCookie, readBody, setCookie, deleteCookie } from 'h3'
import { createHash,createHmac,randomBytes,timingSafeEqual } from 'node:crypto'
import { isAbsolute,join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { z } from 'zod'

const holder=globalThis as typeof globalThis & { kcdb?: PrismaClient }
export const db=holder.kcdb??=new PrismaClient()
export const secret=process.env.COLLECT_SECRET||''
export const storage=process.env.COLLECT_STORAGE||''
export const origin=(process.env.COLLECT_ORIGIN||'').replace(/\/+$/,'')
const adminPass=process.env.COLLECT_ADMIN_PASSWORD||''
const local=process.env.NODE_ENV!=='production'&&/^http:\/\/(localhost|127\.0\.0\.1):4812$/.test(origin)
const adminUser=process.env.COLLECT_ADMIN_USER?.trim()||'admin'
const cookie='collector_sid'
export const day=86400000
export function requireThat(cond:unknown,message:string,statusCode=400):asserts cond{
 if(!cond)throw createError({statusCode,message})
}
export function configured(){
 requireThat(secret.length>=32&&adminPass.length>=(local?6:14)&&isAbsolute(storage)&&origin,'请先完成服务环境配置',503)
 requireThat(local||origin.startsWith('https://'),'正式环境需设置 HTTPS 站点地址',503)
 requireThat(new URL(origin).origin===origin,'请核对站点地址',503)
 mkdirSync(storage,{recursive:true,mode:0o700})
}
export function privatePath(id:string){return join(storage,z.string().uuid().parse(id))}
export const sign=(s:string)=>createHmac('sha256',secret).update(s).digest('base64url')
const sha=(s:string)=>createHash('sha256').update(s).digest()
export const equal=(a:string,b:string)=>timingSafeEqual(sha(a),sha(b))
export const tokenFor=(p:Pick<Project,'id'|'revision'>)=>p.id+'.'+sign('project:'+p.id+':'+p.revision)
export function checkAccess(p:Project|null,token:string):asserts p is Project{
 requireThat(p&&equal(token,tokenFor(p)),'采集链接无效或已被替换',404)
 requireThat(!p.closed&&p.expires>new Date(),'本次采集已结束，请联系发起人',410)
}
const hits=new Map<string,{count:number,until:number}>()
export function throttle(k:string,max:number,ms=60000){
 const now=Date.now()
 if(hits.size>1000)for(const [key,b] of hits)if(now>b.until)hits.delete(key)
 const item=hits.get(k)
 if(!item||item.until<=now){hits.set(k,{count:1,until:now+ms});return}
 requireThat(++item.count<=max,'操作过于频繁，请稍后再试',429)
}
export function checkOrigin(event:H3Event){
 const host=getRequestHeader(event,'host')||''
 const from=getRequestHeader(event,'origin')
 const allowed=local&&/^(localhost|127\.0\.0\.1):4812$/.test(host)
 requireThat(allowed||host===new URL(origin).host,'请求地址无效',403)
 if(event.method!=='GET'){
   requireThat(getRequestHeader(event,'x-collector')==='1','请求无效',403)
   requireThat(!from||from===origin||(allowed&&from==='http://'+host),'请求来源不一致',403)
 }
}
export async function login(event:H3Event){
 throttle('login:'+(event.node.req.socket.remoteAddress||''),30,300000)
 const data=z.object({username:z.string().trim().max(120),password:z.string().max(255)}).parse(await readBody(event))
 const accountOk=equal(data.username,adminUser),passwordOk=equal(data.password,adminPass)
 requireThat(accountOk&&passwordOk,'账号或密码错误',401)
 const key=randomBytes(32).toString('base64url')
 await db.login.deleteMany({where:{expiry:{lt:new Date()}}})
 await db.login.create({data:{token:sign('login:'+adminUser+':'+sha(adminPass).toString('hex')+':'+key),expiry:new Date(Date.now()+day/2)}})
 deleteCookie(event,cookie,{path:'/api'})
 setCookie(event,cookie,key,{sameSite:'strict',httpOnly:true,secure:!local,path:'/',maxAge:43200})
 return {logged:true}
}
export async function hasSession(event:H3Event){
 const key=getCookie(event,cookie)
 if(!key)return false
 const item=await db.login.findUnique({where:{token:sign('login:'+adminUser+':'+sha(adminPass).toString('hex')+':'+key)}})
 return !!item&&item.expiry>new Date()
}
export async function logout(event:H3Event){
 const key=getCookie(event,cookie)||''
 await db.login.deleteMany({where:{token:sign('login:'+adminUser+':'+sha(adminPass).toString('hex')+':'+key)}})
 deleteCookie(event,cookie,{path:'/api'})
 deleteCookie(event,cookie,{path:'/'})
 return {logged:false}
}
export const uuid=(s:unknown)=>z.string().uuid().parse(s)
export const field=(max:number)=>z.string().trim().min(1).max(max)
export function projectView(p:Project & {questions:{_count:{entries:number},followup:string,position:number}[]}){
 const standard=p.questions.filter(q=>q.position!==999)
 const count=p.questions.reduce((n,q)=>n+q._count.entries,0)
 return {id:p.id,company:p.company,title:p.title,expires:p.expires,createdAt:p.createdAt,updatedAt:p.updatedAt,revision:p.revision,
  state:p.closed?'closed':p.expires<=new Date()?'expired':'open',closed:p.closed,entries:count,
  done:standard.filter(q=>q._count.entries>0&&!q.followup).length,total:standard.length,followup:p.questions.filter(q=>q.followup).length}
}
