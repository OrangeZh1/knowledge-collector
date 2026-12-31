// 在开发机生成 Linux 运行包。生产机只启动已验收的产物。
import {build} from 'esbuild'
import {createRequire} from 'node:module'
import {existsSync,mkdirSync,copyFileSync,readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {dirname,resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
const require=createRequire(import.meta.url)
const dest=resolve('dist/current')
const lib='libquery_engine-debian-openssl-3.0.x.so.node'
const generated=dirname(require.resolve('.prisma/client/default',{paths:[require.resolve('@prisma/client')]}))
const engine=[join(generated,lib),resolve('.local/release-prisma/generated',lib)].find(existsSync)
if(!engine)throw Error('需要运行 pnpm db:generate 生成 Linux 查询引擎')
for(const folder of ['server','public'])mkdirSync(join(dest,folder),{recursive:true})
const rev=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
const files=['server/main.mjs','server/'+lib]
const banner="import {createRequire as _makeRequire} from 'node:module';import {fileURLToPath as _localFile} from 'node:url';const require=_makeRequire(import.meta.url),__dirname=_localFile(new URL('.',import.meta.url)),__filename=_localFile(import.meta.url);"
await build({
 entryPoints:['server/main.ts'],bundle:true,platform:'node',target:'node24',format:'esm',mainFields:['module','main'],
 // 七牛 SDK 的可选代理插件仅用于 URLLIB_ENABLE_PROXY。此包只使用直连。
 external:['proxy-agent'],
 outfile:join(dest,'server/main.mjs'),sourcemap:false,banner:{js:banner},legalComments:'inline',minifySyntax:true,
 define:{'process.env.NODE_ENV':'"production"'}
})
copyFileSync(engine,join(dest,files[1]))
for(const name of readdirSync('public')){
 if(!/^[a-z0-9-]+\.(html|svg|css|js|png)$/.test(name))throw Error('不允许的前端文件 '+name)
 copyFileSync(join('public',name),join(dest,'public',name))
 files.push('public/'+name)
}
const sha256=path=>createHash('sha256').update(readFileSync(join(dest,path))).digest('hex')
const hashes=Object.fromEntries(files.map(x=>[x,sha256(x)]))
writeFileSync(resolve('dist/manifest.json'),JSON.stringify({rev,hashes},null,2))
console.log('已生成独立运行目录',dest,rev)
