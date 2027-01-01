import type { Project, Prisma } from '@prisma/client'
import { getRequestHeader, type H3Event } from 'h3'
import { z } from 'zod'
import { createError } from 'h3'
import { db, sign, equal, requireThat, origin, throttle } from './collector.ts'
import { displayKind } from './kodo.ts'
import type { AttachmentInput } from './upload.ts'

export const activeEntries={status:{not:'withdrawn'}}
const documentFields={id:true,filename:true,kind:true,size:true,digest:true} as const
export const entryFields={
 id:true,contributor:true,createdAt:true,updatedAt:true,version:true,revision:true,status:true,note:true,
 text:true,testQuestion:true,expected:true,
 files:{where:{active:true},select:documentFields},
 question:{select:{id:true,label:true,project:{select:{id:true,company:true,title:true}}}}
} as const

// 链接只提供任务入口。提交身份由设备独立生成，服务端仅保存与任务绑定的摘要。
export function ownerOf(event:H3Event,p:Project){
 const key=getRequestHeader(event,'x-submitter-key')||''
 requireThat(/^[a-f0-9]{64}$/.test(key)&&!getRequestHeader(event,'x-view-key'),'请刷新填写页后重试',403)
 return sign('submitter:'+p.id+':'+key)
}
const viewerKey=(p:Project)=>sign('viewer-v2:'+p.id+':'+p.revision+':'+p.viewerRev)
export function viewerLink(p:Project){
 return p.viewerEnabled?origin+'/fill#'+p.id+'~view.'+viewerKey(p):null
}
export function recordScope(event:H3Event,p:Project){
 const viewer=getRequestHeader(event,'x-view-key')
 const project={id:p.id,revision:p.revision,closed:false,expires:{gt:new Date()}}
 if(viewer){
  requireThat(!p.closed&&p.expires>new Date(),'本次采集已结束',410)
  requireThat(p.viewerEnabled&&equal(viewer,viewerKey(p)),'负责人查看链接已失效',403)
  return {question:{project:{...project,viewerEnabled:true,viewerRev:p.viewerRev}},...activeEntries}
 }
 return {question:{project},ownerDigest:ownerOf(event,p)}
}
export async function history(where:Prisma.EntryWhereInput){
 const row=await db.entry.findFirst({where,select:{
  ...entryFields,files:{select:{...documentFields,active:true}},
  versions:{orderBy:{version:'desc'},select:{
   contributor:true,version:true,text:true,testQuestion:true,expected:true,note:true,status:true,fileIds:true,savedAt:true
  }}
 }})
 requireThat(row,'记录不存在或无权查看',404)
 const files=row.files.map(({active,...f})=>({...f,kind:displayKind(f.kind)}))
 return {...row,files:files.filter((_,i)=>row.files[i].active),
  versions:row.versions.map(({fileIds,...v})=>({...v,files:files.filter(f=>(fileIds as string[]).includes(f.id))}))}
}

const fieldsSchema=z.object({
 questionId:z.coerce.number().int().positive(),contributor:z.string().trim().max(80).default(''),
 text:z.string().trim().max(30000).default(''),testQuestion:z.string().trim().max(500).default(''),
 expected:z.string().trim().max(3000).default(''),requestKey:z.string().uuid(),
 editId:z.string().uuid().optional(),revision:z.coerce.number().int().positive().optional(),
 keep:z.string().max(5000).optional()
})
export function parseEntry(input:unknown){
 const {editId,revision,keep,...data}=fieldsSchema.parse(input)
 let ids:unknown=[]
 if(keep!==undefined){
  try{ids=JSON.parse(keep)}catch{requireThat(false,'请重新选择保留的附件')}
 }
 const retained=z.array(z.string().uuid()).max(100).parse(ids)
 requireThat(new Set(retained).size===retained.length,'附件重复')
 requireThat(editId?revision&&keep!==undefined:!revision&&keep===undefined,'缺少修改版本或附件清单')
 return {editId,revision,retained,data}
}
type Submission=ReturnType<typeof parseEntry>
type Task=Project & {questions:{id:number,label:string,followup:string}[]}

async function openForChange(tx:Prisma.TransactionClient,p:Project){
 const locked=await tx.project.updateMany({where:{id:p.id,closed:false,revision:p.revision,expires:{gt:new Date()}},data:{updatedAt:new Date()}})
 requireThat(locked.count,'采集链接已失效',410)
}

// 只接受与原版本相同的重试。历史快照保存编辑前的资料，故修改请求对应下一版。
function fileList(files:Pick<AttachmentInput,'filename'|'size'|'digest'>[]){
 return JSON.stringify(files.map(f=>JSON.stringify([f.filename,f.size,f.digest])).sort())
}
async function repeated(tx:Prisma.TransactionClient,s:Submission,ownerDigest:string,parts:AttachmentInput[]){
 const {questionId,requestKey}=s.data
 let id:string,version=1
 if(s.editId){
  const prev=await tx.entryVersion.findUnique({where:{entryId_requestKey:{entryId:s.editId,requestKey}},select:{version:true}})
  if(!prev)return
  id=s.editId
  version=prev.version+1
 }else{
  const old=await tx.entry.findUnique({where:{questionId_requestKey:{questionId,requestKey}},select:{id:true}})
  if(!old)return
  id=old.id
 }
 const entry=await tx.entry.findFirst({where:{id,questionId,ownerDigest},include:{versions:{where:{version}},files:true}})
 requireThat(entry,'该提交编号已使用，请重新打开表单',409)
 const saved=entry.version===version?entry:entry.versions[0]
 requireThat(saved,'无法核对已提交的版本，请查看提交记录',409)
 const ids=entry.version===version?null:entry.versions[0].fileIds as string[]
 const files=entry.files.filter(f=>ids?ids.includes(f.id):f.active)
 const same=saved.text===s.data.text && saved.contributor===s.data.contributor &&
  saved.testQuestion===s.data.testQuestion && (saved.expected??'')===s.data.expected &&
  s.retained.every(fid=>files.some(f=>f.id===fid)) &&
  fileList(files.filter(f=>!s.retained.includes(f.id)))===fileList(parts)
 if(!same)throw createError({statusCode:409,message:'同一批次已有不同的资料。草稿已保留，请核对我的提交记录，确认后再提交。',data:{conflict:true}})
 return id
}

