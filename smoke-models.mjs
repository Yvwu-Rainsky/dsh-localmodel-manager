// 一次性冒烟：用假 ctx 跑真实 index.js，验证 /ollama-console/models 的换模型闭环。
// 需要本机 Ollama 在 11434 上运行。跑完可删。
import { pathToFileURL } from 'node:url'
import path from 'node:path'

const PLUGIN = path.resolve(import.meta.dirname, 'index.js')

const routes = new Map()
const ctx = {
  effect(fn) { return fn() },
  webServer: {
    register(def) { routes.set(def.path, def.handler); return () => routes.delete(def.path) },
  },
}

function makeReqRes(payload, method) {
  const chunks = payload === undefined ? [] : [Buffer.from(JSON.stringify(payload), 'utf8')]
  return {
    req: { method, async *[Symbol.asyncIterator]() { for (const c of chunks) yield c } },
    captured: { status: 0, body: '' },
    res: {
      writeHead(s) { this._s = s },
      end(b) { this._b = b ?? '' },
      setHeader() {},
    },
  }
}

async function call(pathname, payload, method = 'GET') {
  const { req, res, captured } = makeReqRes(payload, method)
  res.writeHead = s => { captured.status = s }
  res.end = b => { captured.body = b ?? '' }
  await routes.get(pathname)(req, res)
  let json = null
  try { json = JSON.parse(captured.body) } catch { /* 非 JSON */ }
  return { status: captured.status, json }
}

const mod = await import(pathToFileURL(PLUGIN).href)
mod.apply(ctx)

console.log('routes:', [...routes.keys()].join(', '))

const before = await call('/ollama-console/status')
console.log('status 常驻:', (before.json.models || []).map(m => m.name).join(', ') || '无')
console.log('status 已装:', (before.json.installed || []).map(m => m.name).join(', '))
console.log('keepAlive:', before.json.keepAlive)

const target = 'qwen35-4b-64k'
console.log(`\n--- 切换到 ${target} ---`)
const t0 = Date.now()
const swap = await call('/ollama-console/models', { name: target }, 'POST')
console.log(`HTTP ${swap.status} · ${Date.now() - t0} ms`)
console.log(JSON.stringify(swap.json, null, 2))

console.log('\n--- 不存在的模型 ---')
const bad = await call('/ollama-console/models', { name: 'no-such-model:1b' }, 'POST')
console.log(`HTTP ${bad.status}`, bad.json && bad.json.error)

console.log('\n--- 空 name ---')
const empty = await call('/ollama-console/models', {}, 'POST')
console.log(`HTTP ${empty.status}`, empty.json && empty.json.error)

console.log('\n--- GET 应 405 ---')
const wrong = await call('/ollama-console/models', undefined, 'GET')
console.log(`HTTP ${wrong.status}`, wrong.json && wrong.json.error)
