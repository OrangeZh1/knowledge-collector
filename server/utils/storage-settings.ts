import { createDecipheriv, createCipheriv, hkdfSync, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HeadBucketCommand, S3Client } from '@aws-sdk/client-s3'
import { type H3Event, readBody } from 'h3'
import { z } from 'zod'
import { db, requireThat, secret, storage, throttle } from './collector.ts'
import { configureKodo, kodoEnabled } from './kodo.ts'

const region='cn-south-1'
const endpoint='https://s3.cn-south-1.qiniucs.com'
const target=join(storage,'.storage-settings-v1.json')
const purpose='collector/admin/storage-settings/v1'
const key=()=>Buffer.from(hkdfSync('sha256',Buffer.from(secret),Buffer.alloc(0),purpose,32))
const bucketField=z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/)
const credential=z.string().trim().regex(/^[A-Za-z0-9_-]{12,128}$/)
const settings=z.object({bucket:bucketField,enabled:z.boolean(),accessKeyId:credential,secretAccessKey:credential,revision:z.string().uuid(),savedAt:z.string()})
const draft=settings.pick({bucket:true,enabled:true}).extend({
 action:z.enum(['save','test']),revision:z.string().max(60),
 accessKeyId:z.string().trim().max(128).default(''),
 secretAccessKey:z.string().trim().max(128).default('')
}).strict()
type Configuration=z.infer<typeof settings>
let saved:Configuration|undefined
const env=process.env
function masterReady(){
 const value=env.KODO_ENCRYPTION_KEY||''
 const decoded=Buffer.from(value,'base64')
 return decoded.length===32&&decoded.toString('base64')===value&&secret!==value
}

function snapshot(){
 return saved??{
  bucket:env.KODO_BUCKET||'qiknow',enabled:kodoEnabled,revision:'environment',savedAt:'',
  accessKeyId:env.KODO_ACCESS_KEY||'',secretAccessKey:env.KODO_SECRET_KEY||''
 }
}
function publicView(){
 const v=snapshot()
 return {enabled:kodoEnabled,bucket:v.bucket,region,endpoint,production:env.NODE_ENV==='production',accessKeySet:!!v.accessKeyId,
   secretKeySet:!!v.secretAccessKey,masterReady:masterReady(),savedAt:v.savedAt,revision:v.revision,
   bucketLocked:!!saved||!!env.KODO_BUCKET,fromFile:!!saved}
}

function persist(value:Configuration){
 const iv=randomBytes(12)
 const cipher=createCipheriv('aes-256-gcm',key(),iv)
 cipher.setAAD(Buffer.from(purpose))
 const body=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()])
 const payload=Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64')
 const tmp=target+'.'+randomUUID()+'.tmp'
 writeFileSync(tmp,payload,{mode:0o600,flag:'wx',flush:true})
 renameSync(tmp,target)
}

export function loadStorageSettings(){
 if(!existsSync(target))return
 try{
  const buf=Buffer.from(readFileSync(target,'utf8'),'base64')
  const decipher=createDecipheriv('aes-256-gcm',key(),buf.subarray(0,12))
  decipher.setAAD(Buffer.from(purpose))
  decipher.setAuthTag(buf.subarray(12,28))
  const json=Buffer.concat([decipher.update(buf.subarray(28)),decipher.final()]).toString('utf8')
  const existing=settings.parse(JSON.parse(json))
  requireThat(!env.KODO_BUCKET||existing.bucket===env.KODO_BUCKET,'存储空间与环境设置不一致')
  configureKodo(existing.enabled||masterReady()?existing:{enabled:false,bucket:existing.bucket,accessKeyId:'',secretAccessKey:''})
  saved=existing
 }catch{
  throw Error('无法恢复云存储配置，请核对配置文件、空间名、COLLECT_SECRET 和附件加密主密钥。')
 }
}

async function probe(config:Configuration){
 const client=new S3Client({region,endpoint,maxAttempts:1,
   credentials:{accessKeyId:config.accessKeyId,secretAccessKey:config.secretAccessKey}})
 try{
  await client.send(new HeadBucketCommand({Bucket:config.bucket}),{abortSignal:AbortSignal.timeout(9000)})
  return {ok:true,message:'存储空间可访问，未上传或修改任何文件。'}
 }catch(error:any){
  const status=error?.$metadata?.httpStatusCode
  if(status===403)return {ok:false,message:'未获得空间检查权限，请核对密钥或 HeadBucket 权限。'}
  if(status===404)return {ok:false,message:'未找到空间，请核对空间名称和区域。'}
  return {ok:false,message:'暂时无法连接七牛，请检查网络、区域和密钥。'}
 }finally{client.destroy()}
}

// 只允许从已验证管理员身份的路由进入此函数。
export async function storageSettings(event:H3Event){
 if(event.method==='GET')return publicView()
 requireThat(event.method==='POST','请求方式错误',405)
 const data=draft.parse(await readBody(event))
 const old=snapshot()
 requireThat(data.revision===old.revision,'配置已更新，请刷新后再操作',409)
 requireThat(!saved&&!env.KODO_BUCKET||old.bucket===data.bucket,'已经绑定存储空间，变更前请迁移历史附件。',409)
 const next=settings.safeParse({
  bucket:data.bucket,enabled:data.enabled,accessKeyId:data.accessKeyId||old.accessKeyId,
  secretAccessKey:data.secretAccessKey||old.secretAccessKey,revision:randomUUID(),savedAt:new Date().toISOString()
 })
 requireThat(next.success,'请输入有效的 AccessKey 和 SecretKey。')
 if(data.action==='test'){
  throttle('storage:probe',10)
  return await probe(next.data)
 }
 requireThat(!next.data.enabled||masterReady(),'启用前请先在服务器配置附件加密主密钥。')
 requireThat(process.env.NODE_ENV!=='production'||!kodoEnabled||next.data.enabled,'正式环境的云存储不能在此切回本地。')
 persist(next.data)
 configureKodo(next.data.enabled||masterReady()?next.data:{enabled:false,bucket:data.bucket,accessKeyId:'',secretAccessKey:''})
 saved=next.data
 await db.log.create({data:{action:'保存云存储配置',subject:next.data.bucket}}).catch(()=>console.warn('未写入云存储变更记录'))
 return publicView()
}
