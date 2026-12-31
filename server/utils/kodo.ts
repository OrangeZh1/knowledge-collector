import { createDecipheriv, createHash, hkdfSync, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { createReadStream } from 'node:fs'
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3'
import qiniu from 'qiniu'
import { z } from 'zod'
import { equal, privatePath, requireThat, sign } from './collector.ts'
import { cleanName, fileKind, validateHeader, validateBatch, maxFile, type AttachmentInput } from './upload.ts'

const env=process.env
const driver=env.COLLECT_STORAGE_DRIVER||(env.NODE_ENV==='production'?'kodo':'local')
export let kodoEnabled=driver==='kodo'
const uploadEndpoint='https://upload-z2.qiniup.com'
const max=20*1024*1024
const chunkSize=8*1024*1024
const uploadSpec=z.object({
 name:z.string().min(1).max(500),size:z.number().int().min(1).max(maxFile),
 questionId:z.number().int().positive(),requestKey:z.string().uuid()
})
const claims=uploadSpec.extend({
 projectId:z.string().uuid(),revision:z.number().int().positive(),
 id:z.string().uuid(),expiry:z.number().int().positive()
})
type Claims=z.infer<typeof claims>
type Task={id:string,revision:number,questions:Array<{id:number}>}
type Stored=Pick<AttachmentInput,'id'|'size'|'kind'|'digest'>
let service:S3Client|undefined
type Settings={enabled:boolean;bucket:string;accessKeyId:string;secretAccessKey:string}
let configuredStorage:Settings|undefined

function config(settings=configuredStorage){
 const bucket=settings?.bucket??env.KODO_BUCKET??''
 const accessKeyId=settings?.accessKeyId??env.KODO_ACCESS_KEY??''
 const secretAccessKey=settings?.secretAccessKey??env.KODO_SECRET_KEY??''
 const encoded=env.KODO_ENCRYPTION_KEY||''
 const master=Buffer.from(encoded,'base64')
 requireThat(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)&&accessKeyId&&secretAccessKey&&
   master.length===32&&master.toString('base64')===encoded&&encoded!==env.COLLECT_SECRET,
   '请核对七牛存储及附件加密配置',503)
 return {bucket,accessKeyId,secretAccessKey,master}
}

// 由管理端验证并保存设置后调用。禁用新上传不影响历史云端附件的读取。
export function configureKodo(next:Settings){
 if(next.enabled||next.accessKeyId||next.secretAccessKey){
   config(next)
   const previous=configuredStorage?.bucket||env.KODO_BUCKET
   requireThat(!previous||previous===next.bucket,'切换空间前请先迁移历史原件')
   configuredStorage={...next}
   service=undefined
 }
 kodoEnabled=next.enabled
}

export function checkStorage(){
 requireThat(driver==='local'||driver==='kodo','附件存储配置不正确',503)
 if(kodoEnabled)config()
}

const keyOf=(id:string)=>'collector/v1/'+id+'.bin'
// 分片布局属于持久格式。升级时保留 v1 的分界与片长。
function segments(id:string,size:number){
 if(size<=max)return [{id,size}]
 return Array.from({length:Math.ceil(size/chunkSize)},(_,n)=>({id:id+'/'+n,size:Math.min(chunkSize,size-n*chunkSize)}))
}
// 每次签发使用新 UUID。派生参数与对象路径均须长期保持兼容。
function material(id:string){
 const {master}=config()
 const bytes=Buffer.from(hkdfSync('sha256',master,Buffer.from(id),'collector/kodo/aes-gcm/v1',44))
 return {key:bytes.subarray(0,32),iv:bytes.subarray(32)}
}

export function ticket(p:Task,input:unknown){
 requireThat(kodoEnabled,'当前未启用云存储',409)
 const f=uploadSpec.parse(input)
 requireThat(p.questions.some(q=>q.id===f.questionId),'栏目不属于这份采集表')
 const name=cleanName(f.name)
 fileKind(name)
 const {bucket,accessKeyId,secretAccessKey}=config()
 const id=randomUUID()
 const expiry=Date.now()+3600000
 const encoded=Buffer.from(JSON.stringify({...f,name,id,projectId:p.id,revision:p.revision,expiry})).toString('base64url')
 const mac=new qiniu.auth.digest.Mac(accessKeyId,secretAccessKey)
 const parts=segments(id,f.size).map(seg=>{
   const key=keyOf(seg.id)
   const {key:fileKey,iv}=material(seg.id)
   const policy=new qiniu.rs.PutPolicy({
     scope:bucket+':'+key,insertOnly:1,expires:f.size>max?3600:900,
     fsizeMin:seg.size+16,fsizeLimit:seg.size+16
   })
   return {key,fileKey:fileKey.toString('base64'),iv:iv.toString('base64'),token:policy.uploadToken(mac)}
 })
 return {expiry,endpoint:uploadEndpoint,receipt:encoded+'.'+sign('receipt:v1:'+encoded),
    ...(parts.length===1?parts[0]:{parts,chunkSize})}
}

