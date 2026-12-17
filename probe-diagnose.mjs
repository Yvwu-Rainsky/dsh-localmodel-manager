/**
 * 一次性诊断：新下载的两个模型 + 适配代理，到底哪儿不对。
 * 只读不写，不改任何配置。
 *
 * 要回答四个问题：
 *   1. qwen35-4b-unc-q4 / qwen35-4b-unc-vision 直连能不能出字？
 *   2. 经适配器能不能出字？（适配器按模型名决定思考开关）
 *   3. 适配器对这两个模型注入了人格没有？（prompts 里只有 qwen35-4b-64k.txt）
 *   4. DSH 配置里注册了哪几个模型？
 */
const ADAPTER = 'http://127.0.0.1:11435/v1/chat/completions'
const NATIVE = 'http://127.0.0.1:11434/v1/chat/completions'

const MODELS = ['qwen35-4b-64k', 'qwen35-4b-unc-q4:latest', 'qwen35-4b-unc-vision:latest']

async function call(base, model) {
  const started = Date.now()
  try {
    const response = await fetch(base, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        max_tokens: 32,
        messages: [{ role: 'user', content: '说“好”' }],
      }),
      signal: AbortSignal.timeout(90000),
    })
    const text = await response.text()
    if (!response.ok) {
      return { ms: Date.now() - started, error: `HTTP ${response.status} ${text.replace(/\s+/g, ' ').slice(0, 200)}` }
    }
    const json = JSON.parse(text)
    const m = json.choices?.[0]?.message ?? {}
    return {
      ms: Date.now() - started,
      content: m.content ?? '',
      reasoning: m.reasoning ?? m.reasoning_content ?? '',
      finish: json.choices?.[0]?.finish_reason ?? '',
      injected: response.headers.get('x-prompt-injected') ?? '(无)',
      promptTokens: json.usage?.prompt_tokens ?? 0,
    }
  } catch (error) {
    return { ms: Date.now() - started, error: `${error.name}: ${error.message}` }
  }
}

function show(tag, r) {
  if (r.error) {
    console.log(`  ✗ ${tag.padEnd(26)} ${String(r.ms).padStart(6)}ms  ${r.error}`)
    return
  }
  const flat = r.content.replace(/\s+/g, ' ').slice(0, 40)
  console.log(
    `  ✓ ${tag.padEnd(26)} ${String(r.ms).padStart(6)}ms  content=${String(r.content.length).padStart(4)}` +
    `  reasoning=${String(r.reasoning.length).padStart(4)}  prompt_tok=${String(r.promptTokens).padStart(5)}` +
    `  注入=${r.injected}  finish=${r.finish}`,
  )
  console.log(`${' '.repeat(31)}→ ${flat || '(空)'}`)
}

for (const model of MODELS) {
  console.log(`\n【${model}】`)
  show('直连 11434', await call(NATIVE, model))
  show('经适配器 11435', await call(ADAPTER, model))
}
