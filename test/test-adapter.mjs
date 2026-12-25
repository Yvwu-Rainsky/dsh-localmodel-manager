// 代理注入逻辑的离线测试：不启动服务，直接验证纯函数行为。
// 运行: node test-adapter.mjs
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const adapterDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adapter-'))
process.env.OLLAMA_PROMPTS_DIR = adapterDir
const adapter = require('../ollama-adapter.v3.cjs')

// 从 v2 里复制出的纯逻辑（保持同步；改动两边必须一起改）
function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function matchRule(rules, model) {
  if (!model) return null
  const exact = rules.find(r => r.model === model)
  if (exact) return exact
  for (const r of rules) {
    if (!r.model.includes('*')) continue
    const pattern = '^' + r.model.split('*').map(escapeRegex).join('.*') + '$'
    if (new RegExp(pattern).test(model)) return r
  }
  return null
}

function injectPrompt(messages, prompt, mode) {
  if (!Array.isArray(messages) || !messages.length) return messages
  const sysIndex = messages.findIndex(m => m && m.role === 'system')
  const effectiveMode = mode || 'prepend'
  if (sysIndex === -1) {
    return [{ role: 'system', content: prompt }, ...messages]
  }
  const original = messages[sysIndex]
  const originalText = typeof original.content === 'string' ? original.content : ''
  let merged
  if (effectiveMode === 'replace') merged = prompt
  else if (effectiveMode === 'append') merged = originalText ? `${originalText}\n\n${prompt}` : prompt
  else merged = originalText ? `${prompt}\n\n${originalText}` : prompt
  const out = messages.slice()
  out[sysIndex] = { ...original, content: merged }
  return out
}

let pass = 0
let fail = 0

function test(name, fn) {
  try {
    fn()
    pass++
    console.log(`  ✓ ${name}`)
  } catch (e) {
    fail++
    console.log(`  ✗ ${name}`)
    console.log(`      ${e.message}`)
  }
}

// ─── matchRule ──────────────────────────────────────────────────────────────

const rules = [
  { model: 'qwen2.5-7b', prompt: 'A' },
  { model: 'qwen2.5-3b-*', prompt: 'B' },
  { model: '*', prompt: 'C' },
]

test('精确匹配优先于通配', () => {
  assert.equal(matchRule(rules, 'qwen2.5-7b').prompt, 'A')
})

test('通配 qwen2.5-3b-* 命中', () => {
  assert.equal(matchRule(rules, 'qwen2.5-3b-16k').prompt, 'B')
  assert.equal(matchRule(rules, 'qwen2.5-3b-24k').prompt, 'B')
})

test('通配不跨模型误伤', () => {
  // qwen2.5-3b-* 不应命中 qwen2.5-7b
  assert.equal(matchRule(rules, 'qwen2.5-7b').prompt, 'A')
})

test('兜底 * 命中未知模型', () => {
  assert.equal(matchRule(rules, 'llama3:8b').prompt, 'C')
})

test('模型为空返回 null', () => {
  assert.equal(matchRule(rules, ''), null)
  assert.equal(matchRule(rules, undefined), null)
})

test('无规则返回 null', () => {
  assert.equal(matchRule([], 'anything'), null)
})

// ─── injectPrompt ───────────────────────────────────────────────────────────

test('无 system 时在最前插入', () => {
  const out = injectPrompt([{ role: 'user', content: 'hi' }], 'SYS', 'prepend')
  assert.equal(out.length, 2)
  assert.equal(out[0].role, 'system')
  assert.equal(out[0].content, 'SYS')
  assert.equal(out[1].role, 'user')
})

test('prepend 把提示词放在原 system 之前', () => {
  const msgs = [{ role: 'system', content: 'ORIG' }, { role: 'user', content: 'hi' }]
  const out = injectPrompt(msgs, 'MINE', 'prepend')
  assert.equal(out[0].content, 'MINE\n\nORIG')
  assert.equal(out.length, 2)
})

test('append 把提示词放在原 system 之后', () => {
  const msgs = [{ role: 'system', content: 'ORIG' }, { role: 'user', content: 'hi' }]
  const out = injectPrompt(msgs, 'MINE', 'append')
  assert.equal(out[0].content, 'ORIG\n\nMINE')
})

test('replace 完全替换原 system', () => {
  const msgs = [{ role: 'system', content: 'ORIG' }, { role: 'user', content: 'hi' }]
  const out = injectPrompt(msgs, 'MINE', 'replace')
  assert.equal(out[0].content, 'MINE')
  assert.ok(!out[0].content.includes('ORIG'))
})

test('原 system 为空串时不产生多余分隔', () => {
  const msgs = [{ role: 'system', content: '' }, { role: 'user', content: 'hi' }]
  const out = injectPrompt(msgs, 'MINE', 'prepend')
  assert.equal(out[0].content, 'MINE')
})

test('不修改传入的原数组（无副作用）', () => {
  const msgs = [{ role: 'system', content: 'ORIG' }]
  const snapshot = JSON.stringify(msgs)
  injectPrompt(msgs, 'MINE', 'replace')
  assert.equal(JSON.stringify(msgs), snapshot)
})

test('保留 system 消息的其他字段', () => {
  const msgs = [{ role: 'system', content: 'ORIG', name: 'kept' }]
  const out = injectPrompt(msgs, 'MINE', 'replace')
  assert.equal(out[0].name, 'kept')
})

test('空 messages 原样返回', () => {
  assert.deepEqual(injectPrompt([], 'SYS', 'prepend'), [])
  assert.deepEqual(injectPrompt(null, 'SYS', 'prepend'), null)
})

test('多条 system 只改第一条', () => {
  const msgs = [
    { role: 'system', content: 'FIRST' },
    { role: 'system', content: 'SECOND' },
    { role: 'user', content: 'hi' },
  ]
  const out = injectPrompt(msgs, 'MINE', 'replace')
  assert.equal(out[0].content, 'MINE')
  assert.equal(out[1].content, 'SECOND')
})

// ─── 固定别名与 active-model ────────────────────────────────────────────────

test('matchRule 把 x 和 x:latest 视为同一个模型', () => {
  const r = [{ model: 'qwen3.5:4b', prompt: 'A' }]
  assert.equal(adapter.matchRule(r, 'qwen3.5:4b:latest').prompt, 'A')
  assert.equal(adapter.matchRule(r, 'qwen3.5:4b').prompt, 'A')
})

test('Ollama-model 被识别为固定别名', () => {
  assert.equal(adapter.isModelAlias('Ollama-model'), true)
  assert.equal(adapter.isModelAlias('ollama-model:latest'), true)
  assert.equal(adapter.isModelAlias('ollama:model'), true)
  assert.equal(adapter.isModelAlias('qwen3.5:4b'), false)
})

test('active-model 文件决定真实模型', () => {
  fs.writeFileSync(path.join(adapterDir, 'active-model'), 'qwen3.5:4b-q4_K_M_96k\n', 'utf8')
  assert.equal(adapter.readActiveModel(), 'qwen3.5:4b-q4_K_M_96k')
  fs.rmSync(path.join(adapterDir, 'active-model'))
  assert.equal(adapter.readActiveModel(), '')
})

test('readRuleHeader 不再解析 #mode 行（它现在是正文）', () => {
  const { model, mode, body } = adapter.readRuleHeader('m.txt', '#model: m\n#mode: append\n正文')
  assert.equal(model, 'm')
  assert.equal(mode, 'prepend')
  assert.match(body, /#mode: append/)
})

console.log(`\n  ${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
