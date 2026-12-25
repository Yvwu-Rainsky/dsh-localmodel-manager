# 变更日志

## 1.6.4 — 2026-12-25

### 提示词治理

- `readPrompts()` 每条规则新增 `bytes` / `chars` / `hasModelHeader` / `warning`；
  `GET /ollama-console/prompts` 对照已安装模型标出 `orphan`。
- 面板「默认提示词」页：孤儿规则标红并显示「无对应模型」，可一键「归档」到
  `prompts-archive/`（可恢复，不删除）；过短（<32 字节）或含废弃 `#mode:` 的规则显示告警。
- `POST /ollama-console/prompts` 新增 `action: 'archive'`；文件名校验拒绝路径分隔符。
- 适配代理不再解析 `#mode:` 行（它现在是正文），遇到 <32 字节的 `.txt` 跳过并写日志。
- `normaliseTag` 统一把 `x:latest` 归一成 `x`，与适配代理一致。

## 1.6.3 — 2026-12-25

### Strata 原生网页入口

- Strata 页新增「打开原生网页」按钮：调用 `POST /ollama-console/strata` 的
  `action: 'open-ui'`，用系统浏览器打开 `webUrl`（`api_url` 或
  `http://127.0.0.1:8080`）；未运行时返回 409 并提示先启动。
- `/status` 的 `strata` 对象新增 `webUrl`，Strata 页展示「原生网页」一行。
- 原生网页里可以调模型、参数、基准与校准，控制台只保留启停、探测和网页入口。

## 1.6.2 — 2026-12-25

### 插件详情页与描述更新

- 更新 `README.md` 顶部说明与功能列表，反映单一 `Ollama-model` 入口、启动前选模、
  模型备注、原生模型数据页和固定高度面板。
- 新增 `docs/DETAIL.zh.md` 与 `docs/DETAIL.md`，由 `locale/*.json` 的 `meta.detail`
  指向；Plugin Manager 的详情页使用新的详情文档，旧的 `README.md` 保留在仓库中。

## 1.6.0 — 2026-12-25

### 模型数据页：Ollama 原生调试与修改

新增「模型数据」标签，把 Ollama 自己的调试面搬进 DSH：

- `GET /ollama-console/model-info?name=`：`POST /api/show` 的 Modelfile、参数、
  Template、System、capabilities、details，外加最新 `serve-*.log` 末尾和路径。
- `POST /ollama-console/model-edit`：`copy` / `create` / `delete` / `pull`，
  透传 Ollama 原生接口；模型名先过白名单校验，删除时若正是 active-model 会一并清除。
- 面板里读操作只读展示，写操作需先选模型或填名称，删除带二次确认。

## 1.5.0 — 2026-12-25

### 一个模型条目 `Ollama-model`，换模型不再改 DSH 配置

DSH 的 Ollama provider 里只保留一个固定条目 `Ollama-model`。控制台里选中并
启动哪个模型，代理就把请求路由到哪个模型——换模型不再需要改
`cordis.patch.yml`。选中的模型名写在 `prompts/active-model`，代理每个请求读
一次。

- 模型选择支持离线清单：Ollama 没启动时也能先选，点「启动」时通过
  `ensure-running.ps1 -WarmModel <模型>` 加载所选模型。
- 新增「设为当前」按钮：不加载模型，只改 `active-model`。
- 每个模型可写一条备注（`prompts/model-notes.json`，最长 200 字，仅展示）。
- `matchRule` 把 `x` 与 `x:latest` 视为同一个模型；适配代理可被 `require`
  以测试纯函数，不再复制实现。

DSH 的 Ollama provider 相应改为只有一个 `id: Ollama-model` 的条目，旧的
`qwen35-4b-unc-vision:latest`、`qwen3.5:4b-q4_K_M_96k` 条目和
`allowedModels` 里的旧模型名一并移除。

## 1.4.0 — 2026-12-25

### 改名为 dsh-localmodel-manager

- 包名 `@local/ollama-console` → `@local/dsh-localmodel-manager`
- 插件行 id `ollama-console` → `localmodel-manager`
- 客户端模块 id 同步为 `@local/dsh-localmodel-manager`（必须与包名一致）
- README、AGENTS 标题与 GitHub 仓库名改为 `dsh-localmodel-manager`
- 路由 `/ollama-console/*`、slot id 与日志文件名保持不变，避免测试和排查脚本一起漂移

