// 真正执行 client.js 的工厂函数，验证模块可求值、组件可渲染。
// 用一个极简的 React 桩（createElement 直接产出树）。
// 运行: node test-client.mjs
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'

const source = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'client.js'), 'utf8')

// ─── React 桩 ──────────────────────────────────────────────────────────────

let hookIndex = 0
let hookStore = []
let effects = []

const React = {
  createElement(type, props, ...children) {
    return { type, props: props || {}, children: children.flat().filter(c => c != null && c !== false) }
  },
  useState(initial) {
    const i = hookIndex++
    if (!(i in hookStore)) hookStore[i] = typeof initial === 'function' ? initial() : initial
    const set = v => {
      hookStore[i] = typeof v === 'function' ? v(hookStore[i]) : v
    }
    return [hookStore[i], set]
  },
  useEffect(fn) { effects.push(fn) },
  useCallback(fn) { hookIndex++; return fn },
  useRef(v) { hookIndex++; return { current: v } },
}

// ─── 加载模块 ──────────────────────────────────────────────────────────────

let captured = null
const fakeWindow = {
  __ModuleLoader__: {
    load(def) { captured = def },
  },
}

const factory = new Function('window', 'require', source + '\nreturn window.__captured')
fakeWindow.__captured = null

// 直接执行文件体，它会调用 window.__ModuleLoader__.load
new Function('window', 'require', source)(fakeWindow, name => {
  if (name === 'react') return React
  throw new Error(`unexpected require: ${name}`)
})

assert.ok(captured, '模块应当注册自己')
assert.equal(captured.id, '@local/dsh-localmodel-manager')

const mod = captured.factory(new Function('name', `if (name === 'react') return arguments[0]`) && (() => React))
assert.ok(mod, 'factory 应返回模块对象')
assert.ok(Array.isArray(mod.inject), 'inject 应是数组')
assert.ok(typeof mod.apply === 'function', 'apply 应是函数')

let pass = 0, fail = 0
function test(name, fn) {
  try { fn(); pass++; console.log(`  ✓ ${name}`) }
  catch (e) { fail++; console.log(`  ✗ ${name}`); console.log(`      ${e.message}`) }
}

// ─── apply 注册槽位 ────────────────────────────────────────────────────────

const registered = []
const ctx = {
  slots: {
    inject(name, fn) { fn() },
    register(meta, Component) { registered.push({ meta, Component }) },
  },
}

test('apply 不抛异常', () => {
  mod.apply(ctx)
})

test('注册了两个槽位', () => {
  assert.equal(registered.length, 2, registered.map(r => r.meta.name).join(', '))
})

test('注册了 footer 按钮和 overlay 面板', () => {
  const names = registered.map(r => r.meta.name)
  assert.ok(names.includes('sidebar.footer.action'))
  assert.ok(names.includes('shell.overlay'))
})

test('两个槽位都提供了组件', () => {
  for (const r of registered) {
    assert.equal(typeof r.Component, 'function', `${r.meta.name} 缺少组件`)
  }
})

// ─── 渲染 FooterButton ─────────────────────────────────────────────────────

test('FooterButton 能渲染', () => {
  hookIndex = 0; hookStore = []; effects = []
  const Footer = registered.find(r => r.meta.name === 'sidebar.footer.action').Component
  const tree = Footer({ wide: true })
  assert.ok(tree, '应返回树')
  assert.equal(tree.type, 'button')
  // 跑一遍 effect（会发 fetch），不做断言，只要不抛
  for (const fn of effects) {
    try { const out = fn(); if (out && typeof out.then === 'function') out.catch(() => {}) } catch { /* 网络无关 */ }
  }
})

// ─── 渲染 Panel ────────────────────────────────────────────────────────────

// ─── 页脚状态点：Strata 也要点亮 ────────────────────────────────────────────
//
// 这台机器上 Strata 与 Ollama 共用一块显卡、不同时运行，而平时跑的是 Strata。
// 状态点只看 Ollama 的话，Strata 明明在答请求却一直显示红的。

const GREEN = '#3ecf8e'
const RED = '#e5534b'

