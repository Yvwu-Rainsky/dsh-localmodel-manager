/**
 * Host half of the Ollama console bundle.
 *
 * Serves these routes for the Client half:
 *   GET  /ollama-console/status  -> health of both ports, installed + resident models
 *   POST /ollama-console/start   -> runs the keep-alive script in OLLAMA_HOME (idempotent)
 *   POST /ollama-console/stop    -> kills ollama.exe and the adapter node process
 *   POST /ollama-console/models  -> load one model into VRAM, evicting the others first
 *   GET/POST /ollama-console/prompts -> per-model system prompt store (plain .txt files)
 *   POST /ollama-console/open    -> open a prompt file or its folder in the OS
 *
 * Every route answers JSON. Ports are probed with node:net so status never
 * depends on the Ollama API being healthy.
 */
import net from 'node:net'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** The bundle needs the HTTP carrier to publish its routes. */
export const inject = ['webServer']

const OLLAMA_PORT = Number(process.env.OLLAMA_PORT) || 11434
const ADAPTER_PORT = Number(process.env.OLLAMA_ADAPTER_PORT) || 11435

/**
 * Strata, the second local runtime this console drives.
 *
 * `strata runtime` is the managed form: it starts a background service under a
 * local owner host, keeps serving after the caller exits, and is stopped by
 * `strata runtime stop`. That is what makes it safe to drive from a button here
 * — a plain `strata serve` would die with the console's own terminal.
 *
 * It addresses a *saved profile name*, not a config path, so a profile has to
 * exist (`strata profile create <name> --from-config <run config>`).
 */
const STRATA_HOME = process.env.STRATA_HOME || 'D:\\strata'
const STRATA_CMD = path.join(STRATA_HOME, 'bin', 'strata.cmd')
const STRATA_PROFILE = process.env.STRATA_PROFILE_NAME || 'qwen4-local'
const STRATA_SERVE_PORT = Number(process.env.STRATA_CONSOLE_PORT) || 8080

/**
 * `strata runtime start` loads the model before it answers, and a cold 38 GB
 * model on a spinning-up GPU takes tens of seconds. The host holds a deadline
 * well past the 180 s wait it asks Strata for.
 */
const STRATA_TIMEOUT_MS = 260_000

/**
 * Root directory of the local Ollama installation. Set OLLAMA_HOME to point
 * somewhere else; the default matches the portable-zip layout used here.
 */
const OLLAMA_HOME = process.env.OLLAMA_HOME || 'D:\\Ollama'
const OLLAMA_EXE = path.join(OLLAMA_HOME, 'ollama.exe')
const ENSURE_SCRIPT = path.join(OLLAMA_HOME, 'ensure-running.ps1')
const ADAPTER_SCRIPT = path.join(OLLAMA_HOME, 'ollama-adapter.js')

/**
 * The adapter reads a directory of plain .txt files, so the editor edits the SAME
 * files. Text is stored verbatim — no JSON escaping, which is what kept corrupting
 * the old prompts.json.
 */
const HERE = path.dirname(fileURLToPath(import.meta.url))
const ADAPTER_DIR = path.join(path.dirname(ADAPTER_SCRIPT), 'prompts')

function pickPromptsDir() {
  if (process.env.OLLAMA_PROMPTS_DIR) return process.env.OLLAMA_PROMPTS_DIR
  try {
    if (fs.existsSync(path.dirname(ADAPTER_SCRIPT))) return ADAPTER_DIR
  } catch {
    /* fall through to the packaged copy */
  }
  return path.join(HERE, 'prompts')
}

const PROMPTS_DIR = pickPromptsDir()

/**
 * DSH 只配一个固定模型条目 `Ollama-model`，真正跑哪个模型由控制台决定。
 * 这里把选中的模型名写进 prompts/active-model，适配代理每个请求读一次并改写
 * 请求里的 model 字段。文件放在 prompts 目录里是因为代理已经读这个目录。
 */
const ACTIVE_MODEL_FILE = path.join(PROMPTS_DIR, 'active-model')
const MODEL_NOTES_FILE = path.join(PROMPTS_DIR, 'model-notes.json')
const MODEL_NOTE_MAX = 200

function readActiveModel() {
  try {
    return fs.readFileSync(ACTIVE_MODEL_FILE, 'utf8').trim()
  } catch {
    return ''
  }
}

function writeActiveModel(name) {
  const target = String(name || '').trim()
  if (!target) throw new Error('模型名不能为空')
  fs.mkdirSync(PROMPTS_DIR, { recursive: true })
  fs.writeFileSync(ACTIVE_MODEL_FILE, `${target}\n`, 'utf8')
  return target
}

function clearActiveModel() {
  try { fs.unlinkSync(ACTIVE_MODEL_FILE) } catch { /* already gone */ }
}

