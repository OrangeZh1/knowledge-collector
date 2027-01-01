// 由执行器创建并迁移一次性空库，测试本身不清库、不读取开发配置。
// COLLECT_TEST_DATABASE_URL=mysql://test_user:...@127.0.0.1:<专用端口>/knowledge_collector_test_<运行标识>
// 执行端可将 COLLECT_TEST_WORKDIR 指向受管工作目录。测试后该目录和数据库由同一执行器回收。
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { mkdtemp, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'

const nonce = () => randomBytes(24).toString('hex')
const digest = data => createHash('sha256').update(data).digest('hex')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')

async function emptyDatabase() {
  const url = process.env.COLLECT_TEST_DATABASE_URL
  assert.ok(url, '必须提供独立的 COLLECT_TEST_DATABASE_URL，拒绝默认连接开发实例')
  let target
  try { target = new URL(url) } catch { assert.fail('测试数据库连接格式无效') }
  assert.ok(target.protocol === 'mysql:' && target.hostname === '127.0.0.1' &&
    target.port && !['3306', '33817', '33818'].includes(target.port) &&
    !target.search && !target.hash && target.username && target.password &&
    /^\/knowledge_collector_test_[a-z0-9_]{4,36}$/.test(target.pathname),
    '仅允许本机回环地址上的专用测试端口和带运行标识的一次性 MySQL 库')
  const { PrismaClient } = await import('@prisma/client')
  const db = new PrismaClient({ datasourceUrl: url })
  try {
    const [actual] = await db.$queryRawUnsafe('SELECT DATABASE() AS dbName')
    assert.equal(actual.dbName, target.pathname.slice(1))
    for (const table of ['project', 'question', 'entry', 'attachment', 'sample', 'log', 'login']) {
      assert.equal(await db[table].count(), 0, '测试实例必须为空，发现已有数据，停止测试')
    }
  } finally {
    await db.$disconnect()
  }
  return url
}

async function start(t) {
  const database = await emptyDatabase()
  const work = await mkdtemp(join(process.env.COLLECT_TEST_WORKDIR || tmpdir(), 'collector-test-'))
  const storage = join(work, 'attachments')
  const portPicker = createServer()
  portPicker.listen(0, '127.0.0.1')
  await once(portPicker, 'listening')
  const { port } = portPicker.address()
  await new Promise(resolve => portPicker.close(resolve))
  assert.ok(![4810, 4811, 4812].includes(port))
  // 模拟本机反代到应用端口，浏览器使用的外部地址始终是本次测试生成的地址。
  const address = 'http://127.0.0.1:' + port
  const origin = 'https://127.0.0.1:' + port
  const username = 'qa-' + randomUUID().slice(0, 8)
  const password = nonce()
  const env = {
    NODE_ENV: 'test', DATABASE_URL: database, COLLECT_PORT: String(port), COLLECT_ORIGIN: origin,
    COLLECT_STORAGE_DRIVER: 'local', COLLECT_STORAGE: storage, COLLECT_SECRET: nonce(),
    COLLECT_ADMIN_USER: username, COLLECT_ADMIN_PASSWORD: password
  }
  for (const k of ['SystemRoot', 'TEMP', 'TMP', 'PATH', 'LANG', 'HOME', 'USERPROFILE']) {
    if (process.env[k]) env[k] = process.env[k]
  }
  const service = spawn(process.execPath, [fileURLToPath(new URL('../server/main.ts', import.meta.url))], {
    cwd: work, env, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']
  })
  t.after(async () => {
    if (service.exitCode != null || service.signalCode != null) return
    const stopped = once(service, 'exit')
    service.kill('SIGTERM')
    const deadline = setTimeout(() => service.kill('SIGKILL'), 5000)
    try { await stopped } finally { clearTimeout(deadline) }
  })
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('测试实例未就绪')), 20000)
    const done = error => {
      clearTimeout(timeout)
      if (error) reject(error)
      else resolve()
    }
    service.once('error', () => done(Error('无法启动测试进程')))
    service.once('exit', () => done(Error('测试实例提前退出')))
    let output = ''
    service.stdout.on('data', chunk => {
      output = (output + chunk).slice(-1024)
      if (output.includes(origin)) done()
    })
  })

  const writer=randomBytes(32).toString("hex")
  let session
  async function send(path, { status = 200, admin = false, token, data, raw = false, owner=writer, viewer } = {}) {
    const post = data !== undefined
    const form = data instanceof FormData
    const headers = { origin, 'x-collector': '1' }
    if (admin) {
      assert.ok(session, '缺少当前测试的管理员会话')
      headers.cookie = session
    }
    if (token) headers['x-form-key'] = token
    if (token && owner && !viewer) headers['x-submitter-key'] = owner
    if (viewer) headers['x-view-key'] = viewer
    if (post && !form) headers['content-type'] = 'application/json'
    const res = await fetch(address + '/api/' + path, {
      method: post ? 'POST' : 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(15000),
      body: form ? data : JSON.stringify(data)
    })
    const content = Buffer.from(await res.arrayBuffer())
    assert.equal(res.status, status, path + ' 预期 ' + status + '，收到 ' + res.status)
    if (raw) return { content, headers: res.headers }
    return status >= 400 ? null : JSON.parse(content.toString('utf8'))
  }
  const get = path => send(path, { admin: true })
  const post = (path, data, status = 200) => send(path, { data, admin: true, status })
  const login = async () => {
    const response = await send('login', { data: { username, password }, raw: true })
    session = response.headers.getSetCookie().map(line => line.split(';')[0]).find(c => /^collector_sid=.+/.test(c))
    assert.ok(session, '未收到管理员会话')
  }
  const token = (link, path) => {
    const parsed = new URL(link)
    assert.ok(parsed.origin === origin && parsed.pathname === path && !parsed.search && parsed.hash.length > 1)
    return parsed.hash.slice(1)
  }
  return { send, get, post, login, username, storage, token }
}

