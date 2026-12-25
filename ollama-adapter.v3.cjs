// Ollama 适配代理 v3 —— 提示词改用纯文本目录，零转义
//
// 职责：
//   1. 转发 11435 -> 11434
//   2. 强制 reasoning_effort:"none"（Qwen3.5 不关思考会返回空 content）
//   3. 按模型注入默认 system prompt（提示词是 .txt 文件，改完存盘即生效）
//
// 配置目录 D:\Ollama\prompts\
//   qwen35-4b-64k.txt      → 只对 qwen35-4b-64k 生效
//   qwen35-9b-*.txt        → 通配，匹配所有 qwen35-9b- 开头的模型
//   *.txt                  → 兜底，匹配所有模型
//   文件名就是模型名。文件内容就是提示词正文，不转义、不限格式。
//
// 可选：文件第一行写 `#mode: append` 或 `#mode: replace` 指定注入方式。
// 默认 prepend（我们的在前，DSH 原有 system 在后）。
const http = require('http');
const fs = require('fs');
const path = require('path');

const UPSTREAM = {
  host: process.env.ADAPTER_UPSTREAM_HOST || '127.0.0.1',
  port: Number(process.env.ADAPTER_UPSTREAM_PORT || 11434),
};
const LISTEN_PORT = Number(process.env.ADAPTER_PORT || 11435);

const PROMPTS_DIR =
  process.env.OLLAMA_PROMPTS_DIR ||
  path.join(__dirname, 'prompts');

// DSH 只暴露一个固定的模型名 `Ollama-model`，真实模型由控制台选好写在这里。
// 代理收到这个别名时，把它替换成当前选中的模型，再走后面的思考开关和提示词注入。
const ACTIVE_MODEL_FILE = path.join(PROMPTS_DIR, 'active-model');
const MODEL_ALIAS_RE = /^(ollama-model|ollama:model)(:latest)?$/i;

function readActiveModel() {
  try {
    const value = fs.readFileSync(ACTIVE_MODEL_FILE, 'utf8').trim();
    return value || '';
  } catch {
    return '';
  }
}

function isModelAlias(model) {
  return MODEL_ALIAS_RE.test(String(model || '').trim());
}

// 全局开关：存在 prompts/off 文件就停用注入
function injectionEnabled() {
  try {
    return !fs.existsSync(path.join(PROMPTS_DIR, 'off'));
  } catch {
    return true;
  }
}

// ─── 提示词加载（按目录 mtime 缓存） ────────────────────────────────────────

let cache = { stamp: '', rules: [] };

/**
 * Windows forbids `*` in file names, so a wildcard rule names its target inside
 * the file with `#model: qwen35-9b-*`. A plain file keeps its name as the model.
 */
function readRuleHeader(name, text) {
  const lines = text.split(/\r?\n/);
  let model = name.slice(0, -4);
  let mode = 'prepend';
  let consumed = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const modelMatch = /^#\s*model\s*:\s*(.+)$/i.exec(line);
    if (modelMatch) {
      model = modelMatch[1].trim();
      consumed = i + 1;
      continue;
    }
    break;
  }

  return { model, mode, body: lines.slice(consumed).join('\n') };
}