/** 每个模型一行备注，存 JSON；空备注直接删掉，不保留空串。 */
function readModelNotes() {
  try {
    const parsed = JSON.parse(fs.readFileSync(MODEL_NOTES_FILE, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string' && value.trim()) out[key] = value.trim().slice(0, MODEL_NOTE_MAX)
    }
    return out
  } catch {
    return {}
  }
}

function writeModelNote(model, note) {
  const key = String(model || '').trim()
  if (!key) throw new Error('模型名不能为空')
  const notes = readModelNotes()
  const text = typeof note === 'string' ? note.trim().slice(0, MODEL_NOTE_MAX) : ''
  if (text) notes[key] = text
  else delete notes[key]
  fs.mkdirSync(PROMPTS_DIR, { recursive: true })
  const tmp = `${MODEL_NOTES_FILE}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(notes, null, 2), 'utf8')
  fs.renameSync(tmp, MODEL_NOTES_FILE)
  return notes
}

/** Upper bound so a runaway paste cannot wedge the UI. */
const PROMPTS_MAX_BYTES = 256 * 1024

/** Host-side tracing; the Web plugin's console shows these lines. */
function log(message) {
  const line = `[${new Date().toISOString()}] ${message}`
  console.log(`[ollama-console] ${message}`)
  // A file trail survives a closed terminal and proves whether a request arrived.
  try {
    fs.appendFileSync(path.join(path.dirname(PROMPTS_DIR), 'ollama-console.log'), line + '\n', 'utf8')
  } catch {
    /* logging must never break a request */
  }
}

const PORT_TIMEOUT_MS = 700
const HTTP_TIMEOUT_MS = 1500

/**
 * Loading a 3 GB model off a cold disk takes tens of seconds, so the load and
 * unload calls get a far larger deadline than a status read. The panel holds its
 * own 3-minute client timeout for the same reason.
 */
const MODEL_TIMEOUT_MS = 120_000

/** How long to wait for Ollama to actually drop a model out of /api/ps. */
const UNLOAD_WAIT_MS = 20_000

/** Matches OLLAMA_KEEP_ALIVE in ensure-running.ps1 so a load does not outlive it. */
const DEFAULT_KEEP_ALIVE = '30m'

/** Resolve true when something accepts TCP on the port. */
function probePort(port) {
  return new Promise(resolve => {
    const socket = new net.Socket()
    let settled = false
    const done = value => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(value)
    }
    socket.setTimeout(PORT_TIMEOUT_MS)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
    socket.connect(port, '127.0.0.1')
  })
}

/** Ask the Ollama API which models are resident and how much VRAM they hold. */
async function readPs() {
  try {
    const response = await fetch(`http://127.0.0.1:${OLLAMA_PORT}/api/ps`, {
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    })
    if (!response.ok) return { models: [], error: `HTTP ${response.status}` }
    const body = await response.json()
    const models = Array.isArray(body?.models) ? body.models : []
    return {
      models: models.map(model => ({
        name: model.name ?? model.model ?? 'unknown',
        size: model.size ?? 0,
        sizeVram: model.size_vram ?? 0,
        processor: typeof model.processor === 'string' ? model.processor : '',
        context: model.context_length ?? model.num_ctx ?? 0,
      })),
    }
  } catch (error) {
    return { models: [], error: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Ask Ollama which models are installed on disk, newest first.
 *
 * Separate from readPs(): that one reports what is resident in VRAM right now,
 * this one reports what could be loaded. The picker needs both.
 */
async function readTags() {
  // Offline fallback: with Ollama stopped /api/tags cannot answer, but the
  // manifests on disk still name every model. Scanning them lets the picker
  // work before the service is up — the whole point of choosing first.
  const disk = readDiskModels()
  try {
    const response = await fetch(`http://127.0.0.1:${OLLAMA_PORT}/api/tags`, {
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    })
    if (!response.ok) return { models: disk, source: 'disk', error: `HTTP ${response.status}` }
    const body = await response.json()
    const models = Array.isArray(body?.models) ? body.models : []
    const seen = new Set(models.map(model => normaliseTag(model.name ?? model.model)))
    for (const model of disk) {
      if (!seen.has(normaliseTag(model.name))) models.push(model)
    }
    return {
      source: 'api',
      models: models.map(model => ({
        name: model.name ?? model.model ?? 'unknown',
        size: model.size ?? 0,
        family: model.details?.family ?? '',
        parameterSize: model.details?.parameter_size ?? '',
        quantization: model.details?.quantization_level ?? '',
        modifiedAt: model.modified_at ?? '',
        offline: model.offline === true,
      })),
    }
  } catch (error) {
    return { models: disk, source: 'disk', error: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Read model names from the manifests on disk (both v1 and v2 layouts).
 *
 * A manifest path is `<registry>/<namespace>/<name>/<tag>`; `ollama.com/library`
 * is the implicit default, so only non-default registries keep a prefix.
 */
function readDiskModels() {
  const roots = [
    path.join(OLLAMA_HOME, 'models', 'manifests'),
    path.join(OLLAMA_HOME, 'models', 'manifests-v2'),
  ]
  const found = new Map()
  const walk = (dir, root) => {
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full, root)
        continue
      }
      const rel = path.relative(root, full).split(path.sep).filter(Boolean)
      if (rel.length < 3) continue
      const tag = rel[rel.length - 1]
      const name = rel[rel.length - 2]
      const prefix = rel.slice(0, -2).join('/')
      const label = prefix === 'ollama.com/library'
        ? `${name}:${tag}`
        : `${prefix}/${name}:${tag}`
      if (!found.has(label)) {
        found.set(label, { name: label, size: 0, family: '', parameterSize: '', quantization: '', modifiedAt: '', offline: true })
      }
    }
  }
  for (const root of roots) walk(root, root)
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** Parse Ollama's `parameters` text block (`temperature 0.7`) into an object. */
function parseParameters(text) {
  const out = {}
  for (const line of String(text || '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const match = /^(\S+)\s+(.+)$/.exec(trimmed)
    if (!match) continue
    const key = match[1]
    const valueText = match[2].trim()
    let value = valueText
    if (/^-?\d+(\.\d+)?$/.test(valueText)) value = Number(valueText)
    else if (/^(true|false)$/i.test(valueText)) value = /^true$/i.test(valueText)
    out[key] = value
  }
  return out
}

/**
 * Ask Ollama's native /api/show for one model's full record.
 *
 * This is the same data `ollama show` prints: the generated Modelfile, the
 * parameter table, template, system prompt and capabilities. Exposing it is the
 * "native debugging" surface — no invented metadata, just what Ollama reports.
 */
async function readShow(name) {
  const response = await fetch(`http://127.0.0.1:${OLLAMA_PORT}/api/show`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
    signal: AbortSignal.timeout(20_000),
  })
  const text = await response.text()
  if (!response.ok) {
    let detail = text.trim()
    try {
      const parsed = JSON.parse(text)
      if (parsed && typeof parsed.error === 'string') detail = parsed.error
    } catch {
      /* keep raw text */
    }
    throw new Error(`读取模型信息失败 (HTTP ${response.status}): ${detail.slice(0, 300)}`)
  }
  const body = JSON.parse(text)
  return {
    name,
    modelfile: typeof body.modelfile === 'string' ? body.modelfile : '',
    parameters: parseParameters(body.parameters),
    parametersRaw: typeof body.parameters === 'string' ? body.parameters : '',
    template: typeof body.template === 'string' ? body.template : '',
    system: typeof body.system === 'string' ? body.system : '',
    capabilities: Array.isArray(body.capabilities) ? body.capabilities : [],
    details: body.details && typeof body.details === 'object' ? body.details : {},
    thinking: body.thinking ?? null,
    modifiedAt: body.modified_at ?? '',
  }
}

/** Validate a model name before it is sent to a mutating Ollama endpoint. */
function requireModelName(name, label = '模型名') {
  const value = String(name || '').trim()
  if (!value) throw new Error(`${label}不能为空`)
  if (value.length > 200) throw new Error(`${label}过长`)
  if (/[\s\x00-\x1f"'`$\\]/.test(value)) {
    throw new Error(`${label}「${value}」含有不允许的字符`)
  }
  return value
}

/** Read the tail of the newest Ollama serve log, for the debug view. */
function readLatestServeLog(maxLines = 80) {
  const dir = path.join(OLLAMA_HOME, 'logs')
  let entries
  try {
    entries = fs.readdirSync(dir)
  } catch {
    return { dir, file: null, tail: '', error: '日志目录不存在' }
  }
  const candidates = entries
    .filter(name => /^serve-.*\.log$/i.test(name))
    .map(name => {
      const full = path.join(dir, name)
      let mtime = 0
      try { mtime = fs.statSync(full).mtimeMs } catch { /* skip */ }
      return { name, full, mtime }
    })
    .sort((a, b) => b.mtime - a.mtime)
  const newest = candidates[0]
  if (!newest) return { dir, file: null, tail: '' }
  try {
    const text = fs.readFileSync(newest.full, 'utf8')
    return {
      dir,
      file: newest.name,
      size: text.length,
      tail: text.split(/\r?\n/).slice(-maxLines).join('\n'),
    }
  } catch (error) {
    return { dir, file: newest.name, tail: '', error: error.message }
  }
}

/**
 * Forward one mutating request to Ollama. Errors are surfaced verbatim because
 * "model 'x' not found" is the most useful thing the user can read.
 */
async function postOllama(pathname, payload, timeoutMs = 120_000) {
  const response = await fetch(`http://127.0.0.1:${OLLAMA_PORT}${pathname}`, {
    method: pathname === '/api/delete' ? 'DELETE' : 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const text = await response.text()
  if (!response.ok) {
    let detail = text.trim()
    try {
      const parsed = JSON.parse(text)
      if (parsed && typeof parsed.error === 'string') detail = parsed.error
    } catch {
      /* keep raw text */
    }
    throw new Error(`Ollama ${pathname} 失败 (HTTP ${response.status}): ${detail.slice(0, 300)}`)
  }
  return text ? (() => { try { return JSON.parse(text) } catch { return {} } })() : {}
}

/**
 * Ask Ollama to load a model and hold it for `keepAlive`.
 *
 * An empty /api/generate with no prompt is the documented way to warm a model:
 * the response carries `done_reason: "load"` and no tokens are generated. Going
 * through /api/generate rather than /v1/chat/completions keeps this independent
 * of the adapter, which is what the panel is diagnosing.
 */
async function loadModel(name, keepAlive) {
  const response = await fetch(`http://127.0.0.1:${OLLAMA_PORT}/api/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: name, keep_alive: keepAlive }),
    signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
  })
  const text = await response.text()
  if (!response.ok) {
    // Ollama answers 404 with {"error":"model 'x' not found"} for a typo.
    let detail = text.trim()
    try {
      const parsed = JSON.parse(text)
      if (parsed && typeof parsed.error === 'string') detail = parsed.error
    } catch {
      /* keep the raw text */
    }
    throw new Error(`加载 ${name} 失败 (HTTP ${response.status}): ${detail.slice(0, 300)}`)
  }
  return { ok: true, name, keepAlive }
}

/**
 * Ask Ollama to evict a model now, rather than waiting out its keep-alive.
 *
 * `keep_alive: 0` on the model's own name is the documented unload request. A
 * model that is already gone answers 404 and that is success, not failure.
 */
async function unloadModel(name) {
  const response = await fetch(`http://127.0.0.1:${OLLAMA_PORT}/api/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: name, keep_alive: 0 }),
    signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
  })
  const text = await response.text()
  if (response.status === 404) return { ok: true, name, alreadyGone: true }
  if (!response.ok) {
    let detail = text.trim()
    try {
      const parsed = JSON.parse(text)
      if (parsed && typeof parsed.error === 'string') detail = parsed.error
    } catch {
      /* keep the raw text */
    }
    throw new Error(`卸载 ${name} 失败 (HTTP ${response.status}): ${detail.slice(0, 300)}`)
  }
  return { ok: true, name }
}

/**
 * Poll /api/ps until none of `names` is resident, or the deadline passes.
 *
 * The unload call returns before the VRAM is actually free — the loader thread
 * has to tear the model down first. Loading the next one immediately would then
 * race it for the same 8 GB and push both onto the CPU, which is the exact
 * failure this module exists to prevent. So wait for the proof, not the ack.
 */
async function waitUntilEvicted(names, deadlineMs = UNLOAD_WAIT_MS) {
  if (!names.length) return { ok: true, resident: [] }
  const wanted = new Set(names)
  const started = Date.now()
  for (;;) {
    const ps = await readPs()
    const still = ps.models.filter(model => wanted.has(model.name)).map(model => model.name)
    if (!still.length) return { ok: true, resident: [] }
    if (Date.now() - started >= deadlineMs) return { ok: false, resident: still }
    await new Promise(resolve => setTimeout(resolve, 400))
  }
}

/**
 * Make `name` the one model in VRAM: evict everything else, wait until the
 * memory is really free, then load it.
 *
 * Ollama's own OLLAMA_MAX_LOADED_MODELS=1 only evicts *after* the new model asks
 * for room, so during the overlap both models are resident and the second one
 * spills to CPU. Doing the eviction first is the difference between a 3 GB model
 * that answers in 2 s and one that answers in 40 s.
 */
async function selectModel(name, keepAlive = DEFAULT_KEEP_ALIVE) {
  const target = String(name || '').trim()
  if (!target) throw new Error('模型名不能为空')

  const before = await readPs()
  if (before.error) throw new Error(`读取已加载模型失败: ${before.error}`)

  // Ollama reports the same model under its bare name and under `:latest`
  // depending on how it was pulled, so compare on the normalised tag or the
  // target can end up in the evict list and be unloaded right before loading.
  const same = (a, b) => normaliseTag(a) === normaliseTag(b)
  const evict = before.models
    .map(model => model.name)
    .filter(resident => !same(resident, target))

  const unloaded = []
  for (const resident of evict) {
    await unloadModel(resident)
    unloaded.push(resident)
  }

  const evicted = await waitUntilEvicted(evict)
  if (!evicted.ok) {
    // Not fatal on its own — the load below may still succeed if the models fit
    // together. Report it so the panel can say why it is slow instead of lying.
    log(`select ${target}: 等待卸载超时，仍常驻 ${evicted.resident.join(', ')}`)
  }

          await loadModel(target, keepAlive)
          // 选中的模型就是 DSH 唯一模型条目 `Ollama-model` 的路由目标。
          writeActiveModel(target)
          const after = await readPs()
          return {
            ok: true,
            selected: target,
            activeModel: target,
            unloaded,
    evictedInTime: evicted.ok,
    stillResident: evicted.resident,
    models: after.models,
  }
}

/** `qwen3.5:4b-q4_K_M` and `qwen3.5:4b-q4_K_M` are one model; `x` and `x:latest` too. */
function normaliseTag(name) {
  let text = String(name || '').trim().toLowerCase()
  if (!text) return ''
  if (text.endsWith(':latest')) text = text.slice(0, -':latest'.length)
  return text.includes(':') ? text : `${text}:latest`
}

// ─── Strata ─────────────────────────────────────────────────────────────────
//
// Strata is driven through its CLI, not an HTTP API: the CLI owns the owner
// host, the profile store and the shutdown handshake, and reimplementing any of
// that here would drift from the installed version. Every call below runs
// `strata ... --output json` and reads the one JSON object it prints.

/** Run the Strata CLI and parse its JSON answer. Never rejects. */
function runStrata(args, timeoutMs = STRATA_TIMEOUT_MS) {
  return new Promise(resolve => {
    const chunks = []
    let child
    try {
      // cmd.exe /c rather than spawning the .cmd directly: Node refuses to spawn
      // a batch file without a shell on Windows (EINVAL since the 18.20 fix).
      child = spawn('cmd.exe', ['/c', STRATA_CMD, ...args], { windowsHide: true })
    } catch (error) {
      resolve({ ok: false, error: error instanceof Error ? error.message : String(error) })
      return
    }
    const timer = setTimeout(() => {
      child.kill()
      resolve({ ok: false, error: `strata ${args[0]} 超过 ${Math.round(timeoutMs / 1000)} 秒未返回` })
    }, timeoutMs)
    child.stdout.on('data', chunk => chunks.push(chunk.toString()))
    child.stderr.on('data', chunk => chunks.push(chunk.toString()))
    child.on('error', error => {
      clearTimeout(timer)
      resolve({ ok: false, error: error.message })
    })
    child.on('close', code => {
      clearTimeout(timer)
      const text = chunks.join('').trim()
      // The CLI prints one JSON object on stdout for --output json; a warning may
      // precede it on stderr, so take the last JSON-looking line.
      const line = text
        .split(/\r?\n/)
        .map(part => part.trim())
        .filter(part => part.startsWith('{'))
        .pop()
      if (!line) {
        resolve({ ok: false, error: text.slice(-400) || `exit ${code}` })
        return
      }
      try {
        resolve({ ok: true, data: JSON.parse(line) })
      } catch (error) {
        resolve({ ok: false, error: `strata 输出不是 JSON: ${error.message}` })
      }
    })
  })
}

/**
 * Read what the Strata runtime is doing, without trusting its JSON alone.
 *
 * The CLI's `state` is the authority for the managed instance; the HTTP probe
 * answers a different question ("is something serving on 8080 right now?") and
 * the two disagree while an instance is starting or draining. Both are reported
 * so the panel can say which.
 */
async function readStrata() {
  const [status, serving] = await Promise.all([
    runStrata(['runtime', 'status', '--profile', STRATA_PROFILE, '--output', 'json'], 30_000),
    probePort(STRATA_SERVE_PORT),
  ])
  if (!status.ok) {
    return {
      profile: STRATA_PROFILE,
      port: STRATA_SERVE_PORT,
      webUrl: `http://127.0.0.1:${STRATA_SERVE_PORT}`,
      cmd: STRATA_CMD,
      available: fs.existsSync(STRATA_CMD),
      state: 'unknown',
      up: serving,
      error: status.error,
    }
  }
  const data = status.data || {}
  const state = typeof data.state === 'string' ? data.state : 'unknown'
  return {
    profile: STRATA_PROFILE,
    port: STRATA_SERVE_PORT,
    // Strata 自己的网页/监控面就在 serve 端口上（与 /v1 同源）。
    webUrl: data.api_url || `http://127.0.0.1:${STRATA_SERVE_PORT}`,
    cmd: STRATA_CMD,
    available: true,
    state,
    up: serving,
    modelState: data.model_state ?? null,
    readiness: data.readiness_state ?? null,
    apiUrl: data.api_url ?? null,
    instanceId: data.instance_id ?? null,
    ownerId: data.owner_id ?? null,
    // Only the CLI knows this: the HTTP port answers before generation is ready.
    generationReady: data.generation_ready === true,
  }
}

/**
 * Does the Strata CLI's own state say the runtime is up?
 *
 * Mirrors the client's `strataRunning()` so the host can answer "can the web
 * page be opened?" without trusting the socket probe alone. `starting` counts:
 * the port opens before the model can generate.
 */
const STRATA_UP_STATES = new Set(['ready', 'running', 'starting'])
function strataRunningState(strata) {
  if (!strata) return false
  if (strata.up) return true
  return STRATA_UP_STATES.has(strata.state)
}

/** Ask Strata for a model reply, so "running" can be told apart from "answering". */
async function strataGenerate(prompt, maxTokens = 32) {
  const response = await fetch(`http://127.0.0.1:${STRATA_SERVE_PORT}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'qwen4-35b-a3b-gsq-rco-iq3_xxs',
      messages: [{ role: 'user', content: prompt }],
      max_tokens: maxTokens,
      temperature: 0.2,
    }),
    signal: AbortSignal.timeout(180_000),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 300)}`)
  const body = JSON.parse(text)
  const message = body?.choices?.[0]?.message ?? {}
  return {
    content: message.content ?? '',
    reasoning: message.reasoning_content ?? '',
    timings: body?.timings ?? null,
  }
}

/** Ask NVIDIA for used and total VRAM in MiB; returns null when unavailable. */
async function readGpu() {
  return new Promise(resolve => {
    let out = ''
    let child
    try {
      child = spawn('nvidia-smi', ['--query-gpu=memory.used,memory.total', '--format=csv,noheader,nounits'], {
        windowsHide: true,
      })
    } catch {
      resolve(null)
      return
    }
    const timer = setTimeout(() => {
      child.kill()
      resolve(null)
    }, HTTP_TIMEOUT_MS)
    child.stdout.on('data', chunk => {
      out += chunk.toString()
    })
    child.on('error', () => {
      clearTimeout(timer)
      resolve(null)
    })
    child.on('close', () => {
      clearTimeout(timer)
      const first = out.split(/\r?\n/).find(line => line.trim())
      if (!first) return resolve(null)
      const parts = first.split(',').map(part => Number(part.trim()))
      if (parts.length < 2 || parts.some(Number.isNaN)) return resolve(null)
      resolve({ usedMiB: parts[0], totalMiB: parts[1] })
    })
  })
}

/**
 * Run the idempotent keep-alive script and collect its console output.
 * `warmModel` is passed through so the script preloads the model the user
 * picked in the panel instead of its hardcoded default.
 */
function runEnsureScript(warmModel) {
  return new Promise(resolve => {
    const chunks = []
    const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ENSURE_SCRIPT]
    if (warmModel) args.push('-WarmModel', String(warmModel))
    let child
    try {
      child = spawn(
        'powershell.exe',
        args,
        { windowsHide: true },
      )
    } catch (error) {
      resolve({ ok: false, output: error instanceof Error ? error.message : String(error) })
      return
    }
    const timer = setTimeout(() => child.kill(), 45_000)
    child.stdout.on('data', chunk => chunks.push(chunk.toString()))
    child.stderr.on('data', chunk => chunks.push(chunk.toString()))
    child.on('error', error => {
      clearTimeout(timer)
      resolve({ ok: false, output: error.message })
    })
    child.on('close', code => {
      clearTimeout(timer)
      resolve({ ok: code === 0, output: chunks.join('').trim() || `exit ${code}` })
    })
  })
}

/** Stop the Ollama server and the adapter, leaving unrelated node processes alone. */
function stopServices() {
  return new Promise(resolve => {
    const script = [
      'Get-Process ollama -ErrorAction SilentlyContinue | Stop-Process -Force',
      // Match on the command line, not on node.exe: the adapter can be started by
      // a host that is not node (an Electron build resolves process.execPath to its
      // own exe), so a name filter would leave that copy holding the port.
      //
      // Three details that are easy to get wrong here. Backslashes need no escaping
      // inside -like, so a doubled path silently matches nothing. The command line
      // may end with trailing space, which defeats an anchored -like pattern. And a
      // bare substring also catches the shell that merely quotes this script, which
      // is how a stop request can end up killing its own terminal - so compare the
      // trimmed tail instead.
      `Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine.TrimEnd(' "').EndsWith('${ADAPTER_SCRIPT}') -and $_.ProcessId -ne $PID } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
      'Write-Output "stopped"',
    ].join('; ')
    const chunks = []
    let child
    try {
      child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], {
        windowsHide: true,
      })
    } catch (error) {
      resolve({ ok: false, output: error instanceof Error ? error.message : String(error) })
      return
    }
    const timer = setTimeout(() => child.kill(), 20_000)
    child.stdout.on('data', chunk => chunks.push(chunk.toString()))
    child.stderr.on('data', chunk => chunks.push(chunk.toString()))
    child.on('error', error => {
      clearTimeout(timer)
      resolve({ ok: false, output: error.message })
    })
    child.on('close', code => {
      clearTimeout(timer)
      resolve({ ok: code === 0, output: chunks.join('').trim() || `exit ${code}` })
    })
  })
}

/** Read the whole request body as JSON, tolerating an empty body. */
async function readJsonBody(request) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

// ─── prompt store (plain-text directory) ────────────────────────────────────
//
// One file per model: <model>.txt. The file body IS the prompt, verbatim.
// It is always prepended as a system message; the host's own system prompt stays.

const DEFAULT_PROMPTS = { enabled: true, rules: [] }

/**
 * Windows forbids `*` in file names, so a wildcard rule names its target inside
 * the file with `#model: llama3-*`. A plain file keeps its name as the model.
 */
function parseRuleFile(name, text) {
  const lines = text.split(/\r?\n/)
  let model = name.slice(0, -4)
  let consumed = 0

  // One directive line at the top: #model: <pattern>
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    const modelMatch = /^#\s*model\s*:\s*(.+)$/i.exec(line)
    if (modelMatch) {
      model = modelMatch[1].trim()
      consumed = i + 1
      continue
    }
    break
  }

  const body = lines.slice(consumed).join('\n')
  return { model, prompt: body }
}

/** Turn a rule's model name into a safe file name, or explain why it cannot. */
function fileNameFor(model) {
  const name = String(model || '').trim()
  if (!name) return { ok: false, error: '模型名不能为空' }
  // `*` cannot be a file name on Windows; such a rule lives in a named file
  // that carries `#model:` on its first line.
  const isPattern = name.includes('*')
  const safePart = isPattern ? name.replace(/\*/g, '_star_') : name
  if (/[\\/:?"<>|\x00-\x1f]/.test(safePart)) {
    return { ok: false, error: `模型名「${name}」含有不能用作文件名的字符 (\\ / : ? " < > |)` }
  }
  if (safePart === '.' || safePart === '..') {
    return { ok: false, error: `模型名「${name}」不可用` }
  }
  return { ok: true, file: `${safePart}.txt`, needsModelLine: isPattern }
}

/** A prompt file shorter than this is almost certainly truncated (a 1-byte `n` happened once). */
const PROMPT_MIN_BYTES = 32

/**
 * Read the directory into one document. Never throws.
 *
 * Each rule carries governance facts the panel shows: raw byte size, whether
 * the first line is an explicit `#model:` header, whether a legacy `#mode:` line
 * is still present (removed in 1.2.0 but old files can linger), and whether the
 * text looks truncated. `orphan` is computed by the route, which knows what
 * Ollama has installed.
 */
function readPrompts() {
  let files
  try {
    files = fs.readdirSync(PROMPTS_DIR)
  } catch (error) {
    if (error.code === 'ENOENT') return { ...DEFAULT_PROMPTS, dirMissing: true }
    return { ...DEFAULT_PROMPTS, error: `读取目录失败: ${error.message}` }
  }

  const rules = []
  const errors = []
  for (const name of files) {
    if (!name.toLowerCase().endsWith('.txt')) continue
    const full = path.join(PROMPTS_DIR, name)
    let text
    try {
      text = fs.readFileSync(full, 'utf8')
    } catch (error) {
      errors.push(`${name}: ${error.message}`)
      continue
    }
    if (!text.trim()) continue
    const parsed = parseRuleFile(name, text)
    if (!parsed.prompt.trim()) continue
    const bytes = Buffer.byteLength(text, 'utf8')
    const lines = text.split(/\r?\n/)
    const hasModelHeader = /^#\s*model\s*:/i.test((lines[0] || '').trim())
    const hasModeLine = lines.some(line => /^#\s*mode\s*:/i.test(line.trim()))
    const warning = bytes < PROMPT_MIN_BYTES
      ? `内容只有 ${bytes} 字节，疑似被截断`
      : hasModeLine
        ? '含有已废弃的 #mode: 行（现在固定 prepend，该行会被当正文）'
        : ''
    rules.push({
      id: parsed.model,
      model: parsed.model,
      label: '',
      prompt: parsed.prompt,
      file: name,
      bytes,
      chars: text.length,
      hasModelHeader,
      warning,
    })
  }

  const doc = { enabled: !fs.existsSync(path.join(PROMPTS_DIR, 'off')), rules }
  // Same document also carries the thinking switch: both live in this one
  // directory and both are read by the adapter on every request.
  doc.thinking = readThinking()
  if (errors.length) doc.error = `部分文件读取失败: ${errors.join('; ')}`
  return doc
}

/** Mark rules whose model is not installed (exact match only; wildcards never orphan). */
function annotateOrphans(rules, installed) {
  const known = new Set((installed || []).map(model => normaliseTag(model.name || model)))
  for (const rule of rules) {
    if (rule.model.includes('*')) {
      rule.orphan = false
      continue
    }
    rule.orphan = known.size > 0 && !known.has(normaliseTag(rule.model))
  }
  return rules
}

/** Move one prompt file into the sibling archive directory (recoverable, not deleted). */
function archiveRuleFile(fileName) {
  const raw = String(fileName || '')
  if (!raw || raw.includes('..') || raw.includes('/') || raw.includes('\\')) {
    throw new Error(`文件名不合法: ${fileName}`)
  }
  const base = path.basename(raw)
  if (!base.toLowerCase().endsWith('.txt')) {
    throw new Error(`文件名不合法: ${fileName}`)
  }
  const source = path.join(PROMPTS_DIR, base)
  if (!fs.existsSync(source)) throw new Error(`${base} 不存在`)
  const archiveDir = path.join(path.dirname(PROMPTS_DIR), 'prompts-archive')
  fs.mkdirSync(archiveDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
  let target = path.join(archiveDir, `${base}.${stamp}`)
  let n = 1
  while (fs.existsSync(target)) target = path.join(archiveDir, `${base}.${stamp}-${n++}`)
  fs.renameSync(source, target)
  return target
}

/** Write one rule to its .txt file. Prompt text goes in verbatim — no escaping. */
function writeRule(rule) {
  const named = fileNameFor(rule.model)
  if (!named.ok) throw new Error(named.error)

  const text = rule.prompt || ''
  if (Buffer.byteLength(text, 'utf8') > PROMPTS_MAX_BYTES) {
    throw new Error(`「${rule.model}」的提示词超过 ${Math.round(PROMPTS_MAX_BYTES / 1024)} KB 上限`)
  }

  fs.mkdirSync(PROMPTS_DIR, { recursive: true })

  const header = []
  if (named.needsModelLine) header.push(`#model: ${rule.model.trim()}`)
  const payload = header.length ? `${header.join('\n')}\n${text}` : text

  const target = path.join(PROMPTS_DIR, named.file)
  const tmp = path.join(PROMPTS_DIR, `.${named.file}.tmp`)
  fs.writeFileSync(tmp, payload, 'utf8')
  fs.renameSync(tmp, target)
  return named.file
}

/** Remove a model's file. Missing file is not an error. */
function deleteRule(model) {
  const named = fileNameFor(model)
  if (!named.ok) throw new Error(named.error)
  try {
    fs.unlinkSync(path.join(PROMPTS_DIR, named.file))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

/** Flip the global switch by creating or removing the `off` marker. */
function setEnabled(enabled) {
  fs.mkdirSync(PROMPTS_DIR, { recursive: true })
  const marker = path.join(PROMPTS_DIR, 'off')
  if (enabled) {
    try { fs.unlinkSync(marker) } catch { /* already enabled */ }
  } else {
    fs.writeFileSync(marker, '', 'utf8')
  }
}

/**
 * Thinking switch, stored as one line in prompts/thinking.mode.
 *
 * The adapter reads this file on every request, so a change lands on the next
 * message with no restart. The file is deliberately NOT a .txt: the adapter
 * treats every .txt in that directory as a prompt rule, so `thinking.txt`
 * containing "off" would be injected into the system prompt as a sentence.
 */
const THINKING_MODES = ['auto', 'on', 'off']

function readThinking() {
  try {
    const raw = fs.readFileSync(path.join(PROMPTS_DIR, 'thinking.mode'), 'utf8').trim().toLowerCase()
    if (THINKING_MODES.includes(raw)) return raw
  } catch {
    /* missing file means auto */
  }
  return 'auto'
}

function writeThinking(mode) {
  const wanted = String(mode || '').trim().toLowerCase()
  if (!THINKING_MODES.includes(wanted)) {
    throw new Error(`思考模式只能是 ${THINKING_MODES.join(' / ')}，收到「${mode}」`)
  }
  fs.mkdirSync(PROMPTS_DIR, { recursive: true })
  fs.writeFileSync(path.join(PROMPTS_DIR, 'thinking.mode'), `${wanted}\n`, 'utf8')
  return wanted
}

/** Open a path in the OS default handler (Notepad for .txt, Explorer for a dir). */
function openExternal(target, reveal) {
  return new Promise(resolve => {
    let args
    if (reveal) {
      args = ['/select,', target]
    } else {
      args = [target]
    }
    let child
    try {
      child = spawn('explorer.exe', args, { detached: true, stdio: 'ignore', windowsHide: true })
    } catch (error) {
      resolve({ ok: false, output: error.message })
      return
    }
    // explorer often exits non-zero even on success, so trust spawn over exit code.
    child.on('error', error => resolve({ ok: false, output: error.message }))
    child.unref()
    setTimeout(() => resolve({ ok: true, output: `opened ${target}` }), 300)
  })
}

/** Open a .txt with the user's default text editor, falling back to notepad. */
function openInEditor(target) {
  return new Promise(resolve => {
    let child
    try {
      // `cmd /c start` honours the file association without blocking the host.
      child = spawn('cmd.exe', ['/c', 'start', '', target], {
        detached: true, stdio: 'ignore', windowsHide: true,
      })
    } catch (error) {
      resolve({ ok: false, output: error.message })
      return
    }
    child.on('error', error => resolve({ ok: false, output: error.message }))
    child.unref()
    setTimeout(() => resolve({ ok: true, output: `opened ${target}` }), 300)
  })
}

/** Open an http(s) URL in the OS default browser (Strata's native web page). */
function openUrl(url) {
  return new Promise(resolve => {
    const target = String(url || '')
    if (!/^https?:\/\//i.test(target)) {
      resolve({ ok: false, output: `不支持的 URL: ${target}` })
      return
    }
    let child
    try {
      // `cmd /c start` honours the URL association; explorer.exe treats it as
      // a file path and opens a folder instead.
      child = spawn('cmd.exe', ['/c', 'start', '', target], {
        detached: true, stdio: 'ignore', windowsHide: true,
      })
    } catch (error) {
      resolve({ ok: false, output: error.message })
      return
    }
    child.on('error', error => resolve({ ok: false, output: error.message }))
    child.unref()
    setTimeout(() => resolve({ ok: true, output: `opened ${target}` }), 300)
  })
}

/** Health of the adapter process, read from its listening socket. */
function sendJson(response, status, payload) {
  const body = JSON.stringify(payload)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  response.end(body)
}

/**
 * The webServer registry keys uniqueness on (kind, path) and ignores `method`,
 * so a route cannot say which verb it wants. Each handler checks its own and
 * answers 405 for anything else. Returns true when the caller should continue.
 */
function requireMethod(request, response, expected) {
  const actual = (request.method || 'GET').toUpperCase()
  if (actual === expected) return true
  // Not every response double implements setHeader; absence must not mask the 405.
  if (typeof response.setHeader === 'function') response.setHeader('allow', expected)
  sendJson(response, 405, { ok: false, error: `需要 ${expected}，收到 ${actual}` })
  return false
}

export function apply(ctx) {
  ctx.effect(() => {
    const disposeStatus = ctx.webServer.register({
      kind: 'exact',
      path: '/ollama-console/status',
      handler: async (request, response) => {
        if (!requireMethod(request, response, 'GET')) return
        try {
          const [ollamaUp, adapterUp, ps, tags, gpu] = await Promise.all([
            probePort(OLLAMA_PORT),
            probePort(ADAPTER_PORT),
            readPs(),
            readTags(),
            readGpu(),
          ])
          sendJson(response, 200, {
            ollama: { port: OLLAMA_PORT, up: ollamaUp },
            adapter: { port: ADAPTER_PORT, up: adapterUp },
            // `models` stays the resident list: older callers read it that way.
            models: ps.models,
            modelsError: ps.error ?? null,
            // Everything on disk, so the picker can offer a model before it loads.
            installed: tags.models,
            installedError: tags.error ?? null,
            // DSH 只配一个 `Ollama-model` 条目；真正路由到哪个模型看这里。
            activeModel: readActiveModel() || null,
            modelNotes: readModelNotes(),
            keepAlive: DEFAULT_KEEP_ALIVE,
            // Read from disk each poll so the panel never shows a stale switch
            // after the file was edited by hand.
            thinking: readThinking(),
            gpu,
            // The other local runtime this console drives. Read here, in the
            // same poll, so the panel never shows one runtime and stale data
            // for the other.
            strata: await readStrata(),
            checkedAt: Date.now(),
          })
        } catch (error) {
          sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) })
        }
      },
    })

    const disposeStart = ctx.webServer.register({
      kind: 'exact',
      path: '/ollama-console/start',
      handler: async (request, response) => {
        if (!requireMethod(request, response, 'POST')) return
        const body = await readJsonBody(request)
        const wanted = typeof body?.name === 'string' ? body.name.trim() : ''
        // Fire-and-forget: the script takes seconds and the panel already polls
        // /status, so waiting here only risks a stalled fetch with no upside.
        // Log the outcome for anyone reading the file trail.
        void runEnsureScript(wanted).then(async result => {
          log(`start -> ${result.ok ? 'ok' : 'failed'}: ${result.output.replace(/\s+/g, ' ').slice(0, 200)}`)
          if (!result.ok || !wanted) return
          try {
            const selected = await selectModel(wanted)
            log(
              `start+select ${selected.selected}: 卸载 ${selected.unloaded.length} 个` +
              `, 常驻 ${selected.models.map(model => model.name).join(', ') || '无'}`,
            )
          } catch (error) {
            log(`start+select ${wanted} -> failed: ${error instanceof Error ? error.message : String(error)}`)
          }
        })
        sendJson(response, 202, {
          ok: true,
          accepted: 'start',
          selected: wanted || null,
          note: wanted
            ? `已在后台启动，随后加载 ${wanted}`
            : '已在后台执行，稍后看状态',
        })
      },
    })

    const disposeStop = ctx.webServer.register({
      kind: 'exact',
      path: '/ollama-console/stop',
      handler: async (request, response) => {
        if (!requireMethod(request, response, 'POST')) return
        await readJsonBody(request)
        // Fire-and-forget for the same reason as /start: polling reports the
        // result, so the request does not need to wait for the kill to land.
        void stopServices().then(result => {
          log(`stop -> ${result.ok ? 'ok' : 'failed'}: ${result.output.replace(/\s+/g, ' ').slice(0, 200)}`)
        })
        sendJson(response, 202, { ok: true, accepted: 'stop', note: '已在后台执行，稍后看状态' })
      },
    })

    // ─── Strata control ─────────────────────────────────────────────────────
    //
    // One route per verb, dispatched inside the handler: the registry keys
    // uniqueness on (kind, path) and ignores `method`.
    //
    // Unlike the Ollama routes these answer only when the work is DONE. Starting
    // Strata is 40 s of model loading and stopping is a drain; a 202 here would
    // leave the panel guessing whether the button worked, and the CLI already
    // reports a definite outcome.
    const disposeStrata = ctx.webServer.register({
      kind: 'exact',
      path: '/ollama-console/strata',
      handler: async (request, response) => {
        const verb = (request.method || 'GET').toUpperCase()

        if (verb === 'GET') {
          try {
            sendJson(response, 200, await readStrata())
          } catch (error) {
            sendJson(response, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
          }
          return
        }
        if (verb !== 'POST') {
          sendJson(response, 405, { ok: false, error: `不支持的 method: ${verb}` })
          return
        }

        const body = await readJsonBody(request)
        const action = typeof body?.action === 'string' ? body.action : ''

        try {
          if (action === 'start') {
            log(`strata start (profile ${STRATA_PROFILE})`)
            const result = await runStrata([
              'runtime', 'start',
              '--profile', STRATA_PROFILE,
              '--wait', '180',
              '--output', 'json',
            ])
            const data = result.data || {}
            const ok = result.ok && data.ok !== false
            log(`strata start -> ${ok ? 'ok' : 'failed'}: ${JSON.stringify(data).slice(0, 200)}`)
            sendJson(response, ok ? 200 : 500, {
              ok,
              action: 'start',
              state: data.state ?? null,
              readiness: data.readiness_state ?? null,
              apiUrl: data.api_url ?? null,
              error: ok ? null : (data?.error?.message || result.error || '启动失败'),
              strata: await readStrata(),
            })
            return
          }

          if (action === 'stop') {
            log(`strata stop (profile ${STRATA_PROFILE})`)
            const result = await runStrata([
              'runtime', 'stop',
              '--profile', STRATA_PROFILE,
              '--output', 'json',
            ], 120_000)
            const data = result.data || {}
            const ok = result.ok && data.ok !== false
            log(`strata stop -> ${ok ? 'ok' : 'failed'}`)
            sendJson(response, ok ? 200 : 500, {
              ok,
              action: 'stop',
              state: data.state ?? null,
              error: ok ? null : (data?.error?.message || result.error || '停止失败'),
              strata: await readStrata(),
            })
            return
          }

          if (action === 'restart') {
            log(`strata restart (profile ${STRATA_PROFILE})`)
            const result = await runStrata([
              'runtime', 'restart',
              '--profile', STRATA_PROFILE,
              '--wait', '180',
              '--output', 'json',
            ])
            const data = result.data || {}
            const ok = result.ok && data.ok !== false
            log(`strata restart -> ${ok ? 'ok' : 'failed'}`)
            sendJson(response, ok ? 200 : 500, {
              ok,
              action: 'restart',
              state: data.state ?? null,
              apiUrl: data.api_url ?? null,
              error: ok ? null : (data?.error?.message || result.error || '重启失败'),
              strata: await readStrata(),
            })
            return
          }

          if (action === 'probe') {
            // A real request, because "the port is open" and "the model answers"
            // are different claims and only the second one is worth reporting.
            const prompt = typeof body?.prompt === 'string' && body.prompt.trim()
              ? body.prompt.trim()
              : '用一句话回答：1+1等于几？'
            const started = Date.now()
            const reply = await strataGenerate(prompt, 64)
            const seconds = (Date.now() - started) / 1000
            log(`strata probe -> ${seconds.toFixed(1)}s, ${reply.content.slice(0, 60)}`)
            sendJson(response, 200, {
              ok: true,
              action: 'probe',
              seconds,
              prompt,
              content: reply.content,
              reasoning: reply.reasoning,
              timings: reply.timings,
            })
            return
          }

          if (action === 'open-ui') {
            // Strata serves its own web page on the serve port. Opening it in
            // the OS browser keeps the rich native controls (profile, bench,
            // calibration) out of this panel's scope while still one click away.
            const strata = await readStrata()
            const url = strata.webUrl || `http://127.0.0.1:${STRATA_SERVE_PORT}`
            if (!strata.up && !strataRunningState(strata)) {
              sendJson(response, 409, { ok: false, error: 'Strata 未运行，先启动再打开网页' })
              return
            }
            const opened = await openUrl(url)
            log(`strata open-ui -> ${url}: ${opened.output}`)
            sendJson(response, opened.ok ? 200 : 500, { ok: opened.ok, action: 'open-ui', url, output: opened.output })
            return
          }

          sendJson(response, 400, { ok: false, error: `未知 action: ${action || '(空)'}` })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          log(`strata ${action} -> failed: ${message}`)
          sendJson(response, 500, { ok: false, error: message })
        }
      },
    })

    // Swap VRAM to exactly one model. This is the whole point of the module:
    // 8 GB cannot hold two 3 GB models plus their KV cache, and Ollama's own
    // MAX_LOADED_MODELS=1 only evicts *after* the newcomer asks for room, so
    // both end up resident and the second spills to CPU. Evicting first, and
    // waiting until /api/ps confirms the memory is free, is what keeps a swap
    // at seconds instead of a minute.
    const disposeModels = ctx.webServer.register({
      kind: 'exact',
      path: '/ollama-console/models',
      handler: async (request, response) => {
        if (!requireMethod(request, response, 'POST')) return
        const body = await readJsonBody(request)
        const name = typeof body?.name === 'string' ? body.name.trim() : ''
        if (!name) {
          sendJson(response, 400, { ok: false, error: '缺少 name 字段' })
          return
        }
        const keepAlive = typeof body?.keepAlive === 'string' && body.keepAlive
          ? body.keepAlive
          : DEFAULT_KEEP_ALIVE
        try {
          const result = await selectModel(name, keepAlive)
          log(
            `select ${result.selected}: 卸载 ${result.unloaded.length} 个` +
            `, 常驻 ${result.models.map(model => model.name).join(', ') || '无'}`,
          )
          sendJson(response, 200, result)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          log(`select ${name} -> failed: ${message}`)
          // 404 is the honest code for "no such model"; anything else is a
          // real failure and should not look like a bad request.
          const status = /not found|不存在|没有找到/i.test(message) ? 404 : 500
          sendJson(response, status, { ok: false, error: message })
        }
      },
    })

    // ─── Native Ollama model data ────────────────────────────────────────────
    //
    // Everything here is a thin pass-through to Ollama's own API (/api/show,
    // /api/create, /api/copy, /api/delete) plus the local serve log. The point
    // is to expose the native debugging surface inside DSH instead of asking
    // the user to run `ollama show` / edit Modelfiles by hand.
    const disposeModelInfo = ctx.webServer.register({
      kind: 'exact',
      path: '/ollama-console/model-info',
      handler: async (request, response) => {
        if (!requireMethod(request, response, 'GET')) return
        const url = new URL(request.url || '/', 'http://127.0.0.1')
        const name = url.searchParams.get('name') || ''
        try {
          const info = name ? await readShow(requireModelName(name)) : null
          sendJson(response, 200, {
            ok: true,
            name: name || null,
            info,
            log: readLatestServeLog(),
            paths: {
              home: OLLAMA_HOME,
              models: path.join(OLLAMA_HOME, 'models'),
              logs: path.join(OLLAMA_HOME, 'logs'),
              prompts: PROMPTS_DIR,
            },
            activeModel: readActiveModel() || null,
          })
        } catch (error) {
          sendJson(response, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
        }
      },
    })

    const disposeModelEdit = ctx.webServer.register({
      kind: 'exact',
      path: '/ollama-console/model-edit',
      handler: async (request, response) => {
        if (!requireMethod(request, response, 'POST')) return
        const body = await readJsonBody(request)
        const action = typeof body?.action === 'string' ? body.action : ''
        try {
          if (action === 'copy') {
            const source = requireModelName(body.source, '源模型')
            const destination = requireModelName(body.destination, '目标模型')
            await postOllama('/api/copy', { source, destination }, 60_000)
            log(`model copy ${source} -> ${destination}`)
            sendJson(response, 200, { ok: true, action, source, destination })
            return
          }
          if (action === 'delete') {
            const name = requireModelName(body.name)
            await postOllama('/api/delete', { name }, 60_000)
            log(`model delete ${name}`)
            // 删掉的正好是路由目标时清掉 active-model，免得请求打到不存在的模型。
            if (normaliseTag(readActiveModel()) === normaliseTag(name)) clearActiveModel()
            sendJson(response, 200, { ok: true, action, name })
            return
          }
          if (action === 'create') {
            const model = requireModelName(body.model, '新模型名')
            const from = requireModelName(body.from, '源模型')
            const payload = { model, from, stream: false }
            if (typeof body.system === 'string' && body.system.trim()) payload.system = body.system
            if (typeof body.template === 'string' && body.template.trim()) payload.template = body.template
            const params = body.parameters
            if (params && typeof params === 'object' && !Array.isArray(params)) {
              const clean = {}
              for (const [key, value] of Object.entries(params)) {
                if (!/^[a-z_][a-z0-9_]*$/i.test(key)) continue
                if (typeof value === 'number' && Number.isFinite(value)) clean[key] = value
              }
              if (Object.keys(clean).length) payload.parameters = clean
            }
            await postOllama('/api/create', payload, 120_000)
            log(`model create ${model} from ${from}`)
            sendJson(response, 200, { ok: true, action, model })
            return
          }
          if (action === 'pull') {
            const name = requireModelName(body.name)
            await postOllama('/api/pull', { name, stream: false }, 600_000)
            log(`model pull ${name}`)
            sendJson(response, 200, { ok: true, action, name })
            return
          }
          sendJson(response, 400, { ok: false, error: `未知 action: ${action || '(空)'}` })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          log(`model-edit ${action} -> failed: ${message}`)
          const status = /not found|不存在|没有找到/i.test(message) ? 404 : 500
          sendJson(response, status, { ok: false, error: message })
        }
      },
    })

    // One route serves both verbs: the webServer registry keys uniqueness on
    // (kind, path) and ignores `method`, so registering GET and POST separately
    // throws "duplicate exact route". Dispatch inside the handler instead.
    const disposePrompts = ctx.webServer.register({
      kind: 'exact',
      path: '/ollama-console/prompts',
      handler: async (request, response) => {
        const verb = (request.method || 'GET').toUpperCase()

        if (verb === 'GET') {
          const url = new URL(request.url || '/', 'http://127.0.0.1')
          const tags = await readTags()
          const withGovernance = () => {
            const doc = readPrompts()
            doc.rules = annotateOrphans(doc.rules || [], tags.models)
            return doc
          }
          // ?debug=1 proves which directory this process actually reads.
          if (url.searchParams.get('debug') === '1') {
            let listing = null
            try {
              listing = fs.readdirSync(PROMPTS_DIR).map(name => {
                try {
                  const st = fs.statSync(path.join(PROMPTS_DIR, name))
                  return { name, size: st.size, mtime: st.mtimeMs }
                } catch {
                  return { name, error: 'stat failed' }
                }
              })
            } catch (error) {
              listing = { error: error.code || error.message }
            }
            sendJson(response, 200, {
              dir: PROMPTS_DIR,
              exists: fs.existsSync(PROMPTS_DIR),
              listing,
              cwd: process.cwd(),
              pid: process.pid,
              doc: withGovernance(),
            })
            return
          }
          sendJson(response, 200, { ...withGovernance(), dir: PROMPTS_DIR })
          return
        }

        if (verb !== 'POST') {
          sendJson(response, 405, { ok: false, error: `不支持的 method: ${verb}` })
          return
        }

        const body = await readJsonBody(request)
        const action = body && typeof body.action === 'string' ? body.action : 'save'
        log(`POST /prompts action=${action} model=${body?.model ?? ''}`)
        try {
          if (action === 'delete') {
            deleteRule(body.model)
          } else if (action === 'toggle') {
            setEnabled(body.enabled !== false)
          } else if (action === 'thinking') {
            const applied = writeThinking(body.mode)
            log(`thinking -> ${applied}`)
          } else if (action === 'note') {
            const notes = writeModelNote(body.model, body.note)
            log(`note ${body.model} -> ${notes[body.model] ? 'saved' : 'cleared'}`)
          } else if (action === 'activate') {
            writeActiveModel(body.model)
            log(`active model -> ${body.model}`)
          } else if (action === 'deactivate') {
            clearActiveModel()
            log('active model cleared')
          } else if (action === 'archive') {
            const moved = archiveRuleFile(body.file || body.model)
            log(`archived ${body.file || body.model} -> ${moved}`)
          } else {
            const file = writeRule(body)
            log(`wrote ${file}`)
          }
          const after = readPrompts()
          const tags = await readTags()
          after.rules = annotateOrphans(after.rules || [], tags.models)
          sendJson(response, 200, {
            ok: true,
            ...after,
            dir: PROMPTS_DIR,
            activeModel: readActiveModel() || null,
            modelNotes: readModelNotes(),
          })
        } catch (error) {
          log(`POST /prompts failed: ${error.message}`)
          sendJson(response, 400, { ok: false, error: error.message })
        }
      },
    })

    // Open a rule's .txt in the OS editor, or reveal the prompts folder.
    const disposeOpenPrompts = ctx.webServer.register({
      kind: 'exact',
      path: '/ollama-console/open',
      handler: async (request, response) => {
        if (!requireMethod(request, response, 'POST')) return
        const body = await readJsonBody(request)
        try {
          if (body && body.target === 'dir') {
            fs.mkdirSync(PROMPTS_DIR, { recursive: true })
            const result = await openExternal(PROMPTS_DIR, false)
            log(`open dir ${PROMPTS_DIR}: ${result.output}`)
            sendJson(response, result.ok ? 200 : 500, result)
            return
          }
          // Prefer an explicit file name: a wildcard rule lives in an arbitrary
          // .txt, so deriving the name from the model would miss it.
          let target = null
          if (body && typeof body.file === 'string' && body.file) {
            const base = path.basename(body.file)
            if (!base.toLowerCase().endsWith('.txt') || base.includes('..')) {
              sendJson(response, 400, { ok: false, error: `文件名不合法: ${body.file}` })
              return
            }
            target = path.join(PROMPTS_DIR, base)
          } else {
            const named = fileNameFor(body && body.model)
            if (!named.ok) {
              sendJson(response, 400, { ok: false, error: named.error })
              return
            }
            target = path.join(PROMPTS_DIR, named.file)
          }
          if (!fs.existsSync(target)) {
            sendJson(response, 404, { ok: false, error: `${path.basename(target)} 不存在` })
            return
          }
          const result = await openInEditor(target)
          log(`open ${target}: ${result.output}`)
          sendJson(response, result.ok ? 200 : 500, { ...result, file: target })
        } catch (error) {
          sendJson(response, 500, { ok: false, error: error.message })
        }
      },
    })

    return () => {
      disposeStatus()
      disposeStart()
      disposeStop()
      disposeStrata()
      disposeModels()
      disposeModelInfo()
      disposeModelEdit()
      disposePrompts()
      disposeOpenPrompts()
    }
  })
}
