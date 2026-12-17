/**
 * 一次性探针：把「思考开关到底有没有生效」的所有组合一次跑完。
 *
 * 上一版探针打的是 /api/chat（Ollama 原生），而适配器只改写
 * /v1/chat/completions（OpenAI 兼容），所以测了个寂寞。这里改成
 * 全部打 OpenAI 兼容口，和 DSH 实际走的路径一致。
 *
 * 三个问题一次回答：
 *   A. 直连 11434，哪种参数才能真正关掉思考？（reasoning_effort / think / 都没有）
 *   B. 经适配器 11435，auto/on/off 三档是否分别对应预期？
 *   C. auto 档下文本族（qwen35-4b-64k）是否关思考？
 */
import fs from 'node:fs/promises'

const MODEL = 'qwen35-4b-64k'
const MODE_FILE = 'D:/Ollama/prompts/thinking.mode'
const PROMPT = '用一句话解释什么是显存，不要展开。'

async function call(base, extra) {
  const started = Date.now()
  let json
  try {
    const response = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        stream: false,
        messages: [{ role: 'user', content: PROMPT }],
        ...extra,
      }),
    })
    json = await response.json()
    if (!response.ok) {
      return { ms: Date.now() - started, error: `HTTP ${response.status} ${JSON.stringify(json).slice(0, 160)}` }
    }
  } catch (error) {
    return { ms: Date.now() - started, error: error.message }
  }
  const ms = Date.now() - started
  const choice = (json.choices ?? [])[0] ?? {}
  const msg = choice.message ?? {}
  return {
    ms,
    content: msg.content ?? '',
    reasoning: msg.reasoning ?? msg.reasoning_content ?? msg.thinking ?? '',
    finish: choice.finish_reason ?? '',
  }
}

function show(label, r) {
  if (r.error) {
    console.log(`${label.padEnd(34)} ${String(r.ms).padStart(6)}ms  ✗ ${r.error}`)
    return
  }
  const flat = r.content.replace(/\s+/g, ' ').slice(0, 48)
  const verdict = r.reasoning.length > 0 ? '有思考' : '无思考'
  console.log(
    `${label.padEnd(34)} ${String(r.ms).padStart(6)}ms  content=${String(r.content.length).padStart(4)}` +
    `  reasoning=${String(r.reasoning.length).padStart(4)}  ${verdict}  finish=${r.finish}`,
  )
  console.log(`${' '.repeat(34)} → ${flat || '(空)'}`)
}

console.log('═══ A. 直连 11434 /v1/chat/completions：哪种参数能关思考 ═══')
show('无任何参数（默认）', await call('http://127.0.0.1:11434', {}))
show('reasoning_effort:"none"', await call('http://127.0.0.1:11434', { reasoning_effort: 'none' }))
show('think:false', await call('http://127.0.0.1:11434', { think: false }))
show('reasoning_effort:"low"', await call('http://127.0.0.1:11434', { reasoning_effort: 'low' }))

console.log('\n═══ B. 经适配器 11435：三档模式 ═══')
for (const mode of ['off', 'on', 'auto']) {
  await fs.writeFile(MODE_FILE, `${mode}\n`, 'utf8')
  await new Promise(r => setTimeout(r, 120)) // 让文件系统时间戳落盘
  show(`adapter mode=${mode}`, await call('http://127.0.0.1:11435', {}))
}

await fs.writeFile(MODE_FILE, 'auto\n', 'utf8')
console.log('\n已复位 thinking.mode = auto')
