/**
 * 适配器体检：只看通不通，不跑模型生成。
 * 每个检查独立 try，一个挂不影响后面的。
 */
const targets = [
  ['ollama 直连 /api/version', 'http://127.0.0.1:11434/api/version'],
  ['ollama 直连 /v1/models', 'http://127.0.0.1:11434/v1/models'],
  ['适配器 /v1/models', 'http://127.0.0.1:11435/v1/models'],
  ['适配器 /api/version', 'http://127.0.0.1:11435/api/version'],
  ['适配器 /api/tags', 'http://127.0.0.1:11435/api/tags'],
]

for (const [label, url] of targets) {
  const started = Date.now()
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) })
    const text = await response.text()
    const ms = Date.now() - started
    let brief = text.replace(/\s+/g, ' ').slice(0, 220)
    try {
      const json = JSON.parse(text)
      if (Array.isArray(json.data)) brief = `data: ${json.data.map(m => m.id).join(', ')}`
      else if (Array.isArray(json.models)) brief = `models: ${json.models.map(m => m.name).join(', ')}`
    } catch { /* 原样 */ }
    console.log(`✓ ${label.padEnd(24)} ${response.status}  ${ms}ms  ${brief}`)
  } catch (error) {
    console.log(`✗ ${label.padEnd(24)} ${Date.now() - started}ms  ${error.message}`)
  }
}