/** 深度遍历 h() 产出的树。 */
function walk(node, out = []) {
  if (!node || typeof node !== 'object') return out
  out.push(node)
  for (const child of node.children || []) walk(child, out)
  return out
}

/** 找到按钮文本等于 label 的所有按钮。 */
function buttons(tree, label) {
  return walk(tree).filter(n => n.type === 'button' &&
    (n.children || []).some(c => c === label))
}

const Footer = registered.find(r => r.meta.name === 'sidebar.footer.action').Component
const Panel = registered.find(r => r.meta.name === 'shell.overlay').Component

/**
 * 打开面板并塞入一份 /status 结果。
 *
 * Panel 的 hook 顺序是 open(0) / tab(1) / status(2)，所以前三个必须按序铺好，
 * 否则 status 会落进 tab 里，面板静静地渲染成默认页。
 */
function openPanel(status) {
  hookIndex = 0
  hookStore = [true, 'status', status]
  effects = []
  return Panel({})
}

/** 用给定的 runtimeSummary 结果渲染页脚，返回状态点的颜色。 */
function footerDot(summary) {
  hookIndex = 0; hookStore = [summary]; effects = []
  const tree = Footer({ wide: true })
  return tree.children[0].props.style.background
}

test('页脚点：只有 Strata 在跑时是绿的', () => {
  assert.equal(footerDot({ ollama: false, strata: true, any: true }), GREEN)
})

test('页脚点：只有 Ollama 在跑时是绿的', () => {
  assert.equal(footerDot({ ollama: true, strata: false, any: true }), GREEN)
})

test('页脚点：都停了是红的', () => {
  assert.equal(footerDot({ ollama: false, strata: false, any: false }), RED)
})

test('页脚 title 点名是哪个运行时在跑', () => {
  hookIndex = 0; hookStore = [{ ollama: false, strata: true, any: true }]; effects = []
  const tree = Footer({})
  assert.match(tree.props.title, /Strata/)
  assert.doesNotMatch(tree.props.title, /全部已停止/)
})

test('Ollama 停止键不因 Strata 在跑而可用', () => {
  // The stop button kills ollama.exe and the adapter. Strata has its own tab and
  // its own stop button, so a green dot must not hand this one a live target.
  const tree = openPanel({
    ollama: { up: false }, adapter: { up: false },
    strata: { up: true, state: 'ready', port: 8080 },
    models: [], installed: [],
  })
  const stop = buttons(tree, '停止')
  assert.equal(stop.length, 1, '默认标签页只应有 Ollama 的停止键')
  assert.equal(stop[0].props.disabled, true, 'Ollama 没跑时停止键必须禁用')
})

test('Ollama 标签页也显示 Strata 状态行', () => {
  // Otherwise a green footer dot sits above a panel that says nothing is running.
  const tree = openPanel({
    ollama: { up: false }, adapter: { up: false },
    strata: { up: true, state: 'ready', port: 8080 },
    models: [], installed: [],
  })
  const json = JSON.stringify(tree, (k, v) => (typeof v === 'function' ? '[fn]' : v))
  assert.match(json, /Strata 服务/)
  assert.match(json, /运行中/)
})

test('页脚状态点读 strata（回归保护）', () => {
  assert.match(source, /function runtimeSummary/)
  assert.match(source, /function strataRunning/)
})

test('Panel 关闭时返回 null', () => {
  hookIndex = 0; hookStore = []; effects = []
  const Panel = registered.find(r => r.meta.name === 'shell.overlay').Component
  const tree = Panel({})
  assert.equal(tree, null, '未打开时应返回 null')
})

test('Panel 打开后渲染出标题与三个标签', () => {
  hookIndex = 0
  // hook 0 is `open` — seed it true so the early `if (!open) return null` passes.
  hookStore = [true]
  effects = []
  const Panel = registered.find(r => r.meta.name === 'shell.overlay').Component
  const tree = Panel({})
  assert.ok(tree, '打开后应有树')
  const json = JSON.stringify(tree, (k, v) => (typeof v === 'function' ? '[fn]' : v))
  assert.match(json, /本地模型控制台/)
  assert.match(json, /Ollama/)
  assert.match(json, /Strata/)
  assert.match(json, /默认提示词/)
})

