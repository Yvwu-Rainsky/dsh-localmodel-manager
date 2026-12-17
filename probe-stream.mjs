/**
 * 适配器流式体检 —— DSH 真正走的是 stream:true，前面只测了非流式。
 * 同时验证 thinking 改写分支（mode=on 时会走 rewriteReasoningLine）。
 */
const base = 'http://127.0.0.1:11435/v1/chat/completions'

async function stream(label, extra) {
  const started = Date.now()
  try {
    const response = await fetch(base, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ollama-local-no-key-required' },
      body: JSON.stringify({
        model: 'qwen35-4b-64k',
        stream: true,
        max_tokens: 24,
        messages: [{ role: 'user', content: '说"好"' }],
        ...extra,
      }),
      signal: AbortSignal.timeout(90000),
    })
    if (!response.ok) {
      const text = await response.text()
      console.log(`✗ ${label}  HTTP ${response.status}  ${text.slice(0, 300)}`)
      return
    }
    let chunks = 0
    let content = ''
    let reasoning = ''
    let bad = 0
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop()
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue
        const payload = line.slice(6).trim()
        if (payload === '[DONE]') continue
        chunks++
        try {
          const obj = JSON.parse(payload)
          const d = obj.choices?.[0]?.delta ?? {}
          if (d.content) content += d.content
          if (d.reasoning) reasoning += d.reasoning
        } catch {
          bad++
        }
      }
    }
    console.log(
      `✓ ${label.padEnd(18)} ${Date.now() - started}ms  chunks=${chunks}  content=${content.length}` +
      `  reasoning=${reasoning.length}  坏行=${bad}`,
    )
    console.log(`${' '.repeat(20)}content: ${content.replace(/\s+/g, ' ').slice(0, 60) || '(空)'}`)
  } catch (error) {
    console.log(`✗ ${label}  ${Date.now() - started}ms  ${error.name}: ${error.message}`)
  }
}

console.log('=== 流式（DSH 实际路径）===')
await stream('stream 默认', {})
await stream('stream reasoning none', { reasoning_effort: 'none' })

const fs = await import('node:fs/promises')
console.log('\n=== 三档模式下的流式 ===')
for (const mode of ['off', 'on', 'auto']) {
  await fs.writeFile('D:/Ollama/prompts/thinking.mode', `${mode}\n`, 'utf8')
  await new Promise(r => setTimeout(r, 150))
  await stream(`mode=${mode}`, {})
}
await fs.writeFile('D:/Ollama/prompts/thinking.mode', 'auto\n', 'utf8')
console.log('\n已复位 thinking.mode = auto')
