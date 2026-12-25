# dsh-localmodel-manager

给 [DeepSeek Harness](https://github.com/deepseek-ai) 用的本地模型管理器：在一个侧边栏面板里管理 **Ollama** 与 **Strata** 两个本地运行时，提供单一 `Ollama-model` 模型入口、按模型注入提示词，以及 Ollama 原生模型数据的查看与修改。**不使用 Ollama 自带的 agent，只把它的模型接进来。**

A local model manager for [DeepSeek Harness](https://github.com/deepseek-ai): one sidebar panel for both **Ollama** and **Strata**, a single `Ollama-model` entry, per-model system prompts, and native Ollama model-data inspection/editing. **It does not use Ollama's own agent — it only borrows the models.**

## 原理一句话 / How it works

```
DSH ──► 11435 代理 ──► 11434 Ollama
          │
          ├─ 把固定别名 Ollama-model 改写成当前选中的真实模型
          ├─ 补一个字段：reasoning_effort:"none"   （不加就返回空）
          └─ 加一段提示词：按模型名匹配 prompts/*.txt
```

**Ollama 只负责跑模型，DSH 负责当 agent。** 中间那个代理把 DSH 里唯一的 `Ollama-model` 路由到控制台选中的模型，并负责补字段、加提示词。换模型只需在面板里选择，不用改 DSH 的 provider 配置。

**Ollama only runs the model; DSH stays the agent.** The proxy routes DSH's single `Ollama-model` entry to the model selected in the panel, patches one request field, and prepends one prompt.

### 为什么需要那个字段

Qwen3.5 默认开思考模式，token 全花在思考上，`content` 返回空字符串——**而且不报错**。实测 7 种关闭写法，只有 `reasoning_effort: "none"` 有效，但没有客户端会主动发它。

Qwen3.5 thinks by default, burns the whole budget on reasoning, and returns an empty `content` **with no error**. Of 7 ways to disable it, only `reasoning_effort: "none"` works — and no client sends it on its own.

---

## 功能 / What you get

- 侧边栏面板：启动 / 停止 Ollama，看显存和已加载模型
- 侧边栏左下角的状态点覆盖 **Ollama 和 Strata 两个运行时**，任一在跑就是绿的，
  鼠标悬停会说清是哪一个
- **单一模型条目**：DSH 配一个 `Ollama-model`，控制台选哪个模型就跑哪个；
  Ollama 未启动时也能从离线清单先选，点「启动」会加载所选模型
- 每个模型可写一条备注（只展示，不注入提示词）
- **模型数据页**：Ollama 原生 `/api/show` 的 Modelfile、参数、模板、能力与
  `serve` 日志，以及 `create` / `copy` / `delete` / `pull` 的原生操作
- 每个模型一份 system prompt，改文本文件即生效
- 面板只负责打开和预览文件，不写文件
- 面板固定高度，内容超出时按滚轮在内容区滚动

- Sidebar panel: start/stop Ollama, watch VRAM and resident models
- The sidebar dot covers **both runtimes** — Ollama and Strata — and names which
  one is up on hover
- **Single model entry**: configure one `Ollama-model` in DSH; the panel decides
  which real model runs. Pick from the offline manifest list before starting.
- Per-model notes (display only, never injected)
- **Model data tab**: Ollama's native `/api/show` (Modelfile, parameters,
  template, capabilities) and serve log, plus `create` / `copy` / `delete` / `pull`
- One system prompt per model, edited as a plain text file
- The panel opens and previews files; it never writes them
- Fixed-height panel with wheel scrolling inside the tab body

---

## 架构 / Architecture

```
DSH ──► 11435 适配代理 / adapter ──► 11434 Ollama
          ├── 强制 reasoning_effort:"none"  (forced)
          └── 按模型注入 system prompt      (per-model injection) ◄── prompts/*.txt
```

代理按文件 mtime 判断，改了就重读。
The adapter compares file mtime and reloads on change.

---

## 安装 / Install

**前置 / Prerequisites**：已安装 Ollama 并能正常 `ollama run` — Ollama installed and `ollama run` works.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

装到非默认位置 / Install somewhere else:

```powershell
.\install.ps1 -OllamaHome 'C:\Ollama'
```

`install.ps1` 会：复制代理到 `$OllamaHome`、创建 `prompts\` 目录、重启代理、验证连通性。

It copies the adapter into `$OllamaHome`, creates `prompts\`, restarts the adapter, and verifies connectivity.

| 参数 / Flag | 默认 / Default | 说明 / Meaning |
|---|---|---|
| `-OllamaHome` | `$env:OLLAMA_HOME` 或 `D:\Ollama` | Ollama 根目录 / Ollama root |
| `-AdapterPort` | 11435 | 代理监听端口 / adapter listen port |
| `-OllamaPort` | 11434 | 上游端口 / upstream port |
| `-DryRun` | — | 只检查不改动 / check only |

---

## 在 DSH 里接入 / Wire it into DSH

编辑 `~/.dsh/profiles/desktop/cordis.patch.yml`：

```yaml
- id: llm-pi-ai
  name: "@deepseek-ai/dsh-llm-pi-ai"
  config:
    providers:
      ollama:
        displayName: Ollama (本地)
        api: openai-completions
        baseURL: http://127.0.0.1:11435/v1   # 指向代理，不是 11434 / point at the adapter
        apiKeyEnv: OLLAMA_API_KEY
        models:
          - id: qwen2.5-7b
            name: Qwen2.5 7B 本地
            contextWindow: 32768
            maxTokens: 8192
            input: [text]
            reasoningEfforts: false
```

`apiKeyEnv` 指向 `~/.dsh/.credentials.yaml` 的 `refs` 键名。Ollama 不校验密钥，填占位值即可：

`apiKeyEnv` names a key under `refs` in `~/.dsh/.credentials.yaml`. Ollama checks nothing, so a placeholder is fine:

```yaml
refs:
  OLLAMA_API_KEY: ollama-local-no-key-required
```

改完重启 DSH。 / Restart DSH afterwards.

---

## 配置提示词 / Configuring prompts

**全部通过编辑 `.txt` 文件完成，面板只负责打开和预览。**
Everything happens by editing `.txt` files; the panel only opens and previews them.

> **仓库不附带任何提示词。** `prompts/` 在你的本机 `OllamaHome` 下，被 `.gitignore` 排除。
> 提示词只对你自己的机器、你自己的模型有意义——不同主机、不同模型，内容完全不同。
> 安装后目录是空的，需要你自己建。
>
> **No prompts ship with this repo.** `prompts/` lives under your local `OllamaHome` and
> is excluded by `.gitignore`. A prompt is meaningful only for your machine and your
> model; another host or another model needs entirely different content. The directory
> starts empty after install.

1. 打开面板：DSH 侧栏点 **Ollama** → **默认提示词**
2. 点规则的「编辑」→ 记事本打开
3. 改完 `Ctrl+S`
4. 回面板点「刷新」

改完立即生效，不用重启。
Effective immediately — no restart.

### 治理 / Governance

面板「默认提示词」页会标出需要处理的规则：

- **无对应模型**：规则名匹配不到任何已安装模型（精确名才判定；通配 `*` 不标）。
  点「归档」把文件移到 `<OllamaHome>\prompts-archive\`，可恢复，不会直接删除。
- **内容过短**（< 32 字节）：疑似被截断，例如曾出现只含一个 `n` 的 1 字节文件。
- **含 `#mode:` 行**：1.2.0 已移除该指令，残留行会被当正文注入。

适配代理遇到小于 32 字节的 `.txt` 会跳过并写日志；`#model:` 头仍优先于文件名。

### 文件位置 / Location

```
<OllamaHome>\prompts\
  qwen2.5-7b.txt      ← 文件名就是模型名 / filename is the model name
```

文件名不必等于真实模型名——它只是标识。真正的匹配规则看文件里的 `#model:` 行，
没有这一行才用文件名当模型名。

The filename need not equal a real model name — it is only an identifier. The actual
matching rule comes from the `#model:` line inside the file; without that line the
filename is used as the model name.

文件名 = 模型名，文件内容 = 提示词。纯文本，不转义。
Filename = model name, file body = prompt. Plain text, no escaping.

### 最简：只有正文 / Minimal: body only

```
你说话简短活泼，每次不超过三句。
```

### 位置固定 / Fixed position

提示词总是加在原有 system **之前**，DSH 自己的工具说明和运行上下文完整保留在后面。

The prompt is always prepended to the existing system message, so DSH's own tool docs and runtime context stay intact after it.

### 通配规则 / Wildcard rules

Windows 不允许文件名带 `*`，所以通配写在文件里：
Windows forbids `*` in filenames, so the pattern lives inside the file:

`wild-9b.txt`：

```
#model: qwen2.5-*

所有 7B 模型都用这个。
```

### 兜底规则 / Fallback rule

```
#model: *

没有更精确规则时，所有模型都用这个。
```

优先级：**精确匹配 > 通配匹配 > 兜底**。
Priority: **exact > wildcard > fallback**.

### 组织建议：按模型分文件，而不是按系列 / One file per model, not per family

不同模型的上下文窗口、量化精度、思考行为都不一样，同一份提示词喂给 4B 和 9B，效果会差很远。实践中更省事的是**一个具体模型一个文件**：

```
prompts\
  qwen35-4b-64k.txt        ← 4B + 64K 窗口，一份
  qwen35-9b-32k.txt        ← 9B + 32K 窗口，另一份
  wild-qwen.txt            ← 同系列兜底（#model: qwen*）
```

文件名带上下文长度不是必须的，但很有用——它提醒你这份提示词是给哪个窗口调过的。窗口变了，提示词长度也该跟着变。

Different models differ in context window, quantisation and thinking behaviour; the same prompt behaves very differently on a 4B and a 9B. One file per concrete model is easier to maintain than one per family. Encoding the window size in the filename is optional but useful — it reminds you which window the prompt was tuned for.

### 长提示词要分节 / Give a long prompt structure

一份几千字的提示词如果堆成连续段落，模型会抓不住重点。建议：

- **硬性约束单独成段**，用醒目的标记（如 `--必读--`），放在最前面
- **人格描述分章节**，每节一个明确主题，而不是一段话说完
- **正面描述而不是罗列禁令**——"回答要简短"比"不要啰嗦"更有效
- 长度不是问题。本地模型吃长 system 不吃力，真正的限制是你的上下文窗口

A few thousand characters of continuous prose loses the model's attention. Structure it: hard constraints in their own block up front, the persona split into named sections, and phrased as positive instructions rather than prohibitions. Length itself is fine — a local model will happily carry a long system prompt; the real limit is your context window.

## 开关 / On and off

面板顶部「注入已启用 / 已停用」按钮。关闭时在目录创建 `off` 文件：
The header toggle creates an `off` file in the directory:

```powershell
New-Item "<OllamaHome>\prompts\off" -ItemType File   # 关闭 / disable
Remove-Item "<OllamaHome>\prompts\off"                # 开启 / enable
```

关闭某个模型：删掉它的 `.txt`。
To silence one model, delete its `.txt`.

---

## 验证注入是否生效 / Verify injection

```powershell
$body = @{ model='模型名'; messages=@(@{role='user';content='一句话说明你是谁'}); stream=$false; max_tokens=80 } | ConvertTo-Json -Depth 6 -Compress
$bytes = [System.Text.Encoding]::UTF8.GetBytes($body)
$r = Invoke-WebRequest 'http://127.0.0.1:11435/v1/chat/completions' -Method Post `
  -Body $bytes -ContentType 'application/json; charset=utf-8' -UseBasicParsing
$r.Headers['x-prompt-injected']
```

有值 = 注入生效。 / A value means injection fired.

---

## 安全边界 / Security

**默认就是安全的：所有服务只监听 `127.0.0.1`，只有本机能连。**

```js
server.listen(LISTEN_PORT, '127.0.0.1', ...)
```

`127.0.0.1` 是回环地址，外部设备在网络上根本路由不到它。手机、同网段的另一台电脑都连不上——不是「被拦住」，是「没有入口」。

**Safe out of the box: everything binds to `127.0.0.1`.** That is a loopback address no other machine can route to. It is not firewalled off; there is nothing to reach.

### 如果你想让手机或另一台电脑用

你可能会搜到这样的建议：把 `'127.0.0.1'` 改成 `'0.0.0.0'`，再放行防火墙端口。

**改之前请先读这一节。**

**Ollama 没有任何鉴权。** 这一层的代理同样没有。一旦端口对外可达，同网段任何扫描到它的人都能：

| 后果 | 说明 |
|---|---|
| **免费用你的 GPU** | 你的显卡变成别人的免费算力，电费和发热你出 |
| **读你本机能读到的内容** | `prompt` 里可以要求模型输出它能访问的东西 |
| **批量占用** | 脚本扫 `192.168.x.0/24`，开着就自动注册使用 |

The advice you will find — flip the bind to `'0.0.0.0'` and open the firewall — is a real trap. **Ollama has no authentication, and neither does this proxy.** Any port reachable on the LAN is a free GPU plus a file-reading oracle for whoever scans it first.

### 需要远程访问时的正确做法

```
手机 ──HTTPS──► 反代（验 token）──► 11435 代理 ──► 11434 Ollama
                    ↑
              没有 token 直接 403
```

1. **用反向代理挡在前面**（Caddy / nginx）
2. **代理层做 token 鉴权**，直接拒绝无 token 请求
3. **走 HTTPS**——否则 token 在局域网明文传输，抓包即失效
4. **限流**，防止暴力猜 token
5. **不要把 11434 直接暴露**，只暴露反代那一个端口

`0.0.0.0` 可以改，但改完必须有东西挡在前面。裸奔的 `0.0.0.0` 等于把机器借给整栋楼。

You can rebind, but something must stand in front. A bare `0.0.0.0` is lending the machine to everyone on the network.

### 这一点对本项目尤其重要

代理会**注入 system prompt**。如果它对外可达，攻击者不仅能白用算力，还能看到或影响注入的内容——如果那份提示词里写了只有你知道的东西，它也会一起暴露。

**The proxy injects a system prompt.** Exposing it leaks more than compute: if that prompt contains anything private, it goes with it.

---

## 排查 / Troubleshooting

**先看这两项**——本项目的 bug 几乎都在这里：Ollama 装在哪个目录，11435 端口有没有被占。

```powershell
# Ollama 实际装在哪
Get-Process ollama | Select-Object -ExpandProperty Path

# 端口占用
Get-NetTCPConnection -LocalPort 11434,11435 -State Listen -ErrorAction SilentlyContinue |
  Select-Object LocalPort, OwningProcess
```

路径不对就带 `-OllamaHome` 重装；端口被占就换 `-AdapterPort`（记得同步改 `cordis.patch.yml` 的 `baseURL`）。

**Check these two first** — nearly every bug here lives in them: where Ollama is installed, and whether port 11435 is taken. Wrong path → reinstall with `-OllamaHome`. Port taken → pick another with `-AdapterPort`, and update `baseURL` in `cordis.patch.yml` to match.

日志：

```powershell
Get-Content "<OllamaHome>\adapter.log" -Tail 10         # 代理是否重读了配置
Get-Content "<OllamaHome>\ollama-console.log" -Tail 20  # 面板操作日志
```

面板底部有版本号，对不上说明浏览器跑的是旧 bundle，`Ctrl+Shift+R` 硬刷新。
The panel footer shows a build stamp; if it is stale, hard-refresh with `Ctrl+Shift+R`.

更多见 [docs/TROUBLESHOOT.md](docs/TROUBLESHOOT.md)，里面按环境差异列了可能的坑（Docker 版 Ollama、无 `nvidia-smi`、DSH 装在非默认位置等）。
See [docs/TROUBLESHOOT.md](docs/TROUBLESHOOT.md) for the environment-difference list (Dockerised Ollama, no `nvidia-smi`, DSH installed elsewhere, and so on).

---

## 接口 / HTTP routes

| 路由 / Route | 作用 / Purpose |
|---|---|
| `GET /ollama-console/prompts` | 读所有规则；`?debug=1` 看目录详情 |
| `POST /ollama-console/prompts` | `action` = `save` / `delete` / `toggle` |
| `POST /ollama-console/open` | 打开文件或目录 / open a file or the directory |
| `GET /ollama-console/status` | 服务状态、显存、已加载模型 |
| `POST /ollama-console/start` / `stop` | 启动 / 停止 Ollama |
| `GET /ollama-console/strata` | Strata 运行时状态（profile、state、端口、是否就绪） |
| `POST /ollama-console/strata` | `action` = `start` / `stop` / `restart` / `probe` / `open-ui` |
| `GET /ollama-console/model-info?name=` | 模型原生数据（`/api/show` 的 Modelfile、参数、模板、能力）+ 最新 serve 日志 |
| `POST /ollama-console/model-edit` | `action` = `copy` / `create` / `delete` / `pull`，透传 Ollama 原生接口 |

---

## 原生调试 / 模型数据

「模型数据」页把 Ollama 自己的调试面搬进 DSH：

- **读取**：`POST /api/show`，等同 `ollama show <模型>`，看 Modelfile、参数、模板、
  System 与 capabilities；
- **修改**：`/api/create`（`from` + `system` + `parameters`）、`/api/copy`、
  `/api/delete`、`/api/pull`，都是 Ollama 原生接口的薄透传；
- **调试信息**：`D:\Ollama\logs\serve-*.log` 最新一份的末尾若干行，以及模型/日志路径。

所有写操作都要在面板里先选模型/填名称，删除会二次确认。

---

## Strata / 第二个本地运行时

面板除了 Ollama，还能启停 **Strata**（`D:\strata`）。两者是独立的本地推理服务，
各自占端口、各自吃显存 —— 8 GB 的卡上不要同时开。

### 为什么走 CLI 而不是 HTTP

Strata 的 HTTP 端口只说明「有东西在监听」，不说明模型能不能回答。启动、停止、
profile 存储和优雅关闭的握手都在 CLI 的 owner host 里；在这里重写一遍只会跟
装好的版本漂移。所以面板执行的是：

```powershell
strata runtime start   --profile qwen4-local --wait 180 --output json
strata runtime stop    --profile qwen4-local --output json
strata runtime restart --profile qwen4-local --wait 180 --output json
```

`runtime` 是**后台服务**形式：进程在控制台关掉后继续跑，由 `runtime stop` 收走。
普通的 `strata serve` 会跟着终端一起死，不适合按钮驱动。

### 原生网页调控

Strata 自带网页与 `/api/native/*` 调控面（模型、参数、基准、校准）就在 serve 端口上。
面板 Strata 页的「打开原生网页」按钮会调用 `POST /ollama-console/strata` 的
`open-ui`，用系统浏览器打开该地址；Strata 未运行时返回 409，不会空开一个页面。

### 前置条件

`runtime` 只认**已保存的 profile 名**，不认配置文件路径：

```powershell
strata profile create qwen4-local --from-config "D:\strata\strata-qwen4-35b-a3b-gsq-rco-iq3_xxs.json"
```

### 环境变量

| 变量 | 默认 | 作用 |
|---|---|---|
| `STRATA_HOME` | `D:\strata` | Strata 安装目录（找 `bin\strata.cmd`） |
| `STRATA_PROFILE_NAME` | `qwen4-local` | 要控制的 profile 名 |
| `STRATA_CONSOLE_PORT` | `8080` | 探测端口 |

### 「测试请求」按钮

它发的是**真实**的 `/v1/chat/completions`，不是 ping。因为「端口通」和「模型能回答」
是两件事，只有后者算部署成功。首次请求要读盘，十几秒是正常的。

### DSH provider

Strata 以 OpenAI 兼容接口暴露在 `http://127.0.0.1:8080/v1`，在 profile 的
`cordis.patch.yml` 里注册为 `strata` provider（见 `dsh-llm-pi-ai` 的 `providers` 段），
模型 id 是 `qwen4-35b-a3b-gsq-rco-iq3_xxs`，上下文 65536。

---

## 设计取舍 / Design trade-offs

试过三种方案，前两种都失败：
Three approaches; the first two failed:

| 方案 / Approach | 问题 / Problem |
|---|---|
| JSON 存储 + 网页编辑 | 提示词进 JSON 要转义，手改一次坏一次 |
| 纯文本 + 网页编辑 | 前端状态 bug（空覆盖、脏检查缺失），33KB 文本框卡 |
| **纯文本 + 只读预览 + 外部编辑** | ← 现在这个 / current |

关键决定是**去掉「网页里写文件」这条路**。没有第二个写入者，就没有写入失败的类别。

The key decision was **removing "write files from the web page" entirely.** With a single writer, whole classes of write failures disappear.

---

## 已验证环境 / Verified on

实际跑过并测出上面那些数字的机器：

| 项 | 值 |
|---|---|
| 系统 | Windows 11 家庭版 26300 |
| Ollama | 0.40.19 |
| GPU | RTX 4060 Laptop, 8188 MiB |
| CPU | Ryzen 7 8845H |
| 内存 | 32 GB |
| 模型 | `qwen3.5:4b` / Q4_K_M / 4.2B，`num_ctx=65536` |

**没验证过**：macOS、Linux、其他 DSH 版本、其他 Ollama 版本、非 NVIDIA 显卡。

`install.ps1` 是 PowerShell 脚本，调用 `notepad` 打开文件——Windows 专有。其他平台需要自己替换这两处。

The machine every number above came from. **Not verified**: macOS, Linux, other DSH versions, other Ollama versions, non-NVIDIA GPUs. `install.ps1` is PowerShell and shells out to `notepad`, so both are Windows-specific.

---

## 测试 / Tests

```powershell
node test/test-real.mjs      # 11 个 — 对生产文件的真实往返
node test/test-open.mjs      #  7 个 — 打开路由（含路径穿越防护）
node test/test-client.mjs    # 13 个 — 前端组件渲染
node test/test-store.mjs     # 29 个 — 文件读写
node test/test-apply.mjs     # 20 个 — 路由集成
node test/test-adapter.mjs   # 15 个 — 注入逻辑
node test/test-editor.mjs    # 11 个 — 编辑往返（新建/保存/重开）
```

共 106 个，全过。也可以用 
pm test 一次跑完。测试用的模型名是占位符，不需要真实存在。
106 total, all passing. Run them all with 
pm test. Model names in tests are placeholders and need not exist.

`test-real.mjs` 默认读 `<OllamaHome>\prompts\` 下第一个 `.txt`；也可用 `TEST_PROMPT_FILE` 指定。目录为空时优雅跳过。

`test-real.mjs` reads the first `.txt` under `<OllamaHome>\prompts\`, or the file named by `TEST_PROMPT_FILE`. It skips cleanly when the directory is empty.

---

## 已知环境坑 / Known environment pitfalls

- 工作区 `package.json` 有 `"type": "module"`，代理必须是 `.cjs` — the adapter must be `.cjs`
- Windows 不允许文件名带 `*`，通配用 `#model:` 写文件里
- `Invoke-WebRequest` 非交互 PowerShell 要加 `-UseBasicParsing`
- **中文 `.ps1` 必须带 UTF-8 BOM**，否则 PowerShell 5.1 按 GBK 读会解析失败
  **A `.ps1` with Chinese text needs a UTF-8 BOM**, or PowerShell 5.1 reads it as GBK and fails to parse
- `$pid` 是只读自动变量 — `$pid` is a read-only automatic variable
- `explorer.exe` 成功也常返回非零退出码

---

## License

[MIT](LICENSE)