test('Ollama 页有「模型备注」输入框', () => {
  const tree = openPanel({
    ollama: { up: false }, adapter: { up: false },
    strata: { up: false, state: 'unknown', port: 8080 },
    models: [], installed: [], activeModel: null, modelNotes: {},
  })
  const json = JSON.stringify(tree, (k, v) => (typeof v === 'function' ? '[fn]' : v))
  assert.match(json, /模型备注/)
  assert.match(json, /保存备注/)
})

test('Ollama 页显示 DSH 的 Ollama-model 路由目标', () => {
  const tree = openPanel({
    ollama: { up: false }, adapter: { up: false },
    strata: { up: false, state: 'unknown', port: 8080 },
    models: [], installed: [], activeModel: 'qwen3.5:4b-q4_K_M_96k', modelNotes: {},
  })
  const json = JSON.stringify(tree, (k, v) => (typeof v === 'function' ? '[fn]' : v))
  assert.match(json, /Ollama-model 当前路由到：qwen3\.5:4b-q4_K_M_96k/)
})

test('未启动时也能渲染模型下拉（离线清单）', () => {
  const tree = openPanel({
    ollama: { up: false }, adapter: { up: false },
    strata: { up: false, state: 'unknown', port: 8080 },
    models: [],
    installed: [{ name: 'qwen3.5:4b-q4_K_M_96k', offline: true }],
    activeModel: null, modelNotes: {},
  })
  const json = JSON.stringify(tree, (k, v) => (typeof v === 'function' ? '[fn]' : v))
  assert.match(json, /离线清单/)
  assert.match(json, /需先启动/)
})

// ─── 验证源码里的关键契约 ──────────────────────────────────────────────────

test('只读预览：textarea 带 readOnly', () => {
  assert.match(source, /readOnly:\s*true/)
})

test('有「编辑」按钮调用 openFile（带文件名）', () => {
  assert.match(source, /openFile\(r\.model, r\.file\)/)
})

test('有「打开目录」入口', () => {
  assert.match(source, /openFile\(null\)/)
})



test('切回窗口时自动刷新', () => {
  assert.match(source, /addEventListener\('focus'/)
})

test('版本号包含 BUILD 常量', () => {
  // Any build stamp is fine; pinning the exact string made this fail on every
  // release bump without catching anything.
  assert.match(source, /const BUILD = 'v\d+-[^']+'/)
  // And it must actually be rendered, or a stale bundle stays invisible.
  assert.ok(source.includes('}, BUILD)'), '状态页应渲染 BUILD')
})

test('预览有长度上限，不会渲染 33KB', () => {
  assert.match(source, /PREVIEW_CHARS/)
})

test('备注输入不被轮询覆盖（noteLoadedFor 守卫）', () => {
  // 每 5 秒的 /status 会换一个新的 modelNotes 对象；没有守卫时 effect 会
  // 把输入框重置成已保存的值，用户打字打到一半就没了。
  assert.match(source, /noteLoadedFor\.current === picked/)
  assert.match(source, /setNoteDraft\(/)
})

test('有「模型数据」标签与 ModelDataTab', () => {
  assert.match(source, /function ModelDataTab/)
  assert.match(source, /'模型数据'/)
  assert.match(source, /tab === 'modeldata'/)
})

test('模型数据页调用原生 model-info / model-edit 路由', () => {
  assert.match(source, /\/model-info/)
  assert.match(source, /\/model-edit/)
  assert.match(source, /读取 \/api\/show/)
})

test('Strata 页有「打开原生网页」按钮与 webUrl 行', () => {
  assert.match(source, /openWebUi/)
  assert.match(source, /postStrata\('open-ui'/)
  assert.match(source, /打开原生网页/)
  assert.match(source, /strata\.webUrl/)
})

test('提示词页有孤儿警告、归档按钮与字节数', () => {
  assert.match(source, /无对应模型/)
  assert.match(source, /archiveRule/)
  assert.match(source, /prompts-archive/)
  assert.match(source, /字节/)
})

console.log(`\n  ${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
