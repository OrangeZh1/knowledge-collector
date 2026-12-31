// 仅在本地首次开发时创建本项目的独立 MySQL，不会访问其他实例。
import { mkdirSync, existsSync, writeFileSync, readFileSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawn,spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createConnection } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
const root=fileURLToPath(new URL('../',import.meta.url))
process.chdir(root)
const local=resolve('.local'),db=resolve('.local/mysql'),sql=resolve('.local/setup.sql')
const nonce=()=>randomBytes(24).toString('hex')
function online(){return new Promise(done=>{const c=createConnection(33818,'127.0.0.1');c.once('connect',()=>{c.destroy();done(true)});c.once('error',()=>done(false))})}
if(await online())throw Error('33818 端口已被占用，不接管现有服务')
const fresh=!existsSync(db)
if(fresh&&existsSync('.env'))throw Error('已有 .env，开发实例不覆盖已有配置。')
if(!fresh&&(!existsSync('.env')||existsSync(sql)))throw Error('开发状态需核对，请检查 .local/mysql 和 .env')
mkdirSync(local,{recursive:true})
const flags=['--no-defaults','--datadir='+db,'--bind-address=127.0.0.1','--port=33818','--mysqlx=0','--innodb-buffer-pool-size=64M','--console']
if(fresh){
 const pw=nonce()
 const init=spawnSync('mysqld',['--no-defaults','--datadir='+db,'--initialize-insecure','--log-error='+resolve('.local/init.log')],{windowsHide:true})
 if(init.status!==0)throw Error('初始化失败，查看 .local/init.log')
 writeFileSync('.env',[
  'DATABASE_URL=mysql://collector:'+pw+'@127.0.0.1:33818/knowledge_collector',
  'COLLECT_SECRET='+nonce(),'COLLECT_ADMIN_PASSWORD='+nonce().slice(0,20),
  'COLLECT_STORAGE='+resolve('.local/inbox').replaceAll('\\','/'),
  'COLLECT_ORIGIN=http://localhost:4812','COLLECT_ADMIN_USER=admin'
 ].join('\n')+'\n',{mode:0o600,flag:'wx'})
 writeFileSync(sql,[
  "ALTER USER 'root'@'localhost' IDENTIFIED BY '"+nonce()+"';",
  'CREATE DATABASE knowledge_collector CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;',
  "CREATE USER 'collector'@'127.0.0.1' IDENTIFIED BY '"+pw+"';",
  "GRANT ALL PRIVILEGES ON knowledge_collector.* TO 'collector'@'127.0.0.1';"
 ].join('\n')+'\n',{mode:0o600,flag:'wx'})
 flags.push('--init-file='+sql)
}
const p=spawn('mysqld',flags,{windowsHide:true,stdio:'inherit'})
p.on('error',err=>console.error(err.message))
for(let i=0;i<120;i++){
 if(await online()){
  const url=readFileSync('.env','utf8').split(/\r?\n/).find(l=>l.startsWith('DATABASE_URL='))
  const pass=new URL(url.slice(13)).password
  const test=spawnSync('mysql',['--no-defaults','-h127.0.0.1','-P33818','-ucollector','knowledge_collector','-N','-e','SELECT DATABASE()'],{windowsHide:true,env:{...process.env,MYSQL_PWD:pass},encoding:'utf8'})
  if(test.status===0&&test.stdout.trim()==='knowledge_collector'){
   if(fresh)unlinkSync(sql)
   writeFileSync(resolve('.local/mysql-owner.json'),JSON.stringify({pid:p.pid,port:33818,owner:root,purpose:'知识采集本机开发'}))
   console.log('采集系统 MySQL 已就绪，端口 33818')
   break
  }
 }
 if(p.exitCode!==null||i===119)throw Error('未能验证采集系统 MySQL，请检查本机配置')
 await wait(500)
}
