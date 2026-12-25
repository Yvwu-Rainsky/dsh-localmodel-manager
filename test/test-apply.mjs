// apply() 集成测试：假 ctx 跑真实路由，验证读写闭环与请求契约。
// 运行: node test-apply.mjs
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const PLUGIN = path.resolve(import.meta.dirname, '..', 'index.js')

function makeHarness() {
  const routes = new Map()
  const ctx = {
    effect(fn) { return fn() },
    webServer: {
      register(def) {
        routes.set(def.path, def.handler)
        return () => routes.delete(def.path)
      },
    },
  }
  return { ctx, routes }
}

function makeReqRes(payload, method = 'GET') {
  const chunks = payload === undefined ? [] : [Buffer.from(JSON.stringify(payload), 'utf8')]
  const req = { method, async *[Symbol.asyncIterator]() { for (const c of chunks) yield c } }
  const captured = { status: 0, body: '' }
  const res = {
    writeHead(status) { captured.status = status },
    end(body) { captured.body = body ?? '' },
  }
  return { req, res, captured }
}

async function call(handler, payload, method = 'GET') {
  const { req, res, captured } = makeReqRes(payload, method)
  await handler(req, res)
  let json = null
  try { json = JSON.parse(captured.body) } catch { /* not JSON */ }
  return { status: captured.status, json }
}

let pass = 0, fail = 0
async function test(name, fn) {
  try { await fn(); pass++; console.log(`  ✓ ${name}`) }
  catch (e) { fail++; console.log(`  ✗ ${name}`); console.log(`      ${e.message}`) }
}

// 用临时目录，绝不碰生产配置
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apply-txt-'))
process.env.OLLAMA_PROMPTS_DIR = tmp

const mod = await import(pathToFileURL(PLUGIN).href)
const { ctx, routes } = makeHarness()
mod.apply(ctx)

const getRoute = () => routes.get('/ollama-console/prompts')
// POST 与 GET 共用同一个 handler，靠 request.method 区分；
// 调用方通过 call(route, payload, 'POST') 指定。
const postRoute = () => routes.get('/ollama-console/prompts')

await test('apply 注册了 9 条路由', () => {
  // status / start / stop / strata / models / model-info / model-edit / prompts / open
  assert.equal(routes.size, 9, [...routes.keys()].join(', '))
})

await test('保留原有 status/start/stop', () => {
  assert.ok(routes.has('/ollama-console/status'))
  assert.ok(routes.has('/ollama-console/start'))
  assert.ok(routes.has('/ollama-console/stop'))
})

await test('注册了 strata 控制路由', () => {
  assert.ok(routes.has('/ollama-console/strata'))
})

await test('注册了 open 路由', () => {
  assert.ok(routes.has('/ollama-console/open'))
})

await test('open 拒绝不存在的文件', async () => {
  const r = await call(routes.get('/ollama-console/open'), { model: 'no-such-model' }, 'POST')
  assert.equal(r.status, 404)
  assert.match(r.json.error, /不存在/)
})

await test('open 拒绝非法模型名', async () => {
  const r = await call(routes.get('/ollama-console/open'), { model: 'a/b' }, 'POST')
  assert.equal(r.status, 400)
  assert.match(r.json.error, /文件名/)
})

await test('空目录返回 0 条规则', async () => {
  const r = await call(getRoute())
  assert.equal(r.status, 200)
  assert.deepEqual(r.json.rules, [])
  assert.equal(r.json.dir, tmp)
})

await test('保存一条规则写入 .txt', async () => {
  const r = await call(postRoute(), { action: 'save', model: 'qwen2.5-7b', prompt: '正文内容' }, 'POST')
  assert.equal(r.status, 200)
  assert.equal(r.json.ok, true)
  assert.equal(r.json.rules.length, 1)
  assert.ok(fs.existsSync(path.join(tmp, 'qwen2.5-7b.txt')))
})