const editable=['submitted','modified','supplement']
export async function saveEntry(p:Task,s:Submission,ownerDigest:string,parts:AttachmentInput[]){
 const {editId,revision,retained,data}=s
 const q=p.questions.find(x=>x.id===data.questionId)
 requireThat(q,'栏目不属于这份采集表')
 requireThat(parts.length||retained.length||data.text||(data.testQuestion&&data.expected),'请填写文字或添加附件')
 requireThat(parts.length+retained.length<=100,'同一条记录最多保留 100 个附件')
 return db.$transaction(async tx=>{
  await openForChange(tx,p)
  const done=await repeated(tx,s,ownerDigest,parts)
  if(done)return {id:done,repeat:true}
  let id:string
  if(editId){
   const e=await tx.entry.findFirst({where:{id:editId,ownerDigest,questionId:q.id},include:{files:{where:{active:true},select:{id:true}}}})
   requireThat(e,'记录不存在或无权修改',404)
   requireThat(e.revision===revision&&editable.includes(e.status),'资料刚刚更新或已锁定，请刷新记录',409)
   const fileIds=e.files.map(f=>f.id)
   requireThat(retained.every(x=>fileIds.includes(x)),'只能保留本条记录中的附件',400)
   const {contributor,text,testQuestion,expected,version,status,note,updatedAt}=e
   await tx.entryVersion.create({data:{entryId:e.id,version,status,note,contributor,text,testQuestion,expected,fileIds,savedAt:updatedAt,requestKey:data.requestKey}})
   const updated=await tx.entry.updateMany({where:{id:e.id,revision,ownerDigest,status:e.status},data:{
    contributor:data.contributor,text:data.text,testQuestion:data.testQuestion,expected:data.expected,
    status:'modified',note:'',version:{increment:1},revision:{increment:1}
   }})
   requireThat(updated.count,'资料已变化，请刷新记录',409)
   await tx.attachment.updateMany({where:{entryId:e.id,active:true,id:{notIn:retained}},data:{active:false}})
   if(parts.length)await tx.attachment.createMany({data:parts.map(f=>({...f,entryId:e.id}))})
   id=e.id
  }else{
   const row=await tx.entry.create({data:{...data,ownerDigest,files:{create:parts}}})
   id=row.id
  }
  if(!editId)await tx.question.updateMany({where:{id:q.id,followup:q.followup},data:{followup:''}})
  await tx.log.create({data:{action:editId?'修改资料':'收到资料',subject:p.company+' / '+q.label.slice(0,24)}})
  return {id,repeat:false}
 })
}

const transition=z.object({action:z.enum(['confirm','supplement','reopen','request','withdraw']),revision:z.number().int().positive(),note:z.string().trim().max(300).default('')})
const states={
 confirm:{source:[...editable,'requested'],to:'confirmed',label:'确认资料'},
 supplement:{source:[...editable,'requested','confirmed'],to:'supplement',label:'要求补充资料'},
 reopen:{source:['confirmed','requested'],to:'submitted',label:'重新开放修改'},
 request:{source:['confirmed'],to:'requested',label:'申请修改资料'},
 withdraw:{source:editable,to:'withdrawn',label:'撤回资料'}
}
export async function transitionEntry(id:string,input:unknown,customer?:{p:Project,ownerDigest:string}){
 const {action,revision,note}=transition.parse(input)
 const rule=states[action]
 requireThat(!!customer===(action==='withdraw'||action==='request'),'无权执行此操作',403)
 if(action==='supplement'||action==='request')requireThat(note,'请填写原因或补充要求')
 if(customer)throttle('change:'+customer.ownerDigest,40)
 return db.$transaction(async tx=>{
  if(customer)await openForChange(tx,customer.p)
  const scope=customer?{ownerDigest:customer.ownerDigest,question:{projectId:customer.p.id}}:{}
  const row=await tx.entry.findFirst({where:{id,...scope},select:{question:{select:{projectId:true}},version:true,ownerDigest:true}})
  requireThat(row,'记录不存在或无权操作',404)
  if(action==='supplement')requireThat(row.ownerDigest,'此记录没有个人归属，请在采集栏目中填写补充要求',409)
  const changed=await tx.entry.updateMany({where:{id,...scope,revision,status:{in:rule.source}},data:{
   revision:{increment:1},status:rule.to,note:action==='supplement'||action==='request'?note:''
  }})
  requireThat(changed.count,'记录已更新或不支持此操作，请刷新后重试',409)
  await tx.log.create({data:{action:rule.label,subject:row.question.projectId+' / '+id+' v'+row.version}})
  return {ok:true}
 })
}