function loadPrompts() {
  let files;
  try {
    files = fs.readdirSync(PROMPTS_DIR);
  } catch (err) {
    if (cache.stamp !== '__none__') {
      cache = { stamp: '__none__', rules: [] };
      log(`prompts dir unavailable (${err.code || err.message}) — injection disabled`);
    }
    return cache.rules;
  }

  // 用文件名+大小+mtime 拼出指纹，任一变化就重读
  const stampParts = [];
  const contents = [];
  for (const name of files) {
    if (!name.toLowerCase().endsWith('.txt')) continue;
    const full = path.join(PROMPTS_DIR, name);
    let st;
    try {
      st = fs.statSync(full);
    } catch {
      continue; // 文件在读的过程中被删了，跳过
    }
    if (!st.isFile()) continue;
    stampParts.push(`${name}:${st.size}:${st.mtimeMs}`);
    contents.push({ name, full });
  }

  const stamp = stampParts.sort().join('|');
  if (stamp === cache.stamp) return cache.rules;

  const rules = [];
  for (const { name, full } of contents) {
    let text;
    try {
      text = fs.readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    if (!text.trim()) continue; // 空文件当作没有规则
    const { model, mode, body } = readRuleHeader(name, text);
    if (!body.trim()) continue;
    if (Buffer.byteLength(text, 'utf8') < 32) {
      log(`prompt file ${name} is only ${Buffer.byteLength(text, 'utf8')} byte(s) — skipped as truncated`);
      continue;
    }
    if (text.split(/\r?\n/).some(line => /^#\s*mode\s*:/i.test(line.trim()))) {
      log(`prompt file ${name} still has a legacy #mode: line — it is injected as body text now`);
    }
    rules.push({ model, mode, prompt: body });
  }

  cache = { stamp, rules };
  log(`prompts reloaded: ${rules.length} rule(s) from ${PROMPTS_DIR} [${rules.map(r => r.model).join(', ')}]`);
  return rules;
}

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(`[ollama-adapter] ${msg}`);
  try {
    fs.appendFileSync(path.join(PROMPTS_DIR, '..', 'ollama-adapter.log'), line + '\n', 'utf8');
  } catch {
    /* 日志失败不能影响请求 */
  }
}

// ─── 注入逻辑 ────────────────────────────────────────────────────────────────

/**
 * 找出该模型适用的提示词规则。精确匹配优先，其次通配，最后兜底 `*`。
 */
function matchRule(rules, model) {
  if (!model) return null;

  // `qwen3.5:4b` 与 `qwen3.5:4b:latest` 是同一个模型；DSH 发的别名解析成真实名后
  // 可能带或不带 `:latest`，两侧都归一化再比，避免精确规则静默不命中。
  const wanted = normaliseTag(model);
  const exact = rules.find(r => normaliseTag(r.model) === wanted);
  if (exact) return exact;

  // 通配：qwen35-9b-* 这种
  for (const r of rules) {
    if (!r.model.includes('*')) continue;
    const pattern = '^' + r.model.split('*').map(escapeRegex).join('.*') + '$';
    if (new RegExp(pattern).test(model)) return r;
  }

  // 兜底：只有文件头显式写了 `#model: *` 才算全局兜底。
  //
  // 曾经出过事故：某个 .txt 被写成纯内容（没有 #model 头），文件名退化成
  // 模型名，匹配不上任何模型 —— 那条人格就静默失效了，很难发现。
  // 所以兜底必须是显式声明的，不能靠文件名猜。
  return rules.find(r => r.model === '*') || null;
}

/** `qwen3.5:4b` 与 `qwen3.5:4b:latest` 归一成同一个键；无 `:` 的补 `:latest`。 */
function normaliseTag(name) {
  let text = String(name || '').trim().toLowerCase();
  if (!text) return '';
  if (text.endsWith(':latest')) text = text.slice(0, -':latest'.length);
  return text.includes(':') ? text : `${text}:latest`;
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 视觉族模型的思考开关语义与文本族相反：
 * 关掉思考会 done=length 且 content 为空，必须保留。
 *
 * 判定看模型名里的 `vl` 或 `vision`：本机既有 `qwen3-vl:2b` 这种写法，
 * 也有 `qwen35-4b-unc-vision` 这种——后者不含 `vl`，只匹配 `vl` 会把它
 * 误判成文本模型，auto 模式下反而关掉思考。
 */
function isThinkingInvertedModel(model) {
  if (!model) return false;
  return /(^|[^a-z0-9])(vl|vision)([^a-z0-9]|$)/i.test(model);
}

// ─── 思考开关（DSH 面板可改，改完下一个请求即生效） ──────────────────────────
//
// 文件 prompts/thinking.mode 存一行：auto / on / off
//   auto（默认）—— 按模型族自动决定：文本族关，视觉族开
//   on          —— 所有模型都开思考
//   off         —— 所有模型都关思考
//
// 不用 .txt 后缀：loadPrompts 只收 .txt，用 .txt 会被当成一条提示词规则。

const THINKING_FILE = path.join(PROMPTS_DIR, 'thinking.mode');
const THINKING_MODES = ['auto', 'on', 'off'];

function thinkingMode() {
  try {
    const raw = fs.readFileSync(THINKING_FILE, 'utf8').trim().toLowerCase();
    if (THINKING_MODES.includes(raw)) return raw;
  } catch {
    /* 文件不存在 = auto */
  }
  return 'auto';
}

/** 这个模型这次请求要不要开思考。 */
function thinkingDecision(model) {
  const mode = thinkingMode();
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  return isThinkingInvertedModel(model);
}

/**
 * 把提示词注入 messages。
 */
function injectPrompt(messages, prompt, mode) {
  if (!Array.isArray(messages) || !messages.length) return messages;

  const sysIndex = messages.findIndex(m => m && m.role === 'system');
  const effectiveMode = mode || 'prepend';

  if (sysIndex === -1) {
    return [{ role: 'system', content: prompt }, ...messages];
  }

  const original = messages[sysIndex];
  const originalText = typeof original.content === 'string' ? original.content : '';

  let merged;
  if (effectiveMode === 'replace') {
    merged = prompt;
  } else if (effectiveMode === 'append') {
    merged = originalText ? `${originalText}\n\n${prompt}` : prompt;
  } else {
    merged = originalText ? `${prompt}\n\n${originalText}` : prompt;
  }

  const out = messages.slice();
  out[sysIndex] = { ...original, content: merged };
  return out;
}

// ─── 服务 ────────────────────────────────────────────────────────────────────

/**
 * 改写单行 SSE：当 delta.content 为空而 delta.reasoning 有内容时，
 * 把 reasoning 搬进 content。非 data 行原样返回。
 */
function rewriteReasoningLine(line) {
  if (!line.startsWith('data: ')) return line;
  const payload = line.slice(6).trim();
  if (!payload || payload === '[DONE]') return line;

  let obj;
  try {
    obj = JSON.parse(payload);
  } catch {
    return line; // 半个 JSON，原样放行
  }

  let changed = false;
  for (const choice of obj.choices || []) {
    const d = choice && choice.delta;
    if (!d) continue;
    const reasoning = typeof d.reasoning === 'string' ? d.reasoning : '';
    const content = typeof d.content === 'string' ? d.content : '';
    if (reasoning && !content) {
      d.content = reasoning;
      delete d.reasoning;
      changed = true;
    }
  }

  return changed ? 'data: ' + JSON.stringify(obj) : line;
}

/**
 * True when the upstream answered with an SSE stream. Ollama sets
 * `text/event-stream` for `stream: true` and `application/json` otherwise, so
 * the header is the honest signal — guessing from the body would mean buffering
 * a stream before deciding.
 */
function isStreamingResponse(contentType) {
  return typeof contentType === 'string' && contentType.toLowerCase().includes('text/event-stream');
}

/**
 * Rewrite a whole non-streaming completion body: when `message.content` is
 * empty and `message.reasoning` is not, move the reasoning into content so a
 * client that only renders content still shows something.
 *
 * Malformed JSON is returned untouched — a proxy must not corrupt a response it
 * failed to understand.
 */
function rewriteReasoningBody(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    return text;
  }

  let changed = false;
  for (const choice of obj.choices || []) {
    const message = choice && choice.message;
    if (!message) continue;
    const reasoning = typeof message.reasoning === 'string' ? message.reasoning : '';
    const content = typeof message.content === 'string' ? message.content : '';
    if (reasoning && !content) {
      message.content = reasoning;
      delete message.reasoning;
      changed = true;
    }
  }

  return changed ? JSON.stringify(obj) : text;
}

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', () => {
    let body = Buffer.concat(chunks);
    const url = req.url || '/';
    let thinkingOn = null;     // 本次请求最终是否开思考；null = 没解析到 body

    if (/\/v1\/chat\/completions/.test(url) && body.length) {
      try {
        const j = JSON.parse(body.toString('utf8'));

        // 0. 只认启动的那个模型：不管客户端发来的是 `Ollama-model` 还是某个
        //    具体模型名，有 active-model 就一律改写成它。这样 DSH 只需要配一个
        //    固定模型条目，换模型在控制台里完成，不用改 DSH 配置。
        const active = readActiveModel();
        if (active) {
          j.model = active;
        } else if (isModelAlias(j.model)) {
          res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({
            error: {
              message: '尚未选择模型：请在 DSH 的本地模型控制台里选择并启动一个模型',
              type: 'invalid_request_error',
            },
          }));
          return;
        }
        if (typeof j.model === 'string' && j.model.trim()) {
          res.setHeader('x-ollama-model', encodeURIComponent(j.model.trim()));
        }

        // 1. 思考模式（面板里可改，prompts/thinking.mode）
        //
        //   auto（默认）：qwen3.5 文本族关思考（否则 token 全花在思考上，
        //                content 为空）；qwen3-vl 视觉族开思考（关掉反而
        //                done=length + 空内容）。两族行为相反，不能一刀切。
        //   on / off   ：无视模型族，全部开或全部关。
        //
        // 开思考 = 不发 reasoning_effort（Ollama 默认开）；
        // 关思考 = 发 reasoning_effort:'none'。
        const wantThinking = thinkingDecision(j.model);
        thinkingOn = wantThinking;
        if (wantThinking) {
          if (j.reasoning_effort === 'none') delete j.reasoning_effort;
        } else {
          j.reasoning_effort = 'none';
        }

        // 2. 注入系统提示词
        let injected = null;
        if (injectionEnabled() && Array.isArray(j.messages)) {
          const rules = loadPrompts();
          const rule = matchRule(rules, j.model);
          if (rule && rule.prompt.trim()) {
            j.messages = injectPrompt(j.messages, rule.prompt, rule.mode);
            injected = rule.model;
          }
        }

        body = Buffer.from(JSON.stringify(j), 'utf8');
        if (injected) res.setHeader('x-prompt-injected', encodeURIComponent(injected));
      } catch (e) {
        // 解析失败就原样转发
      }
    }

    const headers = Object.assign({}, req.headers, {
      host: `${UPSTREAM.host}:${UPSTREAM.port}`,
      'content-length': body.length,
    });
    delete headers['x-prompt-injected'];

    // 开了思考的模型，流式响应的正文会落在 delta.reasoning 里，
    // delta.content 可能始终为空。DSH 只读 content，于是收到「空回复」、
    // 会话卡死。这里把 reasoning 搬进 content，让客户端能正常渲染。
    const needsReasoningRewrite = thinkingOn === true;

    const up = http.request(
      { host: UPSTREAM.host, port: UPSTREAM.port, path: url, method: req.method, headers },
      upRes => {
        if (!needsReasoningRewrite) {
          res.writeHead(upRes.statusCode || 502, upRes.headers);
          upRes.pipe(res);
          return;
        }

        // Streaming and non-streaming need different handling. An SSE body is
        // many `data: {...}` lines; a non-streaming body is one JSON object with
        // no `data: ` prefix, so the line rewriter would pass it through
        // untouched and leave `content` empty exactly when thinking is on.
        const resHeaders = Object.assign({}, upRes.headers);
        delete resHeaders['content-length']; // rewriting changes the length; let it chunk
        res.writeHead(upRes.statusCode || 502, resHeaders);

        if (!isStreamingResponse(upRes.headers['content-type'])) {
          let whole = '';
          upRes.setEncoding('utf8');
          upRes.on('data', chunk => { whole += chunk; });
          upRes.on('end', () => {
            res.write(rewriteReasoningBody(whole));
            res.end();
          });
          return;
        }

        // 逐行改写 SSE：把 delta.reasoning 合到 delta.content
        let buffer = '';
        upRes.setEncoding('utf8');
        upRes.on('data', chunk => {
          buffer += chunk;
          const lines = buffer.split('\n');
          buffer = lines.pop(); // 最后一段可能不完整，留到下次

          for (const line of lines) {
            const rewritten = rewriteReasoningLine(line);
            res.write(rewritten + '\n');
          }
        });
        upRes.on('end', () => {
          if (buffer) res.write(rewriteReasoningLine(buffer));
          res.end();
        });
      }
    );

    up.on('error', err => {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: `upstream error: ${err.message}` }));
    });

    up.end(body);
  });
});

if (require.main === module) {
  server.listen(LISTEN_PORT, '127.0.0.1', () => {
    log(`ollama-adapter v3 listening on 127.0.0.1:${LISTEN_PORT} -> ${UPSTREAM.host}:${UPSTREAM.port}`);
    log(`prompts dir: ${PROMPTS_DIR}`);
    loadPrompts();
  });
}

// 测试可以直接 require 这个文件拿纯函数，不必再复制一份逻辑到 test 里
// （复制会让测试和实现悄悄漂移）。被 require 时上面不会监听端口。
module.exports = {
  ACTIVE_MODEL_FILE,
  PROMPTS_DIR,
  isModelAlias,
  matchRule,
  normaliseTag,
  readActiveModel,
  readRuleHeader,
  injectPrompt,
  thinkingDecision,
};