function submission(questionId, fields = {}, files = []) {
  const data = new FormData()
  for (const [key, value] of Object.entries({ questionId, requestKey: randomUUID(), ...fields })) {
    data.set(key, String(value))
  }
  for (const [filename, bytes] of files) data.append('files', new Blob([bytes]), filename)
  return data
}

// 只读取本测试产生的小型 ZIP。以中央目录的大小为准，支持 yazl 的流式数据描述符。
function archiveEntries(buf) {
  const end = buf.lastIndexOf(Buffer.from('504b0506', 'hex'))
  assert.ok(end >= 0 && end + 22 <= buf.length, 'ZIP 缺少完整的结束记录')
  const count = buf.readUInt16LE(end + 10)
  let pos = buf.readUInt32LE(end + 16)
  const entries = new Map()
  for (let n = 0; n < count; n++) {
    assert.equal(buf.readUInt32LE(pos), 0x02014b50)
    const type = buf.readUInt16LE(pos + 10)
    const size = buf.readUInt32LE(pos + 20)
    const nameLength = buf.readUInt16LE(pos + 28)
    const name = buf.toString('utf8', pos + 46, pos + 46 + nameLength)
    assert.ok(!entries.has(name) && !name.split('/').some(s => s === '..' || s === ''))
    const local = buf.readUInt32LE(pos + 42)
    assert.equal(buf.readUInt32LE(local), 0x04034b50)
    const from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const raw = buf.subarray(from, from + size)
    assert.ok(type === 0 || type === 8)
    const bytes = type === 8 ? inflateRawSync(raw, { maxOutputLength: 1024 * 1024 }) : raw
    assert.equal(bytes.length, buf.readUInt32LE(pos + 24))
    entries.set(name, bytes)
    pos += 46 + nameLength + buf.readUInt16LE(pos + 30) + buf.readUInt16LE(pos + 32)
  }
  assert.equal(pos, end)
  return entries
}

