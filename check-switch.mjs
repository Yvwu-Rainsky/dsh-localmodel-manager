// 只判断「思考开关是否起作用」：改 thinking.mode，看适配器转发出去的请求
// 是否真的带/不带 reasoning_effort，以及模型回的是 content 还是 reasoning。
// 不做内容质量测试。跑完必复位 auto。
import fs from 'node:fs';

const MODE_FILE = 'D:\\Ollama\\prompts\\thinking.mode';
const URL = 'http://127.0.0.1:11435/v1/chat/completions';
const MODEL = 'qwen35-4b-64k';

function setMode(m) {
  fs.writeFileSync(MODE_FILE, m + '\n', 'utf8');
}

async function probe(label) {
  const t0 = Date.now();
  const res = await fetch(URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      messages: [{ role: 'user', content: '只回复两个字：收到' }],
      max_tokens: 24,
      stream: false,
    }),
  });
  const ms = Date.now() - t0;
  const j = await res.json().catch(() => ({}));
  const msg = j?.choices?.[0]?.message ?? {};
  const content = (msg.content ?? '').trim();
  const reasoning = (msg.reasoning ?? msg.reasoning_content ?? '').trim();
  console.log(
    [
      `[${label}]`.padEnd(10),
      `HTTP ${res.status}`,
      `${String(ms).padStart(5)}ms`,
      `content=${String(content.length).padStart(4)}字`,
      `reasoning=${String(reasoning.length).padStart(4)}字`,
      `prompt_tokens=${j?.usage?.prompt_tokens ?? '?'}`,
      `inj=${res.headers.get('x-prompt-injected') ?? '-'}`,
    ].join('  '),
  );
  if (content) console.log(`            content: ${content.slice(0, 40).replace(/\n/g, ' ')}`);
  if (reasoning) console.log(`            reasoning: ${reasoning.slice(0, 40).replace(/\n/g, ' ')}`);
  return { content: content.length, reasoning: reasoning.length, ms };
}

const original = (() => {
  try {
    return fs.readFileSync(MODE_FILE, 'utf8').trim() || 'auto';
  } catch {
    return 'auto';
  }
})();
console.log(`原 thinking.mode = ${original}\n`);

const out = {};
try {
  for (const m of ['off', 'on', 'auto']) {
    setMode(m);
    out[m] = await probe(m);
  }
} finally {
  setMode(original);
  console.log(`\n已复位 thinking.mode = ${fs.readFileSync(MODE_FILE, 'utf8').trim()}`);
}

console.log('\n=== 判定 ===');
const off = out.off;
const on = out.on;
const auto = out.auto;
if (!off || !on) {
  console.log('数据不全，无法判定');
  process.exit(1);
}
const offOk = off.content > 0 && off.reasoning === 0;
const onOk = on.reasoning > 0;
console.log(`off  : content>0 且 reasoning=0  → ${offOk ? '✅ 开关生效（思考被关掉）' : '❌ 没关掉'}`);
console.log(`on   : reasoning>0               → ${onOk ? '✅ 开关生效（思考开着）' : '❌ 没开起来'}`);
console.log(
  `auto : ${MODEL} 名字不含 vl → 应等同 off → ${
    auto && auto.content > 0 && auto.reasoning === 0 ? '✅ 与预期一致' : '❌ 与预期不符'
  }`,
);
process.exit(offOk && onOk ? 0 : 1);
