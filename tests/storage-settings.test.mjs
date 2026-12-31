import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
import {mkdtempSync,readFileSync,unlinkSync,rmdirSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {S3Client,HeadBucketCommand} from '@aws-sdk/client-s3'

test('云存储配置可加密保存和恢复；手动检测不改变配置；不回显密钥',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'collector-settings-'))
 const file=join(dir,'.storage-settings-v1.json')
 t.after(()=>{if(existsSync(file))unlinkSync(file);rmdirSync(dir)})
 const random=()=>randomBytes(32).toString('base64url')
 Object.assign(process.env,{NODE_ENV:'test',DATABASE_URL:'mysql://noop:none@127.0.0.1:1/unused',
  COLLECT_STORAGE:dir,COLLECT_SECRET:random(),COLLECT_STORAGE_DRIVER:'local',
  KODO_ACCESS_KEY:'',KODO_SECRET_KEY:'',KODO_ENCRYPTION_KEY:'',KODO_BUCKET:''})
 const log=t.mock.fn(async()=>({}))
 globalThis.kcdb={log:{create:log}}
 t.after(()=>{delete globalThis.kcdb})
 const {storageSettings:settings,loadStorageSettings:restore}=await import('../server/utils/storage-settings.ts')
 const post=payload=>settings({method:'POST',node:{req:{headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify(payload))}}})
 const get=()=>settings({method:'GET'})
 const probe=t.mock.method(S3Client.prototype,'send',async command=>{
  assert.ok(command instanceof HeadBucketCommand)
  assert.equal(command.input.Bucket,'collector-fixture')
  return {}
 })
 const accessKeyId=random(),secretAccessKey=random()
 const data={action:'save',enabled:true,bucket:'collector-fixture',accessKeyId,secretAccessKey,revision:'environment'}
 assert.equal((await get()).masterReady,false)
 await assert.rejects(post(data),/加密主密钥/)
 assert.equal(existsSync(file),false)
 process.env.KODO_ENCRYPTION_KEY=randomBytes(32).toString('base64')
 const result=await post(data)
 assert.ok(result.enabled&&result.masterReady&&result.bucketLocked&&result.fromFile)
 assert.equal(probe.mock.callCount(),0)
 const stored=readFileSync(file,'utf8')
 for(const key of [accessKeyId,secretAccessKey,process.env.KODO_ENCRYPTION_KEY]){
  assert.ok(!JSON.stringify(result).includes(key))
  assert.ok(!stored.includes(key))
  assert.ok(!JSON.stringify(log.mock.calls).includes(key))
 }
 await assert.rejects(post(data),/刷新/)
 const next={...data,revision:result.revision,accessKeyId:'',secretAccessKey:''}
 await assert.rejects(post({...next,bucket:'different-bucket'}),/迁移/)
 const trial=await post({...next,action:'test'})
 assert.equal(trial.ok,true)
 assert.equal(probe.mock.callCount(),1)
 assert.equal(readFileSync(file,'utf8'),stored)
 probe.mock.mockImplementation(async()=>{throw {$metadata:{httpStatusCode:403}}})
 assert.equal((await post({...next,action:'test'})).ok,false)
 const other=await post({...next,secretAccessKey:randomUUID()})
 assert.notEqual(other.revision,result.revision)
 restore()
 assert.deepEqual(await get(),other)
 assert.equal(log.mock.callCount(),2)
})
