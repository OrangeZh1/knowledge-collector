import { z } from 'zod'
import { Prisma } from '@prisma/client'
import {activeEntries,entryFields,history,ownerOf,parseEntry,recordScope,saveEntry,transitionEntry,viewerLink} from '../utils/records.ts'
import { Readable } from 'node:stream'
import { access } from 'node:fs/promises'
import { extname } from 'node:path'
import { ZipFile } from 'yazl'
import QRCode from 'qrcode'
import { defineEventHandler,createError,isError,getRequestURL,setResponseStatus,setResponseHeader,getRequestHeader,readBody,sendStream,setResponseHeaders,getQuery } from 'h3'
import { db, configured, checkOrigin, login, logout, hasSession, requireThat, projectView, tokenFor, field,uuid,origin,day,throttle,checkAccess,privatePath,sign,equal } from '../utils/collector.ts'
import { receive, cleanName } from '../utils/upload.ts'
import { kodoEnabled, ticket, validateReceipts, cloudParts, readAttachment, isCloud, displayKind } from '../utils/kodo.ts'

import { storageSettings } from '../utils/storage-settings.ts'
function normalizeFiles<T extends {files:{kind:string}[]}>(rows:T[]){
 for(const row of rows)for(const file of row.files)file.kind=displayKind(file.kind)
 return rows
}