function decodeReceipt(proof:string,p:Task,requestKey:string,questionId:number){
 const [encoded,sig]=proof.split('.')
 requireThat(encoded&&sig&&equal(sig,sign('receipt:v1:'+encoded)),'上传凭据无效，请重选附件')
 const data=claims.parse(JSON.parse(Buffer.from(encoded,'base64url').toString('utf8')))
 requireThat(data.projectId===p.id&&data.revision===p.revision&&data.requestKey===requestKey&&
  data.questionId===questionId&&p.questions.some(q=>q.id===questionId),'无法跨任务、栏目或提交使用附件')
 requireThat(data.expiry>Date.now(),'附件回执已过期，请重新上传',410)
 return data
}

export function validateReceipts(p:Task,input:unknown){
 const {receipts,...fields}=z.object({
   receipts:z.array(z.string().max(4096).regex(/^[\w-]+\.[\w-]{43}$/)).max(6),
   requestKey:uploadSpec.shape.requestKey,questionId:z.coerce.number().int().positive()
 }).passthrough().parse(input)
 const items=receipts.map(r=>decodeReceipt(r,p,fields.requestKey,fields.questionId))
 requireThat(new Set(items.map(i=>i.id)).size===items.length,'同一附件不能重复登记')
 validateBatch(items)
 return {fields,items}
}

// 只有认证成功后才把明文交给浏览器或 ZIP。单次解密一份，避免整个归档常驻内存。
export function decryptAttachment(id:string,size:number,ciphertext:Buffer){
 requireThat(size>0&&size<=max&&ciphertext.length===size+16,'附件长度校验未通过',422)
 const {key,iv}=material(id)
 const decipher=createDecipheriv('aes-256-gcm',key,iv)
 decipher.setAAD(Buffer.from(keyOf(id)))
 decipher.setAuthTag(ciphertext.subarray(size))
 const body=decipher.update(ciphertext.subarray(0,size))
 try{decipher.final()}catch{body.fill(0);requireThat(false,'附件认证失败，请检查云端对象和备份密钥',422)}
 return body
}

async function fetchOriginal(id:string,size:number){
 const {bucket,accessKeyId,secretAccessKey}=config()
 service??=new S3Client({region:'cn-south-1',endpoint:'https://s3.cn-south-1.qiniucs.com',
   credentials:{accessKeyId,secretAccessKey},maxAttempts:2,responseChecksumValidation:'WHEN_REQUIRED'})
 const response=await service.send(new GetObjectCommand({Bucket:bucket,Key:keyOf(id)}),{abortSignal:AbortSignal.timeout(45000)})
 if(!response.Body||response.ContentLength!==size+16){
  if(response.Body instanceof Readable)response.Body.destroy()
  requireThat(false,'请检查云端附件是否完整',422)
 }
 return decryptAttachment(id,size,Buffer.from(await response.Body.transformToByteArray()))
}

export async function cloudParts(items:Claims[],read=fetchOriginal){
 const parts:AttachmentInput[]=[]
 for(const {name:filename,id,size} of items){
   const kind='kodo-'+fileKind(filename)
   const hash=createHash('sha256')
   let first=true
   for(const seg of segments(id,size)){
     const raw=await read(seg.id,seg.size)
     if(first)validateHeader(filename,raw.subarray(0,16))
     first=false
     hash.update(raw)
   }
   parts.push({id,filename,kind,size,digest:hash.digest('hex')})
 }
 return parts
}

export const isCloud=(file:{kind:string})=>file.kind.startsWith('kodo-')
export const displayKind=(kind:string)=>kind.replace(/^kodo-/,'')
export async function readAttachment(file:Stored,read=fetchOriginal){
 if(!isCloud(file))return createReadStream(privatePath(file.id))
 async function* stream(){
   const hash=createHash('sha256')
   const parts=segments(file.id,file.size)
   for(const [index,seg] of parts.entries()){
     const raw=await read(seg.id,seg.size)
     hash.update(raw)
     if(index+1===parts.length)requireThat(equal(hash.digest('hex'),file.digest),'原件摘要校验未通过',422)
     yield raw
   }
 }
 return Readable.from(stream(),{objectMode:false,highWaterMark:65536})
}
