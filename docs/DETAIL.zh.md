# dsh-localmodel-manager

在 DSH 里管理本机 **Ollama** 与 **Strata** 两个本地运行时。点击侧边栏左下角的状态点打面板；状态点覆盖两个运行时，悬停会说明哪一个在跑（两个同时运行时会提示抢显存）。

## 面板标签

- **Ollama**：启动 / 停止服务、查看显存与已加载模型、选模型、写模型备注、切换思考模式。
  - DSH 的 Ollama provider 只需一个固定条目 `Ollama-model`；面板里选中的模型就是它实际路由到的模型，换模型不用改 DSH 配置。
  - Ollama 没启动时也能从磁盘清单先选好模型，点「启动」会加载所选模型；「设为当前」只改路由、不加载。
  - 「模型备注」为每个模型保存一行说明，只作展示，不会注入提示词。
- **Strata**：启动 / 停止 / 重启 Strata 后台服务、真实请求测试，并查看 profile 与端口状态。
- **模型数据**：Ollama 原生 `/api/show` 的 Modelfile、参数、Template、System、capabilities，以及最新 `serve` 日志末尾；提供 `create` / `copy` / `delete` / `pull` 的原生操作，删除需二次确认。
- **默认提示词**：按模型名匹配 `prompts/*.txt`，一行一个规则文件，改文本即生效；面板只读预览并可打开编辑器，不直接写文件。

## 使用前

1. 运行 `install.ps1` 部署 11435 适配代理（默认 `D:\Ollama`）。
2. 在 DSH 的 Ollama provider 里配置一个 `id: Ollama-model`，`baseURL` 指向 `http://127.0.0.1:11435/v1`。
3. 打开面板选择模型并启动；若未选择，`Ollama-model` 会返回 503 提示。

## 注意

- 所有服务只监听 `127.0.0.1`，Ollama 无鉴权，不要把端口暴露到局域网。
- 8 GB 显存下 Ollama 与 Strata 不要同时运行。
- 完整安装、环境变量、路由表与排查步骤见仓库 `README.md`。