test('独立采集系统从填写到归档及验收', { timeout: 90000 }, async t => {
  const { send, get, post, login, username, storage, token } = await start(t)
  const run = randomUUID().slice(0, 8)
  const query = '临时调整到店时间要提前多久？'
  const expected = '以当期门店通知为准'
  const otherText = '仅乙方可见-' + run
  const files = [['原始说明.txt', Buffer.from('讲义-' + run)], ['示意图片.png', png]]
  const body = { contributor: '测试经办人', text: '原始说明-' + run, testQuestion: query, expected, requestKey: randomUUID() }
  const project = async label => {
    const company = label + run
    const result = await post('projects', {
      company, title: '采集表', days: 7, questions: [{ label: '产品说明', prompt: '填写产品说明' }]
    })
    const path = 'projects/' + result.id
    const detail = () => get(path)
    const task = await detail()
    assert.equal(task.total, 1)
    const invite = token(task.link, '/fill')
    const form = () => send('intake', { token: invite })
    const publicView = await form()
    assert.equal(publicView.company, company)
    assert.equal(publicView.kodo, false)
    const standard = publicView.questions.filter(q => !q.supplementary)
    assert.equal(standard.length, 1)
    assert.equal(standard[0].filled, false)
    return { id: result.id, company, path, detail, invite, form, question: standard[0].id }
  }

  await send('projects', { status: 401 })
  await send('login', { data: { username, password: 'invalid' }, status: 401 })
  await login()
  assert.equal((await get('session')).logged, true)
  const a = await project('甲方')
  const b = await project('乙方')
  const submit = (client, data, status = 200) => send('intake', { data, status, token: client.invite })
  await submit(a, submission(b.question, { text: '跨客户提交' }), 400)
  await submit(a, submission(a.question), 400)
  await submit(a, submission(a.question, {}, [['不支持.exe', Buffer.from('placeholder')]]), 400)
  assert.equal((await b.detail()).entries, 0)
  await submit(b, submission(b.question, { text: otherText }))

  const retry = () => submit(a, submission(a.question, body, files))
  const [saved, repeated] = await Promise.all([retry(), retry()])
  assert.equal(saved.id, repeated.id)
  assert.deepEqual([saved.repeat, repeated.repeat].sort(), [false, true])
  const first = await a.detail()
  assert.equal(first.done, 1)
  assert.equal(first.entries, 1)
  const record = first.rows[0]
  assert.equal(record.testQuestion, query)
  assert.equal(record.expected, expected)
  assert.equal(record.files.length, files.length)
  assert.deepEqual((await readdir(storage)).sort(), record.files.map(f => f.id).sort())
  const publicView = await a.form()
  assert.equal(publicView.questions.find(q => q.id === a.question).filled, true)
  assert.ok(!JSON.stringify(publicView).includes(body.text))
  assert.ok(!JSON.stringify(publicView).includes(record.files[0].id))
  assert.equal((await get('inbox?project=' + a.id)).count, 1)
  assert.equal((await get('inbox?project=' + a.id + '&q=' + encodeURIComponent(otherText))).count, 0)
  for (const [filename, bytes] of files) {
    const file = record.files.find(f => f.filename === filename)
    assert.ok(file)
    assert.equal(file.digest, digest(bytes))
    await send('files/' + file.id, { status: 401, token: b.invite })
    const opened = await send('files/' + file.id, { raw: true, admin: true })
    assert.deepEqual(opened.content, bytes)
  }

  const note = '请补充说明生效日期'
  await post(a.path + '/followup', { questionId: a.question, note })
  assert.equal((await a.detail()).done, 0)
  assert.equal((await a.form()).questions.find(q => q.id === a.question).followup, note)
  await submit(a, submission(a.question, { text: '新版公告发布后生效' }))
  const updated = await a.detail()
  assert.equal(updated.followup, 0)
  assert.equal(updated.done, 1)
  assert.equal(updated.entries, 2)

  const addSample = async client => {
    await post(client.path + '/samples', { query, answer: '示例回答-' + client.company, source: '当期通知' })
    return (await client.detail()).samples[0]
  }
  const sample = await addSample(a)
  const other = await addSample(b)
  await post(a.path + '/review-link', { issue: true }, 400)
  await post(a.path + '/visibility', { sampleId: other.id, visible: true }, 404)
  await post(a.path + '/visibility', { sampleId: sample.id, visible: true })
  await post(a.path + '/review-link', { issue: true })
  const reviewKey = token((await a.detail()).reviewLink, '/review')
  const review = (data, status = 200) => send('review', { token: reviewKey, data, status })
  await send('review', { token: a.invite, status: 410 })
  await send('intake', { token: reviewKey, status: 404 })
  const answer = await review()
  assert.deepEqual(answer.samples.map(r => r.id), [sample.id])
  assert.ok(!JSON.stringify(answer).includes(body.text))
  await review({ id: other.id, result: 'accepted', comment: '' }, 409)
  await review({ id: sample.id, result: 'change', comment: '' }, 400)
  await review({ id: sample.id, result: 'change', comment: '请说明具体时间' })
  assert.equal((await a.detail()).samples[0].comment, '请说明具体时间')
  await review({ id: sample.id, result: 'accepted', comment: '已核对' })
  assert.equal((await b.detail()).samples[0].result, 'pending')

  await post(a.path + '/close', { revision: updated.revision })
  await send('intake', { token: a.invite, status: 410 })
  await submit(a, submission(a.question, { text: '关闭后补交' }), 410)
  assert.equal((await review()).samples[0].result, 'accepted')
  await post(a.path + '/review-link', { issue: false })
  await review(undefined, 410)
  await post(a.path + '/open', { revision: updated.revision, days: 7 })
  await send('intake', { token: a.invite, status: 404 })
  const freshKey = token((await a.detail()).link, '/fill')
  assert.equal((await send('intake', { token: freshKey })).company, a.company)

  await send(a.path + '/archive', { token: a.invite, status: 401 })
  const archive = await send(a.path + '/archive', { admin: true, raw: true })
  assert.match(archive.headers.get('content-type'), /^application\/zip/)
  const zip = archiveEntries(archive.content)
  const manifest = JSON.parse(zip.get('资料清单.json').toString())
  assert.equal(manifest.company, a.company)
  assert.ok(!JSON.stringify(manifest).includes(otherText))
  const items = manifest.sections.flatMap(s => s.items)
  assert.equal(items.length, 2)
  const exported = items.find(i => i.id === saved.id)
  assert.equal(exported.text, body.text)
  assert.equal(exported.testQuestion, query)
  assert.equal(exported.expected, expected)
  assert.equal(zip.get(exported.files[0].path).length, exported.files[0].bytes)
  for (const [filename, original] of files) {
    const item = exported.files.find(f => f.name === filename)
    assert.equal(item.sha256, digest(original))
    assert.deepEqual(zip.get(item.path), original)
  }
  assert.equal(JSON.parse(zip.get('验收反馈.json').toString())[0].result, 'accepted')
  // 两名同名填写人、跨项目及负责人访问边界。仅使用本测试产生的任务。
  const c = await project('个人管理')
  const another = randomBytes(32).toString('hex')
  const asOwner = (path, options={}) => send(path, {token:options.viewer?c.id:c.invite,...options})
  const mine = (options={}) => asOwner('records',options)
  const createKey=randomUUID()
  const firstInput = submission(c.question,{text:'首版内容',contributor:'同名',requestKey:createKey},files)
  await asOwner('intake',{data:firstInput,owner:null,status:403})
  const mineId = (await asOwner('intake',{data:firstInput})).id
  const otherId = (await asOwner('intake',{data:submission(c.question,{text:'保密资料',contributor:'同名'}),owner:another})).id
  // 恢复同一草稿的另一个窗口不能用旧请求号提交不同正文或同名不同内容的文件。
  const sameKey = (text,attachments)=>submission(c.question,{text,contributor:'同名',requestKey:createKey},attachments)
  await asOwner('intake',{data:sameKey('另一窗口',files),status:409})
  await asOwner('intake',{data:sameKey('首版内容',[[files[0][0],Buffer.from('另一个文档')],files[1]]),status:409})
  assert.equal((await asOwner('intake',{data:sameKey('首版内容',files)})).repeat,true)
  const personal = 'records/'+mineId
  const one = await asOwner(personal)
  assert.equal(one.version,1)
  assert.equal(one.ownerDigest,undefined)
  assert.equal(one.requestKey,undefined)
  assert.deepEqual((await mine()).map(r=>r.id),[mineId])
  assert.deepEqual((await mine({owner:another})).map(r=>r.id),[otherId])
  await mine({owner:null,status:403})
  await asOwner(personal,{owner:another,status:404})
  await asOwner(personal,{token:b.invite,status:404})
  const original = one.files.find(f=>f.filename===files[0][0])
  const retained = one.files.find(f=>f.filename===files[1][0])
  const originalPath = personal+'/'+original.id
  const previewPath = personal+'/'+retained.id+'?preview=1'
  assert.deepEqual((await asOwner(previewPath,{raw:true})).content,png)
  await asOwner(originalPath,{owner:another,status:404})
  const modify = (rev,extra={})=>submission(c.question,{editId:mineId,revision:rev,keep:JSON.stringify([retained.id]),
    contributor:'同名',text:'第二版正文',testQuestion:'修改的问题',expected:'修改的答案',...extra},[['新版.txt',Buffer.from('新版')]])
  await asOwner('intake',{data:modify(1),owner:another,status:404})
  await asOwner('intake',{data:modify(1,{keep:JSON.stringify([randomUUID()])}),status:400})
  const retryKey=randomUUID()
  await post(c.path+'/followup',{questionId:c.question,note:'请补交活动原件'})
  const changed=await asOwner('intake',{data:modify(1,{requestKey:retryKey})})
  assert.equal(changed.id,mineId)
  assert.equal((await c.form()).questions[0].followup,'请补交活动原件')
  assert.equal((await get('inbox?project='+c.id+'&q='+encodeURIComponent('原始说明.txt'))).count,0)
  assert.equal((await get('inbox?project='+c.id+'&q='+encodeURIComponent('新版.txt'))).count,1)
  await asOwner('intake',{data:modify(1,{requestKey:retryKey,text:'不同版本'}),status:409})
  assert.equal((await asOwner('intake',{data:sameKey('首版内容',files)})).repeat,true)
  assert.equal((await asOwner('intake',{data:modify(1,{requestKey:retryKey})})).repeat,true)
  await asOwner('intake',{data:modify(1),status:409})
  const second=await asOwner(personal)
  assert.equal(second.version,2)
  assert.equal(second.files.length,2)
  assert.equal(second.status,'modified')
  assert.equal(second.versions.length,1)
  assert.equal(second.versions[0].text,'首版内容')
  assert.equal(second.versions[0].files.length,2)
  assert.equal(second.testQuestion,'修改的问题')
  assert.equal(second.expected,'修改的答案')
  assert.deepEqual((await asOwner(originalPath,{raw:true})).content,files[0][1])
  const issueViewer=async(issue,viewerRev)=>post(c.path+'/viewer',{issue,viewerRev})
  await issueViewer(true,0)
  const detail=await c.detail()
  assert.equal(token(detail.link,'/fill'),c.invite)
  const viewer=detail.viewerLink.split('~view.')[1]
  assert(viewer)
  assert.equal(new URL(detail.viewerLink).hash,'#'+c.id+'~view.'+viewer)
  assert(!detail.viewerLink.includes(c.invite))
  await asOwner('intake',{token:c.id,status:404})
  await asOwner('intake',{token:c.id,data:submission(c.question,{text:'不能写入'}),status:404})
  await asOwner('upload-ticket',{viewer,data:{},status:403})
  const viewerIntro=await asOwner('intake',{viewer})
  assert.deepEqual(Object.keys(viewerIntro).sort(),['company','title'])
  assert.equal((await mine({viewer})).length,2)
  await asOwner(originalPath,{viewer,status:404})
  assert.deepEqual((await asOwner(previewPath,{viewer,raw:true})).content,png)
  await asOwner(personal,{viewer,data:{action:'withdraw',revision:2},status:403})
  await asOwner('intake',{viewer,data:modify(2),status:403})
  await asOwner(personal,{data:{action:'confirm',revision:2},status:403})
  const adminEntry = 'entries/'+mineId
  await post(adminEntry,{action:'confirm',revision:2})
  await asOwner('intake',{data:modify(3),status:409})
  await asOwner(personal,{data:{action:'withdraw',revision:3},status:409})
  await asOwner(personal,{data:{action:'request',revision:3,note:'更新服务说明'}})
  assert.equal((await get(adminEntry)).status,'requested')
  assert(!JSON.stringify(await mine({viewer})).includes('更新服务说明'))
  await post(adminEntry,{action:'reopen',revision:4})
  await post(adminEntry,{action:'supplement',revision:5,note:'请补充有效期'})
  assert.equal((await asOwner(personal)).note,'请补充有效期')
  assert(!JSON.stringify(await c.form()).includes('请补充有效期'))
  const visible=await mine({viewer})
  assert(visible.every(row=>!('note' in row)&&!('ownerDigest' in row)))
  assert(!JSON.stringify(visible).includes('请补充有效期'))
  const downloadArchive=async()=>archiveEntries((await send(c.path+'/archive',{admin:true,raw:true})).content)
  const currentArchive=await downloadArchive()
  const manifestNow=currentArchive.get('资料清单.json').toString()
  assert(manifestNow.includes('第二版正文')&&!manifestNow.includes('首版内容')&&!manifestNow.includes('原始说明.txt'))
  await asOwner(personal,{data:{action:'withdraw',revision:6}})
  assert.equal((await asOwner(personal)).status,'withdrawn')
  assert.equal((await get(adminEntry)).versions.length,1)
  await asOwner('intake',{data:modify(7),status:409})
  assert.equal((await mine({viewer})).length,1)
  await asOwner(previewPath,{viewer,status:404})
  assert(!(await downloadArchive()).get('资料清单.json').toString().includes('第二版正文'))
  assert.equal((await get('inbox?project='+c.id)).count,1)
  assert.equal((await c.detail()).entries,1)
  // 模拟升级前的匿名旧资料，仅在前面验证的一次性测试库中创建。
  const {PrismaClient}=await import('@prisma/client')
  const fixture=new PrismaClient({datasourceUrl:process.env.COLLECT_TEST_DATABASE_URL})
  try{
   const anon=await fixture.entry.create({data:{questionId:c.question,requestKey:randomUUID(),contributor:'',text:'旧稿'}})
   await post('entries/'+anon.id,{action:'supplement',revision:1,note:'个人补交'},409)
   const older=(await c.detail()).rows.find(r=>r.id===anon.id)
   assert.equal(older.canSupplement,false)
   assert.equal(older.status,'submitted')
  }finally{await fixture.$disconnect()}
  await issueViewer(false,1)
  await mine({viewer,status:403})
  assert.equal((await c.detail()).link,detail.link)
  await post(c.path+'/close',{revision:detail.revision})
  await mine({status:410})
  await asOwner(originalPath,{status:410})
  await post('logout', {})
  await send('projects', { admin: true, status: 401 })
})
