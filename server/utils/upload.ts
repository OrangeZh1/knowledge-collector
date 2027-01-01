import type {H3Event} from 'h3'
import busboy from 'busboy'
import {createWriteStream} from 'node:fs'
import {open,unlink} from 'node:fs/promises'
import {pipeline} from 'node:stream/promises'
import {randomUUID,createHash} from 'node:crypto'
import {extname} from 'node:path'
import {privatePath,requireThat} from './collector.ts'

const images=['.jpg','.jpeg','.png','.webp']
const accepted=[...images,'.pdf','.docx','.xlsx','.pptx','.txt','.md','.csv','.doc','.xls','.ppt']
export type AttachmentInput={id:string,filename:string,digest:string,size:number,kind:string}
export const maxFile=512*1024*1024
const maxBatch=60*1024*1024
export function validateBatch(items:{size:number}[]){
 requireThat(items.length<=6,'一次最多提交 6 个附件')
 requireThat(items.every(f=>f.size>0&&f.size<=maxFile),'附件须大于零且不超过 512 MB',413)
 requireThat(items.length<=1||items.reduce((n,x)=>n+x.size,0)<=maxBatch,'超过 60 MB 的附件请单独提交',413)
}
export function cleanName(name:string){
 return name.normalize('NFC').replace(/[\x00-\x1f\\/:*?"<>|\u202a-\u202e]/g,'_').replace(/^\.+/,'_').slice(-190)
}
export function fileKind(filename:string){
 const ext=extname(filename).toLowerCase()
 requireThat(accepted.includes(ext),'该文件类型暂不支持')
 return images.includes(ext)?'image':'file'
}
async function checkHeader(item:AttachmentInput){
 requireThat(item.size>0,'不支持空文件')
 const fd=await open(privatePath(item.id),'r')
 const bytes=Buffer.alloc(16)
 try{await fd.read(bytes,0,16,0)}finally{await fd.close()}
 validateHeader(item.filename,bytes.subarray(0,item.size))
}
export function validateHeader(filename:string,bytes:Buffer){
 const ext=extname(filename).toLowerCase()
 const hex=bytes.toString('hex')
 const ok=ext==='.jpg'||ext==='.jpeg'?hex.startsWith('ffd8ff'):
 ext==='.png'?hex.startsWith('89504e470d0a1a0a'):
 ext==='.webp'?bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP':
 ext==='.pdf'?bytes.toString('ascii',0,5)==='%PDF-':
 ['.docx','.xlsx','.pptx'].includes(ext)?hex.startsWith('504b0304'):
 ['.doc','.xls','.ppt'].includes(ext)?hex.startsWith('d0cf11e0'):
 !bytes.includes(0)
 requireThat(ok,'文件内容与扩展名不一致，请检查后再提交')
}
export async function receive(event:H3Event){
 const fields:Record<string,string>=Object.create(null)
 const parts:AttachmentInput[]=[]
 const waiting:Promise<void>[]=[]
 let problem=''
 const request=event.node.req
 const length=Number(request.headers['content-length'])
 requireThat(length>0&&length<=maxFile+524288,'单个附件不能超过 512 MB',413)
 requireThat(request.headers['content-type']?.includes('multipart/form-data'),'请使用采集表提交资料')
 const parser=busboy({headers:request.headers,defParamCharset:'utf8',limits:{fileSize:maxFile+1,files:6,fields:9,fieldSize:150000,parts:16}})
 const cleanup=async()=>{for(const f of parts)await unlink(privatePath(f.id)).catch(()=>{})}
 parser.on('field',(key,value,info)=>{if(info.valueTruncated)problem='内容过长，请分批提交';fields[key]=value})
 for(const ev of ['filesLimit','fieldsLimit','partsLimit'])parser.on(ev,()=>{problem='一次最多提交 6 个附件'})
 parser.on('file',(key,stream,info)=>{
  if(process.env.NODE_ENV==='production'){problem='云存储未启用，请联系管理员';stream.resume();return}
  const filename=cleanName(info.filename)
  const ext=extname(filename).toLowerCase()
  if(key!=='files'||!accepted.includes(ext)){problem='该文件类型暂不支持';stream.resume();return}
  const item={filename,id:randomUUID(),size:0,digest:'',kind:images.includes(ext)?'image':'file'}
  parts.push(item)
  const hash=createHash('sha256')
  stream.on('data',(chunk:Buffer)=>{item.size+=chunk.length;hash.update(chunk)})
  stream.on('limit',()=>{problem='单个附件不能超过 512 MB'})
  waiting.push(pipeline(stream,createWriteStream(privatePath(item.id),{flags:'wx',mode:0o600})).then(async()=>{
    item.digest=hash.digest('hex')
    await checkHeader(item)
  }).catch(err=>{problem=err.statusCode===400?err.message:'保存文件失败，请重试'}))
 })
 try{
  await pipeline(request,parser)
  await Promise.all(waiting)
  requireThat(!problem,problem)
  validateBatch(parts)
  return {fields,parts,cleanup}
 }catch(err){
   await Promise.allSettled(waiting);await cleanup();throw err
 }
}
