import assert from 'node:assert/strict'
import {test} from 'node:test'
import {randomBytes,randomUUID,webcrypto,createHash} from 'node:crypto'
import {ZipFile} from 'yazl'
import {buffer} from 'node:stream/consumers'

const mockSecret=()=>randomBytes(32).toString('base64')
Object.assign(process.env,{
 COLLECT_STORAGE_DRIVER:'kodo',COLLECT_SECRET:mockSecret(),
 KODO_BUCKET:'collector-fixture',KODO_ACCESS_KEY:mockSecret(),KODO_SECRET_KEY:mockSecret(),KODO_ENCRYPTION_KEY:mockSecret()
})
const {ticket,validateReceipts,decryptAttachment,cloudParts,readAttachment,displayKind,checkStorage}=await import('../server/utils/kodo.ts')
const {validateBatch}=await import('../server/utils/upload.ts')
const p={id:randomUUID(),revision:1,questions:[{id:12},{id:13}]}
const request={questionId:12,requestKey:randomUUID()}
const MiB=1024*1024
const issue=(size)=>ticket(p,{...request,size,name:'产品介绍.txt'})
const decode=(...items)=>validateReceipts(p,{...request,receipts:items.map(t=>t.receipt)}).items
async function browserEncrypt(part,plain){
 const k=await webcrypto.subtle.importKey('raw',Buffer.from(part.fileKey,'base64'),'AES-GCM',false,['encrypt'])
 return Buffer.from(await webcrypto.subtle.encrypt({name:'AES-GCM',iv:Buffer.from(part.iv,'base64'),additionalData:new TextEncoder().encode(part.key)},k,plain))
}
test('Kodo 单对象凭据与回执绑定，并验证浏览器加密到 Node 解密',async()=>{
 checkStorage()
 const plain=Buffer.from('本地测试资料')
 const a=issue(plain.length)
 const [item]=decode(a)
 const data=JSON.parse(Buffer.from(a.token.split(':').at(-1),'base64url').toString())
 assert.equal(data.scope,'collector-fixture:'+a.key)
 assert.equal(data.insertOnly,1)
 assert.equal(data.fsizeLimit,plain.length+16)
 assert.equal(data.fsizeMin,plain.length+16)
 assert.equal(a.endpoint,'https://upload-z2.qiniup.com')
 const encrypted=await browserEncrypt(a,plain)
 assert.deepEqual(decryptAttachment(item.id,item.size,encrypted),plain)
 const read=async (id,size)=>decryptAttachment(id,size,encrypted)
 const [f]=await cloudParts([item],read)
 assert.equal(displayKind(f.kind),'file')
 assert.equal(f.digest,createHash('sha256').update(plain).digest('hex'))
 const zip=new ZipFile()
 const contents=buffer(zip.outputStream)
 zip.on('error',err=>zip.outputStream.destroy(err))
 zip.addReadStreamLazy('原件.txt',{compress:false,size:f.size},callback=>{
  readAttachment(f,read).then(stream=>{stream.on('error',err=>zip.emit('error',err));callback(null,stream)})
 })
 zip.end()
 const archive=await contents
 assert.ok(archive.includes(plain))
 assert.equal(archive.readUInt32LE(0),0x04034b50)
 encrypted[0]^=1
 assert.throws(()=>decryptAttachment(item.id,item.size,encrypted),/认证失败/)
 assert.throws(()=>validateReceipts({...p,revision:2},{...request,receipts:[a.receipt]}),/跨任务/)
 assert.throws(()=>validateReceipts(p,{...request,questionId:13,receipts:[a.receipt]}),/跨任务/)
 assert.throws(()=>validateReceipts(p,{...request,requestKey:randomUUID(),receipts:[a.receipt]}),/跨任务/)
 assert.throws(()=>decode({...a,receipt:a.receipt+'x'}),/invalid_format/)
 const changed=a.receipt.slice(0,-1)+(a.receipt.endsWith('x')?'y':'x')
 assert.throws(()=>decode({...a,receipt:changed}),/凭据无效/)
 assert.throws(()=>decode(a,a),/重复/)
})
test('Kodo 分片按顺序解密，逐片读取并在末片核对原始 SHA-256',async()=>{
 const total=20*MiB+125
 const a=issue(total)
 assert.equal(a.chunkSize,8*MiB)
 assert.equal(a.parts.length,3)
 const [item]=decode(a),hash=createHash('sha256')
 const parts=new Map()
 for(const [index,part] of a.parts.entries()){
  const src=Buffer.alloc(Math.min(a.chunkSize,total-index*a.chunkSize),65+index)
  hash.update(src)
  parts.set(item.id+'/'+index,await browserEncrypt(part,src))
 }
 const read=async(id,n)=>decryptAttachment(id,n,parts.get(id))
 const [f]=await cloudParts([item],read)
 const actual=createHash('sha256')
 for await(const piece of await readAttachment(f,read))actual.update(piece)
 assert.equal(actual.digest('hex'),hash.digest('hex'))
 const failRead=async()=>{for await(const piece of await readAttachment({...f,digest:'wrong'},read))assert.ok(piece.length)}
 await assert.rejects(failRead,/摘要/)
})
test('Kodo 和 local 限制一致，单件 512 MiB、批量 60 MiB 与 6 件',()=>{
 const large=issue(512*MiB)
 assert.equal(large.parts.length,64)
 assert.equal(decode(large)[0].size,512*MiB)
 assert.throws(()=>issue(512*MiB+1))
 assert.throws(()=>decode(large,issue(1)),/单独/)
 assert.throws(()=>validateBatch(Array(7).fill({size:100})),/6/)
 assert.doesNotThrow(()=>validateBatch(Array(6).fill({size:10*MiB})))
})
test('过期附件拒绝登记，历史附件的读取不依赖当前上传令牌',async t=>{
 const plain=Buffer.from('历史原件样例')
 const a=issue(plain.length)
 const [item]=decode(a)
 const stored=await browserEncrypt(a,plain)
 const read=async(id,n)=>decryptAttachment(id,n,stored)
 const [f]=await cloudParts([item],read)
 t.mock.method(Date,'now',()=>a.expiry+1)
 assert.throws(()=>decode(a),/过期/)
 assert.deepEqual(await buffer(await readAttachment(f,read)),plain)
})
test('运行中切换上传驱动，替换凭证后使用新身份签发，失败不覆盖有效配置',async()=>{
 const storage=await import('../server/utils/kodo.ts')
 const saved={enabled:true,bucket:process.env.KODO_BUCKET,accessKeyId:process.env.KODO_ACCESS_KEY,secretAccessKey:process.env.KODO_SECRET_KEY}
 try{
  storage.configureKodo({...saved,enabled:false})
  assert.equal(storage.kodoEnabled,false)
  assert.throws(()=>issue(12),/未启用/)
  const updated={...saved,accessKeyId:mockSecret(),secretAccessKey:mockSecret()}
  storage.configureKodo(updated)
  assert.equal(storage.kodoEnabled,true)
  assert.equal(issue(12).token.split(':')[0],updated.accessKeyId)
  assert.throws(()=>storage.configureKodo({...updated,bucket:'other-bucket'}),/切换空间/)
  assert.equal(issue(12).token.split(':')[0],updated.accessKeyId)
 }finally{storage.configureKodo(saved)}
})