function adminRows<T extends {ownerDigest:string|null,files:{kind:string}[]}>(rows:T[]){
 return normalizeFiles(rows).map(({ownerDigest,...row})=>({...row,canSupplement:!!ownerDigest}))
}
const form=z.object({
 company:field(100),title:field(100),intro:z.string().trim().max(1200).default(''),
 days:z.number().int().min(1).max(365),
 questions:z.array(z.object({label:field(80),prompt:z.string().trim().max(1200)})).min(1).max(30)
})
const structure={questions:{orderBy:{position:'asc' as const},include:{_count:{select:{entries:{where:activeEntries}}}}}}
const reviewKey=(p:{id:string,reviewRev:number})=>p.id+'.'+sign('review:'+p.id+':'+p.reviewRev)
const download=(filename:string)=>"attachment; filename*=UTF-8''"+encodeURIComponent(cleanName(filename))
const actionNames={close:'关闭采集',open:'重新开放',rotate:'重置链接',extend:'延长有效期'}
export default defineEventHandler(async(event)=>{
 const method=event.method,path=getRequestURL(event).pathname.slice(5)
 const [scope,id,action]=path.split('/')
 const post=method==='POST'
 setResponseHeader(event,'Cache-Control','private, no-store')
 try{
  configured()
  checkOrigin(event)
  requireThat(post||method==='GET','不支持此操作',405)
  if(post&&(path!=='intake'||kodoEnabled)){
   const length=Number(getRequestHeader(event,'content-length'))
   requireThat(length>0&&length<=250000&&getRequestHeader(event,'content-type')?.includes('application/json'),'请检查请求内容',400)
  }
  if(path==='session'&&!post)return {logged:await hasSession(event)}
  if(path==='login'&&post)return await login(event)
  if(path==='logout'&&post)return await logout(event)
  if(path==='review'){
    const token=getRequestHeader(event,'x-form-key')||''
    requireThat(/^[a-f0-9-]{36}\.[a-zA-Z0-9_-]{43}$/.test(token),'请使用完整的效果预览链接',404)
    const p=await db.project.findUnique({where:{id:uuid(token.split('.')[0])}})
    requireThat(p&&p.reviewExpires&&p.reviewExpires>new Date()&&equal(token,reviewKey(p)),'预览链接无效或已关闭',410)
    const where={projectId:p.id,visible:true}
    if(!post)return {company:p.company,title:p.title,samples:await db.sample.findMany({where,orderBy:{createdAt:'asc'},select:{id:true,query:true,answer:true,source:true,result:true,comment:true}})}
    throttle('review:'+p.id,60)
    const f=z.object({id:z.string().uuid(),result:z.enum(['accepted','change']),comment:z.string().trim().max(2000)}).parse(await readBody(event))
    requireThat(f.result==='accepted'||f.comment,'请写下希望调整的内容')
    await db.$transaction(async tx=>{
     const updated=await tx.sample.updateMany({where:{...where,id:f.id,project:{reviewRev:p.reviewRev,reviewExpires:{gt:new Date()}}},data:{result:f.result,comment:f.comment,ratedAt:new Date()}})
     requireThat(updated.count,'样例已撤回，请刷新',409)
     await tx.log.create({data:{action:'收到验收反馈',subject:p.company}})
    })
    return {ok:true}
  }
  if(path==='intake'||path==='upload-ticket'||scope==='records'){
   const token=getRequestHeader(event,'x-form-key')||''
   const viewer=!!getRequestHeader(event,'x-view-key')
   if(viewer)requireThat(!post&&(path==='intake'||scope==='records')&&!getRequestHeader(event,'x-submitter-key'),'该链接仅供查看',403)
   requireThat(viewer?/^[a-f0-9-]{36}$/.test(token):/^[a-f0-9-]{36}\.[a-zA-Z0-9_-]{43}$/.test(token),'链接不完整，请使用原始采集链接',404)
   const where={id:uuid(token.split('.')[0])}
   const p=await db.project.findUnique({where,include:structure})
   requireThat(p,'采集链接无效',404)
   if(!viewer)checkAccess(p,token)
   if(viewer||scope==='records'){
    const where=recordScope(event,p)
    if(path==='intake')return {title:p.title,company:p.company}
    throttle('records:'+p.id,500)
    if(!id&&!post)return normalizeFiles(await db.entry.findMany({where,select:{...entryFields,note:!viewer},orderBy:{updatedAt:'desc'}}))
    const rowId=uuid(id)
    if(action&&!post){
     const file=await db.attachment.findFirst({where:{id:uuid(action),entryId:rowId,...(viewer?{active:true}:{}),entry:where}})
     requireThat(file,'找不到附件',404)
     return await sendFile(event,file,getQuery(event).preview==='1')
    }
    requireThat(!viewer&&!action,'该链接仅供查看',403)
    if(!post)return await history({id:rowId,...where})
    return await transitionEntry(rowId,await readBody(event),{p,ownerDigest:ownerOf(event,p)})
   }
   if(post)ownerOf(event,p)
   if(path==='upload-ticket'){
    requireThat(post,'需要 POST 请求',405)
    throttle('tickets:'+p.id,600)
    return ticket(p,await readBody(event))
   }
   if(!post)return {kodo:kodoEnabled,textOnly:!kodoEnabled&&process.env.NODE_ENV==='production',company:p.company,title:p.title,intro:p.intro,expires:p.expires,questions:p.questions.map(q=>({id:q.id,label:q.label,prompt:q.prompt,followup:q.followup,filled:q._count.entries>0,supplementary:q.position===999}))}
   throttle('invite:'+p.id,180,60000)
   const cloud=kodoEnabled?validateReceipts(p,await readBody(event)):null
   const local=cloud?null:await receive(event)
   const fields=cloud?.fields??local!.fields
   let keep=false
   try{
    const input=parseEntry(fields)
    const owner=ownerOf(event,p)
    requireThat(p.questions.some(q=>q.id===input.data.questionId),'栏目不属于这份采集表')
    if(input.editId){
     const entry=await db.entry.findFirst({where:{id:input.editId,ownerDigest:owner,questionId:input.data.questionId},select:{revision:true,status:true}})
     requireThat(entry,'无权修改此记录',404)
    }
    const result=await saveEntry(p,input,owner,cloud?await cloudParts(cloud.items):local!.parts)
    keep=!result.repeat
    return result
   }finally{if(!keep&&local)await local.cleanup()}
  }
  requireThat(await hasSession(event),'请登录管理后台',401)
  if(scope==='entries'&&id&&!action){
   if(post)return await transitionEntry(uuid(id),await readBody(event))
   return await history({id:uuid(id)})
  }
  if(path==='storage')return await storageSettings(event)
  if(path==='projects'&&!post){
   const rows=await db.project.findMany({include:structure,orderBy:{updatedAt:'desc'}})
   const [files,bytes,recent,entryCount]=await Promise.all([
    db.attachment.count({where:{active:true,entry:activeEntries}}),db.attachment.aggregate({where:{active:true,entry:activeEntries},_sum:{size:true}}),
    db.entry.findMany({where:activeEntries,select:{id:true,createdAt:true,contributor:true,question:{select:{label:true,project:{select:{company:true,id:true}}}},_count:{select:{files:{where:{active:true}}}}},orderBy:{updatedAt:'desc'},take:6}),
    db.entry.count({where:activeEntries})
   ])
   return {projects:rows.map(projectView),files,bytes:bytes._sum.size||0,recent,entryCount}
  }
  if(path==='projects'&&post){
   const {days,questions,...rest}=form.parse(await readBody(event))
   const p=await db.$transaction(async tx=>{
    const sections=questions.map((q,position)=>({...q,position}))
    sections.push({position:999,label:'自定义补充',prompt:'可补充采集目录以外的资料。请为每份内容设置标题。'})
    const task=await tx.project.create({data:{...rest,expires:new Date(Date.now()+days*day),questions:{create:sections}}})
    await tx.log.create({data:{action:'新建采集',subject:task.company}})
    return task
   })
   return {id:p.id}
  }
  if(scope==='projects'&&id){
   const where={id:uuid(id)}
   const p=await db.project.findUnique({where,include:structure})
   requireThat(p,'找不到采集任务',404)
   if(!post&&action==='qr'){
    const review=getQuery(event).kind==='review'
    if(review)requireThat(p.reviewExpires&&p.reviewExpires>new Date(),'验收链接未启用')
    else requireThat(!p.closed&&p.expires>new Date(),'填写链接已失效')
    const url=review?origin+'/review#'+reviewKey(p):origin+'/fill#'+tokenFor(p)
    setResponseHeader(event,'Content-Type','image/png')
    return QRCode.toBuffer(url,{width:360,margin:2,errorCorrectionLevel:'M'})
   }
   if(!post&&!action){
    const rows=await db.entry.findMany({where:{question:{projectId:p.id}},select:{...entryFields,ownerDigest:true},orderBy:{createdAt:'desc'}})
    const samples=await db.sample.findMany({where:{projectId:p.id},orderBy:{createdAt:'asc'}})
    const reviewLink=p.reviewExpires&&p.reviewExpires>new Date()?origin+'/review#'+reviewKey(p):null
    return {...projectView(p),intro:p.intro,questions:p.questions,rows:adminRows(rows),link:origin+'/fill#'+tokenFor(p),viewerLink:viewerLink(p),viewerRev:p.viewerRev,samples,reviewLink,reviewExpires:p.reviewExpires}
   }
   if(post&&action==='viewer'){
    const data=z.object({issue:z.boolean(),viewerRev:z.number().int()}).parse(await readBody(event))
    await db.$transaction(async tx=>{
     const result=await tx.project.updateMany({where:{...where,viewerRev:data.viewerRev,revision:p.revision,...(data.issue?{closed:false,expires:{gt:new Date()}}:{})},data:{viewerEnabled:data.issue,viewerRev:{increment:1}}})
     requireThat(result.count,'授权已变化或采集已关闭，请刷新',409)
     await tx.log.create({data:{action:data.issue?'授权负责人查看':'关闭负责人查看',subject:p.company}})
    })
    return {ok:true}
   }
   if(post&&action==='samples'){
    const s=z.object({query:field(500),answer:field(14000),source:field(500)}).parse(await readBody(event))
    await db.$transaction([db.sample.create({data:{...s,projectId:p.id}}),db.log.create({data:{action:'新增验收样例',subject:p.company}})])
    return {ok:true}
   }
   if(post&&action==='visibility'){
    const s=z.object({sampleId:z.string().uuid(),visible:z.boolean()}).parse(await readBody(event))
    await db.$transaction(async tx=>{
      const row=await tx.sample.updateMany({where:{id:s.sampleId,projectId:p.id},data:{visible:s.visible}})
      requireThat(row.count,'样例不属于该任务',404)
      await tx.log.create({data:{action:s.visible?'发布验收样例':'撤回验收样例',subject:p.company}})
    })
    return {ok:true}
   }
   if(post&&action==='review-link'){
    const issue=z.boolean().parse((await readBody(event)).issue)
    if(issue)requireThat(await db.sample.count({where:{projectId:p.id,visible:true}}),'请先发布至少一条样例')
    await db.$transaction([db.project.update({where,data:{reviewRev:{increment:1},reviewExpires:issue?new Date(Date.now()+14*day):null}}),db.log.create({data:{action:issue?'签出新验收链接':'关闭验收链接',subject:p.company}})])
    return {ok:true}
   }
   if(!post&&action==='archive'){
    const data=await db.project.findUniqueOrThrow({where,include:{questions:{orderBy:{position:'asc'},include:{entries:{where:activeEntries,orderBy:{createdAt:'asc'},include:{files:{where:{active:true}}}}}}}})
    const samples=await db.sample.findMany({where:{projectId:p.id}})
    for(const question of data.questions)for(const entry of question.entries)for(const file of entry.files){
     if(!isCloud(file))await access(privatePath(file.id))
    }
    await db.log.create({data:{action:'导出原始资料',subject:p.company}})
    const zip=new ZipFile()
    const archiveStream=zip.outputStream as Readable
    zip.on('error',()=>archiveStream.destroy(new Error('无法读取归档原件')))
    event.node.res.once('close',()=>{if(!archiveStream.readableEnded)archiveStream.destroy()})
    const index=[]
    for(const q of data.questions){
      const dir=String(q.position+1).padStart(2,'0')+'-'+cleanName(q.label).slice(0,55)
      const items=[]
      for(const [i,e] of q.entries.entries()){
       const sub=dir+'/'+String(i+1).padStart(3,'0')+'-'+e.id.slice(0,8)
       const files=[]
       if(e.text)zip.addBuffer(Buffer.from(e.text),sub+'/填写内容.txt')
       for(const [j,file] of e.files.entries()){
        const target=sub+'/'+(j+1)+'-'+cleanName(file.filename)
        zip.addReadStreamLazy(target,{compress:false,size:file.size},done=>{
          if(archiveStream.destroyed)return
          readAttachment(file).then(stream=>{
           if(archiveStream.destroyed){stream.destroy();return}
           stream.once('error',(err:Error)=>zip.emit('error',err))
           done(null,stream)
          },err=>done(err,Readable.from([])))
        })
        files.push({name:file.filename,path:target,sha256:file.digest,bytes:file.size})
       }
       items.push({id:e.id,source:e.contributor,submitted:e.createdAt,updated:e.updatedAt,version:e.version,status:e.status,text:e.text,testQuestion:e.testQuestion,expected:e.expected,files})
      }
      index.push({name:q.label,prompt:q.prompt,followup:q.followup,items})
    }
    zip.addBuffer(Buffer.from(JSON.stringify({company:p.company,title:p.title,exported:new Date(),sections:index},null,2)),'资料清单.json')
    if(samples.length)zip.addBuffer(Buffer.from(JSON.stringify(samples,null,2)),'验收反馈.json')
    zip.addBuffer(Buffer.from([p.company,p.title,'',...index.map(q=>q.name+'（'+q.items.length+' 份）'+(q.followup?'  待补充：'+q.followup:''))].join('\r\n')),'采集进度.txt')
    setResponseHeaders(event,{'Content-Type':'application/zip','Content-Disposition':download(p.company+'-'+p.title+'.zip')})
    zip.end()
    try{return await sendStream(event,archiveStream)}
    catch(error){if(event.node.res.headersSent){event.node.res.destroy();return}throw error}
   }
   if(post&&action==='followup'){
    const f=z.object({questionId:z.number().int(),note:z.string().trim().max(300)}).parse(await readBody(event))
    requireThat(p.questions.some(q=>q.id===f.questionId),'栏目不存在')
    await db.$transaction([db.question.update({where:{id:f.questionId},data:{followup:f.note}}),db.project.update({where,data:{updatedAt:new Date()}}),db.log.create({data:{subject:p.company,action:f.note?'标记待补资料':'取消待补标记'}})])
    return {ok:true}
   }
   if(post){
    const op=z.enum(['close','open','rotate','extend']).parse(action)
    const v=z.object({revision:z.number(),days:z.number().int().min(1).max(365).optional()}).parse(await readBody(event))
    const change=op==='close'?{closed:true,viewerEnabled:false}:op==='rotate'?{revision:{increment:1},viewerEnabled:false}:op==='open'?{closed:false,viewerEnabled:false,expires:new Date(Date.now()+(v.days||30)*day),revision:{increment:1}}:{expires:new Date(Math.max(+p.expires,Date.now())+(v.days||30)*day)}
    await db.$transaction(async tx=>{
      const updated=await tx.project.updateMany({where:{...where,revision:v.revision,updatedAt:p.updatedAt},data:change})
      requireThat(updated.count,'任务已变化，请刷新后重试',409)
      await tx.log.create({data:{action:actionNames[op],subject:p.company}})
    })
    return {ok:true}
   }
  }
  if(path==='inbox'&&!post){
    const q=getQuery(event)
    const page=z.coerce.number().int().min(1).max(99999).parse(q.page||1)
    const keyword=String(q.q||'').trim().slice(0,80)
    const where:Prisma.EntryWhereInput={...activeEntries,
     ...(q.project?{question:{projectId:uuid(q.project)}}:{}),
     ...(keyword?{OR:[{contributor:{contains:keyword}},{text:{contains:keyword}},{question:{label:{contains:keyword}}},{files:{some:{active:true,filename:{contains:keyword}}}},{question:{project:{company:{contains:keyword}}}}]}:{})
    }
    const [count,rows,projects]=await Promise.all([
     db.entry.count({where}),db.entry.findMany({where,orderBy:{updatedAt:'desc'},select:{...entryFields,ownerDigest:true},skip:(page-1)*12,take:12}),
     db.project.findMany({select:{id:true,company:true,title:true},orderBy:{updatedAt:'desc'}})
    ])
    return {rows:adminRows(rows),projects,count}
  }
  if(scope==='files'&&id&&!post){
    const f=await db.attachment.findUnique({where:{id:uuid(id)}})
    requireThat(f,'找不到原始文件',404)
    return await sendFile(event,f,action==='preview')
  }
  if(path==='logs'&&!post)return await db.log.findMany({orderBy:{id:'desc'},take:500})
  throw createError({statusCode:404,message:'接口不存在'})
 } catch(error:any){
  if(error instanceof z.ZodError)throw createError({statusCode:400,message:'请检查填写内容及长度'})
  if(error.statusCode&&error.statusCode<500){
   setResponseStatus(event,error.statusCode)
   if(isError(error)&&error.statusCode===409&&error.data&&typeof error.data==='object'&&'conflict' in error.data&&error.data.conflict===true)return {message:error.message,conflict:true}
   return {message:isError(error)&&!error.unhandled&&!error.cause?error.message:'请检查提交内容'}
  }
  console.error('collector request error',error.code||error.name)
  throw createError({statusCode:503,message:'服务暂时不可用，请联系管理员'})
 }
})
async function sendFile(event:import('h3').H3Event,f:import('@prisma/client').Attachment,preview:boolean){
    if(!isCloud(f))await access(privatePath(f.id))
    const content=await readAttachment(f)
    const inline=preview&&displayKind(f.kind)==='image'
    const mime=extname(f.filename).toLowerCase().slice(1).replace(/^jpg$/,'jpeg')
    setResponseHeaders(event,{'Content-Type':inline?'image/'+mime:'application/octet-stream','Content-Disposition':inline?'inline':download(f.filename),'Content-Length':String(f.size),'Content-Security-Policy':"default-src 'none'; sandbox"})
    event.node.res.once('close',()=>content.destroy())
    try{return await sendStream(event,content)}
    catch(error){if(event.node.res.headersSent){event.node.res.destroy();return}throw error}
  }
