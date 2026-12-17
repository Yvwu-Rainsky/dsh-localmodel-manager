/**
 * 适配代理体检：发一个真实的最小请求，看它到底怎么死的。
 * 只发 1 次，max_tokens 很小，不跑思考测试。
 */
const base = 'http://127.0.0.1:11435/v1/chat/completions'
const body = {
  model: 'qwen35-4b-64k',
  stream: false,
  max_tokens: 16,
  messages: [{ role: 'user', content: '说"好"' }],
}

const started = Date.now()
try {
  const response = await fetch(base, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ollama-local-no-key-required' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  })
  const text = await response.text()
  console.log(`HTTP ${response.status}  ${Date.now() - started}ms`)
  console.log('响应头 x-prompt-injected:', response.headers.get('x-prompt-injected'))
  console.log('响应体:', text.replace(/\s+/g, ' ').slice(0, 600))
} catch (error) {
  console.log(`✗ 请求失败 ${Date.now() - started}ms: ${error.name} ${error.message}`)
}

// 对照：直连 11434 同样请求
const started2 = Date.now()
try {
  const response = await fetch('http://127.0.0.1:11434/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  })
  const text = await response.text()
  console.log(`\n[直连 11434] HTTP ${response.status}  ${Date.now() - started2}ms`)
  console.log('响应体:', text.replace(/\s+/g, ' ').slice(0, 400))
} catch (error) {
  console.log(`\n[直连 11434] ✗ ${Date.now() - started2}ms: ${error.message}`)
}