## 1.3.1 — 2026-12-18

### 侧边栏状态点现在也认 Strata

左下角那个红/绿点原本只看 Ollama 的 11434 和适配代理的 11435。这台机器上
Strata 与 Ollama 共用一块显卡、不会同时运行，而日常在跑的是 Strata —— 结果
Strata 明明在正常答请求，状态点却一直是红的。

现在点覆盖两个运行时，任一在跑就是绿的，`title` 会点名是哪一个（两个都在跑时
额外提示会抢显存）。判定抽成两个小函数 `strataRunning()` / `runtimeSummary()`，
页脚、Ollama 标签页、Strata 标签页共用同一套逻辑，不再各写一份。

`starting` 也算运行中：冷加载 38 GB 模型的前半分钟端口还没开，此时显示红色会被
误读成启动失败。

### 顺带修掉的两个问题

- **Ollama 的「停止」按钮不再被 Strata 带亮**。面板里的 `anyUp` 同时被页脚点和
  停止键复用，直接把 Strata 并进去会让停止键在 Ollama 没跑时也可点（它执行的是
  `Stop-Process ollama` 并杀掉适配代理）。现已拆成 `anyUp`（仅 Ollama）与
  `strataUp`（仅 Strata）。
- **Ollama 标签页补了 Strata 状态行**，否则页脚是绿的、面板里却一个字都没提
  Strata，绿点无从解释。

### 测试

`test-client.mjs` 从 13 个用例增加到 20 个，新增的 7 个锁住上面这些行为：只有
Strata 在跑时点是绿的、都停了是红的、停止键不被 Strata 带亮、Ollama 页有 Strata
状态行。全套 110 → 117 个用例通过。

## 1.2.0 — 2026-12-01

### ⚠️ 破坏性变更：移除 `append` / `replace` 注入模式

**如果你的提示词文件第一行写过 `#mode: append` 或 `#mode: replace`，升级后它会失效**——那一行不再被解析，会被当作正文的一部分注入。

**处理办法**：删掉那一行。现在注入位置固定为 `prepend`（我们的提示词在前，DSH 原有 system 在后）。

为什么删：两种模式实测下来没有可观察的差异，却带来了额外成本——每个提示词文件要写 `#mode` 头、每条规则带 `mode` 字段、一个 `setmode` 接口、面板里一套切换控件。全部移除。

现在只有一条路径：

```js
out[sysIndex] = { content: `${prompt}\n\n${originalText}` }
```

`#model:` 通配头不受影响，仍然有效。

### 新增安全章节

README 加了「安全边界」，明确说明默认只监听 `127.0.0.1`，以及为什么把绑定改成 `0.0.0.0` 是个陷阱：Ollama 无鉴权，代理也无鉴权，对外可达等于把 GPU 和文件读取能力交给同网段任何人。给出反代 + token + HTTPS 的正确做法。

还点明了本项目特有的风险：代理会注入 system prompt，暴露端口会连带泄露提示词内容。

### 测试

- 删除 `test/test-mode.mjs`（它只测那两种已移除的模式）
- 重写 `test/test-real.mjs`，从「测 mode 切换往返」改为「测 prepend 注入的真实往返」，覆盖读手写文件、保存覆盖、通配 `#model` 头、多行正文保留、删除
- 其余文件里引用 `mode` 的断言一并修正

123 → 106 个用例，全部通过。

---

## 1.1.2 — 2026-12-01

### 目录整理

根目录从 21 个文件降到 9 个。测试移到 `test/`，长文档移到 `docs/`，`README.md` 和 `LICENSE` 留在根目录。

测试原先用 `path.resolve('index.js')` 依赖工作目录，移动后失效；改成从 `import.meta.dirname` 解析，任何目录下调用都能找到。

### `npm test`

`node --test` 不认识这些文件里的自定义 `test()` 实现，直接报 `test failed`。改为 `test/run-all.mjs` 逐个 spawn 并汇总，123 个用例。

### 文档补齐