await test('磁盘上是纯文本，无转义', () => {
  const raw = fs.readFileSync(path.join(tmp, 'qwen2.5-7b.txt'), 'utf8')
  assert.equal(raw, '正文内容')
})

await test('多行文本原样落盘', async () => {
  const text = '第一行\n第二行\n"带引号"\nC:\\path\\to'
  await call(postRoute(), { action: 'save', model: 'multi', prompt: text }, 'POST')
  const raw = fs.readFileSync(path.join(tmp, 'multi.txt'), 'utf8')
  assert.equal(raw, text)
})

await test('GET 能读回刚才的规则', async () => {
  const r = await call(getRoute())
  const rule = r.json.rules.find(x => x.model === 'multi')
  assert.ok(rule, '应读到 multi')
  assert.equal(rule.prompt, '第一行\n第二行\n"带引号"\nC:\\path\\to')
})


await test('通配规则写入安全文件名 + #model 行', async () => {
  await call(postRoute(), { action: 'save', model: 'qwen2.5-3b-*', prompt: '通配' }, 'POST')
  const file = path.join(tmp, 'qwen2.5-3b-_star_.txt')
  assert.ok(fs.existsSync(file), '应创建安全文件名')
  const raw = fs.readFileSync(file, 'utf8')
  assert.match(raw, /^#model: qwen2.5-3b-\*\n通配$/)
  const r = await call(getRoute())
  assert.ok(r.json.rules.some(x => x.model === 'qwen2.5-3b-*'))
})

await test('空模型名被拒绝', async () => {
  const r = await call(postRoute(), { action: 'save', model: '  ', prompt: 'x' }, 'POST')
  assert.equal(r.status, 400)
  assert.match(r.json.error, /模型名/)
})

await test('非法文件名字符被拒绝', async () => {
  const r = await call(postRoute(), { action: 'save', model: 'a/b', prompt: 'x' }, 'POST')
  assert.equal(r.status, 400)
  assert.match(r.json.error, /文件名/)
})

await test('删除规则', async () => {
  const r = await call(postRoute(), { action: 'delete', model: 'multi' }, 'POST')
  assert.equal(r.status, 200)
  assert.equal(r.json.rules.some(x => x.model === 'multi'), false)
  assert.equal(fs.existsSync(path.join(tmp, 'multi.txt')), false)
})

await test('删除不存在的规则不报错', async () => {
  const r = await call(postRoute(), { action: 'delete', model: 'ghost' }, 'POST')
  assert.equal(r.status, 200)
  assert.equal(r.json.ok, true)
})

await test('toggle 关闭注入创建 off 文件', async () => {
  const r = await call(postRoute(), { action: 'toggle', enabled: false }, 'POST')
  assert.equal(r.json.enabled, false)
  assert.ok(fs.existsSync(path.join(tmp, 'off')))
})

await test('toggle 开启删除 off 文件', async () => {
  const r = await call(postRoute(), { action: 'toggle', enabled: true }, 'POST')
  assert.equal(r.json.enabled, true)
  assert.equal(fs.existsSync(path.join(tmp, 'off')), false)
})

await test('debug=1 返回目录与实际内容', async () => {
  const handler = getRoute()
  const captured = { status: 0, body: '' }
  const req = { url: '/ollama-console/prompts?debug=1', async *[Symbol.asyncIterator]() {} }
  await handler(req, { writeHead(s) { captured.status = s }, end(b) { captured.body = b } })
  const j = JSON.parse(captured.body)
  assert.equal(j.dir, tmp)
  assert.equal(j.exists, true)
  assert.ok(Array.isArray(j.listing))
  assert.ok(j.listing.some(x => x.name === 'qwen2.5-7b.txt'))
})

await test('手写文件（不经插件）能被 GET 读到', async () => {
  fs.writeFileSync(path.join(tmp, 'handmade.txt'), '手动写的\n第二行', 'utf8')
  const r = await call(getRoute())
  const rule = r.json.rules.find(x => x.model === 'handmade')
  assert.ok(rule)
  assert.equal(rule.prompt, '手动写的\n第二行')
})

await test('保存后立即可读（无缓存滞后）', async () => {
  await call(postRoute(), { action: 'save', model: 'fresh', prompt: '刚写的' }, 'POST')
  const r = await call(getRoute())
  assert.equal(r.json.rules.find(x => x.model === 'fresh').prompt, '刚写的')
})

// ─── active-model 与模型备注 ────────────────────────────────────────────────

await test('activate 写入 active-model，status 能读到', async () => {
  const r = await call(postRoute(), { action: 'activate', model: 'qwen3.5:4b-q4_K_M_96k' }, 'POST')
  assert.equal(r.status, 200)
  assert.equal(r.json.activeModel, 'qwen3.5:4b-q4_K_M_96k')
  assert.equal(fs.readFileSync(path.join(tmp, 'active-model'), 'utf8').trim(), 'qwen3.5:4b-q4_K_M_96k')
  const s = await call(routes.get('/ollama-console/status'))
  assert.equal(s.json.activeModel, 'qwen3.5:4b-q4_K_M_96k')
})

await test('deactivate 清除 active-model', async () => {
  const r = await call(postRoute(), { action: 'deactivate' }, 'POST')
  assert.equal(r.json.activeModel, null)
  assert.equal(fs.existsSync(path.join(tmp, 'active-model')), false)
})

await test('note 保存与清除模型备注', async () => {
  const r1 = await call(postRoute(), { action: 'note', model: 'qwen3.5:4b-q4_K_M_96k', note: '日常对话用' }, 'POST')
  assert.equal(r1.json.modelNotes['qwen3.5:4b-q4_K_M_96k'], '日常对话用')
  const r2 = await call(postRoute(), { action: 'note', model: 'qwen3.5:4b-q4_K_M_96k', note: '' }, 'POST')
  assert.equal(r2.json.modelNotes['qwen3.5:4b-q4_K_M_96k'], undefined)
})

await test('note 超长被截断到 200 字', async () => {
  const long = 'x'.repeat(300)
  const r = await call(postRoute(), { action: 'note', model: 'm', note: long }, 'POST')
  assert.equal(r.json.modelNotes.m.length, 200)
})

// ─── 提示词治理 ─────────────────────────────────────────────────────────────

await test('过短的提示词文件带 warning 标记', async () => {
  fs.writeFileSync(path.join(tmp, 'tiny.txt'), 'n', 'utf8')
  const r = await call(getRoute())
  const rule = r.json.rules.find(x => x.model === 'tiny')
  assert.ok(rule, '应读到 tiny')
  assert.match(rule.warning, /疑似被截断/)
  assert.equal(rule.bytes, 1)
  fs.rmSync(path.join(tmp, 'tiny.txt'))
})

await test('含 #mode: 的文件带 warning 标记', async () => {
  fs.writeFileSync(path.join(tmp, 'legacy.txt'), '#mode: append\n正文内容足够长足够长足够长足够长足够长', 'utf8')
  const r = await call(getRoute())
  const rule = r.json.rules.find(x => x.model === 'legacy')
  assert.ok(rule)
  assert.match(rule.warning, /#mode/)
  fs.rmSync(path.join(tmp, 'legacy.txt'))
})

await test('archive 把规则移入 prompts-archive', async () => {
  fs.writeFileSync(path.join(tmp, 'orphan-test.txt'), '这条规则没有对应模型，内容足够长足够长足够长', 'utf8')
  const r = await call(postRoute(), { action: 'archive', model: 'orphan-test', file: 'orphan-test.txt' }, 'POST')
  assert.equal(r.status, 200)
  assert.equal(fs.existsSync(path.join(tmp, 'orphan-test.txt')), false)
  const archiveDir = path.join(path.dirname(tmp), 'prompts-archive')
  assert.ok(fs.existsSync(archiveDir), '应创建 prompts-archive')
  assert.ok(fs.readdirSync(archiveDir).some(name => name.startsWith('orphan-test.txt.')), '应归档到 prompts-archive')
})

await test('archive 拒绝非法文件名', async () => {
  const r = await call(postRoute(), { action: 'archive', file: '../evil.txt' }, 'POST')
  assert.equal(r.status, 400)
  assert.match(r.json.error, /文件名不合法/)
})

// ─── 原生模型数据路由 ──────────────────────────────────────────────────────

const modelInfoRoute = () => routes.get('/ollama-console/model-info')
const modelEditRoute = () => routes.get('/ollama-console/model-edit')

await test('model-info 无 name 时返回路径与日志', async () => {
  const r = await call(modelInfoRoute())
  assert.equal(r.status, 200)
  assert.equal(r.json.ok, true)
  assert.equal(r.json.name, null)
  assert.equal(typeof r.json.paths, 'object')
  assert.equal(typeof r.json.log, 'object')
})

await test('model-info 拒绝非法模型名', async () => {
  const r = await call(modelInfoRoute(), undefined, 'GET')
  // 用带 query 的请求验证校验分支
  const captured = { status: 0, body: '' }
  const req = { url: '/ollama-console/model-info?name=bad%20name', async *[Symbol.asyncIterator]() {} }
  await modelInfoRoute()(req, { writeHead(s) { captured.status = s }, end(b) { captured.body = b } })
  assert.equal(captured.status, 500)
  assert.match(JSON.parse(captured.body).error, /不允许的字符/)
})

await test('model-edit 拒绝未知 action', async () => {
  const r = await call(modelEditRoute(), { action: 'nope' }, 'POST')
  assert.equal(r.status, 400)
  assert.match(r.json.error, /未知 action/)
})

await test('model-edit 拒绝带空格的模型名', async () => {
  const r = await call(modelEditRoute(), { action: 'copy', source: 'bad name', destination: 'ok' }, 'POST')
  assert.equal(r.status, 500)
  assert.match(r.json.error, /不允许的字符/)
})

await test('model-edit 拒绝 PUT', async () => {
  const r = await call(modelEditRoute(), undefined, 'PUT')
  assert.equal(r.status, 405)
})

// ─── Strata 控制路由 ───────────────────────────────────────────────────────
//
// These run against the real `strata` CLI, so they only assert the contract the
// panel depends on, and they never start or stop anything: a test must not
// commandeer the machine's GPU.

const strataRoute = () => routes.get('/ollama-console/strata')

await test('strata 路由拒绝未知 action', async () => {
  const r = await call(strataRoute(), { action: 'nope' }, 'POST')
  assert.equal(r.status, 400)
  assert.match(r.json.error, /未知 action/)
})

await test('strata 路由拒绝 PUT', async () => {
  const r = await call(strataRoute(), undefined, 'PUT')
  assert.equal(r.status, 405)
})

await test('strata GET 返回 profile 与端口', async () => {
  const r = await call(strataRoute())
  assert.equal(r.status, 200)
  assert.equal(typeof r.json.profile, 'string')
  assert.ok(r.json.profile.length > 0)
  assert.equal(typeof r.json.port, 'number')
  // `state` always resolves to a word, even when the CLI cannot answer, so the
  // panel never has to guard against undefined.
  assert.equal(typeof r.json.state, 'string')
  assert.equal(typeof r.json.up, 'boolean')
})

await test('strata open-ui 在未运行时返回 409', async () => {
  const r = await call(strataRoute(), { action: 'open-ui' }, 'POST')
  // 测试环境不会启动 38 GB 的 Strata，所以应当明确拒绝而不是打开浏览器。
  assert.equal(r.status, 409)
  assert.match(r.json.error, /未运行/)
})

fs.rmSync(tmp, { recursive: true, force: true })

console.log(`\n  ${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