- README 明确说明**仓库不附带提示词**：`prompts/` 在本机 `OllamaHome` 下，被 `.gitignore` 排除，不同主机不同模型内容完全不同
- `docs/TROUBLESHOOT.md` 重写：原来还在讲已废弃的 `prompts.json`，路径写死 `D:\Ollama`，日志格式也和当前实现对不上

### 修复插件无法激活

`webServer.register` 只按 `(kind, path)` 判重，忽略 `method`。为 `/ollama-console/prompts` 分别注册 GET 和 POST 会抛 `duplicate exact route`，整个插件 fail。合并成一个 handler 内部按 `request.method` 分发。

同时给 `status` / `start` / `stop` / `open` 补了 method 守卫——它们原先对任何 verb 都执行，包括 GET。

---
## 1.1.1 — 2026-12-01

### 修复：`-AdapterPort` / `-OllamaPort` 参数无效

**现象**

在 11435 端口已被占用的机器上安装，或者用 `-AdapterPort` 指定其他端口：

```
✗ 11436 未监听
EADDRINUSE: port 11435
```

**根因**

`install.ps1` 接受这两个参数，但只用于脚本自己的端口检测，从未传给代理进程。

代理读的是环境变量：

```js
const LISTEN_PORT = Number(process.env.ADAPTER_PORT || 11435)
```

而 `install.ps1` 用 `cmd.exe /c start` 拉起代理，**子进程只继承进程环境，继承不到脚本里设的 PowerShell 变量**。于是代理永远监听硬编码的 11435。

同样的问题也影响上游端口——代理里 `UPSTREAM.port` 是个常量 `11434`。

**为什么之前没暴露**

开发机上 11435 正好空闲，默认值恰好可用。只有端口被占、或用户想换端口时才会失败。

**修复**

`install.ps1` 在启动代理前写入进程环境，启动后清理：

```powershell
$env:ADAPTER_PORT = "$AdapterPort"
$env:OLLAMA_PORT  = "$OllamaPort"
# ... 启动代理 ...
Remove-Item Env:\ADAPTER_PORT -ErrorAction SilentlyContinue
Remove-Item Env:\OLLAMA_PORT  -ErrorAction SilentlyContinue
```

`ollama-adapter.v3.cjs` 的上游端口改为读环境变量：

```js
const OLLAMA_PORT = Number(process.env.OLLAMA_PORT || 11434)
const UPSTREAM = { host: '127.0.0.1', port: OLLAMA_PORT }
```

**验证方式**

模拟全新用户，克隆到临时目录，装到**非默认路径 + 非默认端口**：

```
✓ 克隆成功（20 个文件）
✓ install.ps1 -OllamaHome <temp> -AdapterPort 11437 -OllamaPort 11434
✓ 11437 已监听
✓ 创建提示词规则后，x-prompt-injected: qwen35-4b-64k
✓ 模型回复符合注入的规则
退出码: 0
```

---

## 1.1.0 — 2026-11-30

### 提示词注入

- 代理按模型名匹配注入 system prompt，支持 `prepend` / `append` / `replace`
- 规则存为纯文本 `.txt`，文件名即模型名，改完即生效
- 支持通配（`#model: qwen2.5-*`）和兜底（`#model: *`）
- 面板只读预览 + 外部编辑器写入，去掉「网页里写文件」这条路径

### 侧边栏面板

- 服务状态、显存占用、已加载模型
- 启动 / 停止 Ollama
- 规则列表与编辑入口

### 修复 Qwen3.5 空回复

- 代理强制注入 `reasoning_effort: "none"`
- 实测 7 种关闭思考的写法，只有这一个有效

### 测试

- 111 个用例，7 个文件，全过

---

## 1.0.0 — 2026-11-29

初始版本：Ollama 启停 + 状态显示。

---

## 已知但未修复

| 问题 | 说明 |
|---|---|
| 编辑工具会丢 `.ps1` 的 UTF-8 BOM | 某些编辑器保存后 BOM 消失，PowerShell 5.1 按 GBK 读中文会解析失败。改完 `.ps1` 后建议确认 BOM 仍在。 |
| 面板显示未在他人机器上验证 | 目前只在开发机验证过面板渲染。 |
| `install.ps1` 找不到 node 时的提示 | 会回退到 PATH 里的 `node`，若没有则启动失败，报错不够明确。 |
