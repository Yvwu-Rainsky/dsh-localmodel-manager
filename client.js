window.__ModuleLoader__.load({
  id: '@local/dsh-localmodel-manager',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef } = React

    const API = '/ollama-console'

    // Shown in the panel footer so a stale browser bundle is obvious at a glance.
    const BUILD = 'v15-prompt-governance-2026-12-25'

    // The footer button and the overlay panel live in two different slots, so
    // they cannot share React state. This tiny bus is the whole coupling.
    const openers = new Set()
    function requestOpen() {
      for (const fn of openers) fn()
    }

    const styles = {
      overlay: {
        position: 'fixed', inset: 0, zIndex: 900,
        background: 'rgba(0,0,0,0.34)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      },
      card: {
        width: 430, maxWidth: 'calc(100vw - 32px)',
        // 固定高度：面板不随标签页内容长高/变矮，内容超出时由 body 内部滚动。
        height: 'min(680px, calc(100vh - 48px))',
        maxHeight: 'calc(100vh - 48px)',
        display: 'flex', flexDirection: 'column',
        background: 'var(--dsw-surface, #1f2430)',
        color: 'var(--dsw-text, #e8ecf3)',
        borderRadius: 12, padding: 18,
        border: '1px solid var(--dsw-border, rgba(255,255,255,0.12))',
        boxShadow: '0 24px 60px rgba(0,0,0,0.45)',
        fontSize: 13, lineHeight: 1.5,
        overflow: 'hidden',
      },
      header: {
        display: 'flex', alignItems: 'center',
        justifyContent: 'space-between', marginBottom: 14,
        flex: '0 0 auto',
      },
      title: { fontSize: 15, fontWeight: 600 },
      close: {
        border: 'none', background: 'transparent', color: 'inherit',
        fontSize: 18, cursor: 'pointer', padding: '0 4px', opacity: 0.6, lineHeight: 1,
      },
      row: {
        display: 'flex', justifyContent: 'space-between',
        alignItems: 'baseline', gap: 12, padding: '5px 0',
      },
      label: { opacity: 0.65 },
      pill: { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 },
      dot: (on) => ({
        width: 7, height: 7, borderRadius: '50%', flex: '0 0 auto',
        background: on ? '#3ecf8e' : '#e5534b',
        boxShadow: on ? '0 0 6px rgba(62,207,142,0.7)' : 'none',
      }),
      section: {
        marginTop: 12, paddingTop: 10,
        borderTop: '1px solid var(--dsw-border, rgba(255,255,255,0.1))',
      },
      actions: { display: 'flex', gap: 8, marginTop: 16 },
      btn: (primary) => ({
        padding: '7px 14px', borderRadius: 7, cursor: 'pointer',
        fontSize: 13, fontWeight: 500, flex: primary ? '1 1 auto' : '0 0 auto',
        border: '1px solid var(--dsw-border, rgba(255,255,255,0.18))',
        background: primary ? '#247bbf' : 'transparent',
        color: primary ? '#fff' : 'inherit',
      }),
      mono: { fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: 12 },
      log: {
        marginTop: 10, padding: 8, borderRadius: 6, maxHeight: 120,
        overflowY: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        background: 'var(--dsw-surface-sunken, rgba(0,0,0,0.28))',
        fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: 11,
        opacity: 0.85,
      },
      footBtn: {
        display: 'flex', alignItems: 'center', gap: 6,
        padding: '6px 10px', border: 'none', borderRadius: 6,
        background: 'transparent', color: 'inherit',
        cursor: 'pointer', fontSize: 12,
      },
      tabs: {
        display: 'flex', gap: 4, marginBottom: 12,
        borderBottom: '1px solid var(--dsw-border, rgba(255,255,255,0.1))',
        paddingBottom: 8,
        flex: '0 0 auto', flexWrap: 'wrap',
      },
      // 标签页内容区：固定高度由 card 决定，溢出用滚轮滚动。
      body: {
        flex: '1 1 auto', minHeight: 0, overflowY: 'auto',
        paddingRight: 4,
      },
      tab: (active) => ({
        padding: '5px 12px', borderRadius: 6, cursor: 'pointer',
        fontSize: 12, fontWeight: active ? 600 : 400,
        border: '1px solid transparent',
        background: active ? 'rgba(36,123,191,0.18)' : 'transparent',
        color: 'inherit', opacity: active ? 1 : 0.65,
      }),
      field: { marginBottom: 10 },
      fieldLabel: { opacity: 0.6, fontSize: 11, marginBottom: 4, display: 'block' },
      input: {
        width: '100%', boxSizing: 'border-box',
        padding: '6px 8px', borderRadius: 6,
        border: '1px solid var(--dsw-border, rgba(255,255,255,0.18))',
        background: 'var(--dsw-surface-sunken, rgba(0,0,0,0.28))',
        color: 'inherit', fontSize: 12,
        fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
      },
      textarea: {
        width: '100%', boxSizing: 'border-box',
        padding: '8px', borderRadius: 6, minHeight: 180, resize: 'vertical',
        border: '1px solid var(--dsw-border, rgba(255,255,255,0.18))',
        background: 'var(--dsw-surface-sunken, rgba(0,0,0,0.28))',
        color: 'inherit', fontSize: 12, lineHeight: 1.55,
        fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
      },
      select: {
        width: '100%', boxSizing: 'border-box',
        padding: '6px 8px', borderRadius: 6,
        border: '1px solid var(--dsw-border, rgba(255,255,255,0.18))',
        background: 'var(--dsw-surface-sunken, rgba(0,0,0,0.28))',
        color: 'inherit', fontSize: 12,
      },
      hint: { opacity: 0.5, fontSize: 11, marginTop: 4 },
      saved: { color: '#3ecf8e', fontSize: 11 },
      errorText: { color: '#e5534b', fontSize: 11, marginTop: 4, wordBreak: 'break-word' },
      ruleRow: {
        display: 'flex', alignItems: 'center', gap: 8,
        padding: '6px 8px', borderRadius: 6, marginBottom: 4,
        background: 'var(--dsw-surface-sunken, rgba(0,0,0,0.18))',
      },
      smallBtn: {
        padding: '3px 8px', borderRadius: 5, cursor: 'pointer', fontSize: 11,
        border: '1px solid var(--dsw-border, rgba(255,255,255,0.18))',
        background: 'transparent', color: 'inherit',
      },
    }

    function fmtMiB(value) {
      if (typeof value !== 'number') return '—'
      return `${value.toLocaleString()} MiB`
    }

    function fmtSize(bytes) {
      if (!bytes) return ''
      return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
    }

    /** Parse a JSON route response, surfacing HTTP failures as a readable error. */
    async function readJson(response, what) {
      const text = await response.text()
      if (!response.ok) {
        // The host returns plain `unauthorized` / `not found` for non-JSON failures.
        let detail = text.trim()
        try {
          const parsed = JSON.parse(text)
          if (parsed && typeof parsed.error === 'string') detail = parsed.error
        } catch {
          /* keep the raw text */
        }
        throw new Error(`${what}失败 (HTTP ${response.status})${detail ? ': ' + detail.slice(0, 200) : ''}`)
      }
      try {
        return JSON.parse(text)
      } catch {
        throw new Error(`${what}失败: 服务器返回的不是 JSON`)
      }
    }

    /**
     * fetch with a deadline. Without one a stalled request leaves the panel
     * stuck on "启动中…" until the browser gives up minutes later, which reads
     * as a hang rather than an error.
     */
    async function fetchTimed(url, options = {}, timeoutMs = 15000) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        return await fetch(url, { ...options, signal: controller.signal })
      } catch (error) {
        if (error && error.name === 'AbortError') {
          throw new Error(`请求超时（${Math.round(timeoutMs / 1000)} 秒）`)
        }
        throw new Error(error && error.message ? error.message : '网络请求失败')
      } finally {
        clearTimeout(timer)
      }
    }

    async function fetchStatus() {
      const response = await fetchTimed(`${API}/status`, { cache: 'no-store' }, 10000)
      return readJson(response, '读取状态')
    }

    async function fetchPrompts() {
      const response = await fetchTimed(`${API}/prompts`, { cache: 'no-store' }, 10000)
      return readJson(response, '读取提示词')
    }

    /**
     * Set the thinking switch. It rides the prompts route as action:'thinking'
     * because both settings live in the same directory the adapter reads, and
     * one route keeps the host's surface small.
     */
    async function postThinking(mode) {
      const response = await fetchTimed(`${API}/prompts`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'thinking', mode }),
      }, 15000)
      return readJson(response, '设置思考模式')
    }

    /** Swap VRAM to one model; the host evicts the others first. */
    async function postSelectModel(name) {
      const response = await fetchTimed(`${API}/models`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      }, 180000)
      return readJson(response, '切换模型')
    }

    /** Save or clear one model's note (stored in prompts/model-notes.json). */
    async function postModelNote(model, note) {
      return postPrompts({ action: 'note', model, note })
    }

    /** Point the single DSH model entry at this model without loading it. */
    async function postActivateModel(model) {
      return postPrompts({ action: 'activate', model })
    }

    /**
     * Drive the Strata runtime. These wait for the real outcome — starting loads
     * a 38 GB model and stopping drains it — so the deadline is minutes, not the
     * 15 s the Ollama buttons use.
     */
    async function postStrata(action, extra = {}, timeoutMs = 260000) {
      const response = await fetchTimed(`${API}/strata`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, ...extra }),
      }, timeoutMs)
      return readJson(response, `Strata ${action}`)
    }

    /**
     * One rule per request. The host writes <model>.txt verbatim, so prompt text
     * never goes through JSON escaping on disk.
     */
    async function postPrompts(payload) {
      const response = await fetchTimed(`${API}/prompts`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }, 15000)
      return readJson(response, '保存提示词')
    }

    async function savePrompts(rule) {
      return postPrompts({ action: 'save', model: rule.model, prompt: rule.prompt })
    }

    async function deletePrompts(model) {
      return postPrompts({ action: 'delete', model })
    }

    async function togglePrompts(enabled) {
      return postPrompts({ action: 'toggle', enabled })
    }

    /** Move an orphan rule's file into prompts-archive (recoverable). */
    async function archivePrompts(model, file) {
      return postPrompts({ action: 'archive', model, file })
    }

    /** Ask the host to open a rule's .txt in the OS editor (or reveal the folder). */
    async function openPrompts(model, file) {
      const response = await fetchTimed(`${API}/open`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(file ? { file } : model ? { model } : { target: 'dir' }),
      }, 15000)
      return readJson(response, '打开文件')
    }

    /** Read one model's native /api/show record plus the serve log tail. */
    async function fetchModelInfo(name) {
      const query = name ? `?name=${encodeURIComponent(name)}` : ''
      const response = await fetchTimed(`${API}/model-info${query}`, { cache: 'no-store' }, 30000)
      return readJson(response, '读取模型数据')
    }

    /** copy / create / delete / pull — thin pass-throughs to Ollama's API. */
    async function postModelEdit(payload) {
      const response = await fetchTimed(`${API}/model-edit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }, 120000)
      return readJson(response, '模型操作')
    }

    /**
     * Prompt tab: read-only preview plus an "open in editor" entry per rule.
     *
     * Editing happens in the OS text editor against the .txt file itself. That
     * removes the whole class of bugs this panel had (stale draft, empty overwrite,
     * LOST content, JSON escaping) — the file is the single source of truth.
     */
    function PromptsTab({ onNotice }) {
      const [doc, setDoc] = useState(null)
      const [selected, setSelected] = useState('')
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const mounted = useRef(true)

      useEffect(() => {
        mounted.current = true
        return () => {
          // NOT setting mounted.current = false: StrictMode's mount -> unmount
          // -> mount leaves it false, which then swallows every later
          // setError/setBusy and strands the editor buttons on "打开中…".
        }
      }, [])

      const load = useCallback(async (keepSelection = true) => {
        try {
          const data = await fetchPrompts()
          if (!mounted.current) return
          setDoc(data)
          setError(data.error || '')
          const rules = data.rules || []
          setSelected(prev => {
            if (keepSelection && rules.some(r => r.model === prev)) return prev
            return rules.length ? rules[0].model : ''
          })
        } catch (e) {
          if (mounted.current) setError(e instanceof Error ? e.message : String(e))
        }
      }, [])

      useEffect(() => { load(false) }, [load])

      // Refresh whenever the tab regains focus: the user just edited a file.
      useEffect(() => {
        const onFocus = () => { load(true) }
        window.addEventListener('focus', onFocus)
        return () => window.removeEventListener('focus', onFocus)
      }, [load])

      const openFile = useCallback(async (model, file) => {
        const key = file || model || 'dir'
        setBusy(`open:${key}`)
        setError('')
        setNotice('')
        try {
          const result = await openPrompts(model, file)
          if (!mounted.current) return
          setNotice(file
            ? `已用编辑器打开 ${file} — 改完保存，回来点「刷新」`
            : '已打开提示词目录')
          if (onNotice) onNotice(result.output || '')
        } catch (e) {
          if (mounted.current) setError(e instanceof Error ? e.message : String(e))
        } finally {
          setBusy('')
        }
      }, [onNotice])

      const toggleEnabled = useCallback(async () => {
        if (!doc) return
        setBusy('toggle')
        setError('')
        try {
          const result = await togglePrompts(!doc.enabled)
          if (!mounted.current) return
          setDoc(result)
          setNotice(`注入已${result.enabled ? '启用' : '停用'}`)
        } catch (e) {
          if (mounted.current) setError(e instanceof Error ? e.message : String(e))
        } finally {
          setBusy('')
        }
      }, [doc])

      const archiveRule = useCallback(async (rule) => {
        if (!rule) return
        if (typeof window !== 'undefined' && typeof window.confirm === 'function'
          && !window.confirm(`把 ${rule.file || rule.model} 移入 prompts-archive？`)) return
        setBusy(`archive:${rule.model}`)
        setError('')
        setNotice('')
        try {
          const result = await archivePrompts(rule.model, rule.file)
          if (!mounted.current) return
          setDoc(result)
          setNotice(`已归档 ${rule.file || rule.model} 到 prompts-archive`)
        } catch (e) {
          if (mounted.current) setError(e instanceof Error ? e.message : String(e))
        } finally {
          if (mounted.current) setBusy('')
        }
      }, [])

      if (!doc) {
        return h('div', { style: { opacity: 0.6, fontSize: 12, padding: '10px 0' } }, '加载中…')
      }

      const rules = doc.rules || []
      const current = rules.find(r => r.model === selected) || null
      const text = current ? (current.prompt || '') : ''
      const PREVIEW_CHARS = 1500
      const preview = text.length > PREVIEW_CHARS
        ? text.slice(0, PREVIEW_CHARS) + `\n\n… 后面还有 ${text.length - PREVIEW_CHARS} 字，用编辑器打开看全文`
        : text

      return h('div', null,
        // ── 顶部按钮 ────────────────────────────────────────────────────
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' } },
          h('button', {
            type: 'button',
            style: { ...styles.smallBtn, color: doc.enabled ? '#3ecf8e' : '#e5534b' },
            disabled: Boolean(busy), onClick: toggleEnabled,
            title: '总开关：关闭后所有模型都不注入',
          }, `注入${doc.enabled ? '已启用' : '已停用'}`),
          h('span', { style: { flex: '1 1 auto' } }),
          h('button', {
            type: 'button', style: styles.smallBtn,
            disabled: Boolean(busy), onClick: () => openFile(null),
          }, busy === 'open:dir' ? '打开中…' : '打开目录'),
          h('button', {
            type: 'button', style: styles.smallBtn,
            disabled: Boolean(busy), onClick: () => load(true),
          }, '刷新'),
        ),

        // ── 规则列表 ────────────────────────────────────────────────────
        rules.some(r => r.orphan)
          ? h('div', {
              style: {
                ...styles.hint, marginBottom: 8, padding: '6px 8px', borderRadius: 6,
                background: 'rgba(229,83,75,0.12)', border: '1px solid rgba(229,83,75,0.35)',
                color: '#e5a3a0',
              },
            }, `有 ${rules.filter(r => r.orphan).length} 条规则对应的模型未安装（已标红，可归档到 prompts-archive）`)
          : null,
        rules.length === 0
          ? h('div', { style: { opacity: 0.55, fontSize: 12, padding: '10px 0', lineHeight: 1.7 } },
              '目录里还没有 .txt 文件。',
              h('br'),
              `在 ${doc.dir || 'D:\\Ollama\\prompts'} 新建一个 <模型名>.txt，内容就是提示词。`)
          : h('div', { style: { marginBottom: 12 } }, rules.map(r =>
              h('div', {
                key: r.model,
                onClick: () => { setSelected(r.model); setNotice(''); setError('') },
                style: {
                  ...styles.ruleRow,
                  cursor: 'pointer',
                  ...(r.orphan
                    ? { border: '1px solid rgba(229,83,75,0.45)', background: 'rgba(229,83,75,0.08)' }
                    : {}),
                  outline: r.model === selected ? '1px solid rgba(36,123,191,0.85)' : 'none',
                },
              },
                h('span', { style: { ...styles.mono, flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis' } }, r.model),
                r.orphan
                  ? h('span', { style: { fontSize: 10, flex: '0 0 auto', color: '#e5534b', fontWeight: 600 } }, '无对应模型')
                  : null,
                r.warning
                  ? h('span', {
                      style: { fontSize: 10, flex: '0 0 auto', color: '#e5a3a0' },
                      title: r.warning,
                    }, '!')
                  : null,
                h('span', { style: { opacity: 0.5, fontSize: 11, flex: '0 0 auto' } },
                  `${r.bytes ?? (r.prompt || '').length} 字节`),
                h('button', {
                  type: 'button',
                  style: { ...styles.smallBtn, flex: '0 0 auto' },
                  disabled: Boolean(busy),
                  onClick: e => { e.stopPropagation(); openFile(r.model, r.file) },
                }, busy === `open:${r.model}` ? '打开中…' : '编辑'),
                r.orphan
                  ? h('button', {
                      type: 'button',
                      style: { ...styles.smallBtn, flex: '0 0 auto' },
                      disabled: Boolean(busy),
                      onClick: e => { e.stopPropagation(); archiveRule(r) },
                    }, busy === `archive:${r.model}` ? '归档中…' : '归档')
                  : null,
              ))),

        // ── 预览 ────────────────────────────────────────────────────────
        current
          ? h('div', null,
              h('div', {
                style: {
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '6px 8px', borderRadius: 6, marginBottom: 10,
                  background: 'var(--dsw-surface-sunken, rgba(0,0,0,0.18))',
                },
              },
                h('span', { style: { ...styles.label, flex: '0 0 auto' } }, '注入位置'),
                h('span', { style: { ...styles.hint, flex: '1 1 auto', marginTop: 0, opacity: 0.55 } },
                  '固定：我们的提示词在前，DSH 原有 system 在后'),
              ),

              h('div', { style: styles.field },
                h('span', { style: styles.fieldLabel },
                  `${current.model} — 预览（只读，共 ${text.length} 字）`),
                h('textarea', {
                  style: { ...styles.textarea, minHeight: 240, opacity: 0.92 },
                  value: preview,
                  readOnly: true,
                  onFocus: e => e.target.select(),
                }),
              ),

              h('div', { style: { ...styles.hint, lineHeight: 1.8 } },
                '正文就在文件里，点下面的「编辑文件」打开它。'),
              current.warning
                ? h('div', { style: styles.errorText }, `注意：${current.warning}`)
                : null,

              h('div', { style: { ...styles.actions, marginTop: 10 } },
                h('button', {
                  type: 'button', style: styles.btn(true),
                  disabled: Boolean(busy),
                  onClick: () => openFile(current.model, current.file),
                }, busy === `open:${current.file}` ? '打开中…' : '编辑文件'),
                h('button', {
                  type: 'button', style: styles.btn(false),
                  disabled: Boolean(busy),
                  onClick: () => load(true),
                }, '刷新'),
              ),
            )
          : h('div', { style: { opacity: 0.6, fontSize: 12, padding: '8px 0' } },
              '选中一条规则查看预览。'),

        error ? h('div', { style: styles.errorText }, error) : null,
        notice ? h('div', { style: { ...styles.saved, marginTop: 8 } }, notice) : null,

        h('div', { style: { ...styles.hint, marginTop: 12 } },
          doc.dir ? `${doc.dir} · ${rules.length} 条规则 · ${BUILD}` : BUILD),
      )
    }


    /**
     * Is Strata up, judged from one `strata` status object?
     *
     * Two signals, because neither is enough alone: `up` is a TCP probe of the
     * serve port, and `state` is the CLI's own word. A cold 38 GB load answers
     * neither for the first half minute, then opens the port before the model
     * can generate, so a "starting" state must read as running rather than dead.
     */
    const STRATA_UP_STATES = new Set(['ready', 'running', 'starting'])
    function strataRunning(strata) {
      if (!strata) return false
      if (strata.up) return true
      return STRATA_UP_STATES.has(strata.state)
    }

    /**
     * Which local runtime is serving, from one /status payload.
     *
     * The footer dot answers "can I talk to a local model right now", so it has
     * to cover Strata as well as Ollama. On this machine the two share one GPU
     * and never run together — Strata is the one in use — so watching Ollama
     * alone left the dot red while Strata was answering requests.
     */
    function runtimeSummary(status) {
      const ollama = Boolean(status?.ollama?.up || status?.adapter?.up)
      const strata = strataRunning(status?.strata)
      return { ollama, strata, any: ollama || strata }
    }

    /** Name what is up, so a green dot says which runtime is holding the GPU. */
    function runtimeTitle({ ollama, strata }) {
      const up = [ollama ? 'Ollama' : null, strata ? 'Strata' : null].filter(Boolean)
      if (up.length === 0) return '本地模型控制台 — 全部已停止'
      if (up.length === 2) return '本地模型控制台 — Ollama 与 Strata 都在运行（会抢显存）'
      return `本地模型控制台 — ${up[0]} 运行中`
    }

    /** Footer trigger: a status dot plus a label, polling gently for the dot. */
    function FooterButton() {
      const [summary, setSummary] = useState({ ollama: false, strata: false, any: false })
      useEffect(() => {
        let alive = true
        const tick = async () => {
          try {
            const data = await fetchStatus()
            if (alive) setSummary(runtimeSummary(data))
          } catch {
            if (alive) setSummary({ ollama: false, strata: false, any: false })
          }
        }
        tick()
        const timer = setInterval(tick, 15000)
        return () => { alive = false; clearInterval(timer) }
      }, [])
      return h('button', {
        type: 'button',
        title: runtimeTitle(summary),
        onClick: requestOpen,
        style: styles.footBtn,
      },
        h('span', { style: styles.dot(summary.any) }),
        h('span', null, '本地模型'),
      )
    }

    /**
     * Strata tab: the second local runtime.
     *
     * Strata serves one big model at a fixed port under an owner host, so this
     * is a start/stop/restart panel rather than a model picker. The probe button
     * exists because "the port answers" and "the model answers" are different
     * claims, and only the second one means the deployment works.
     */
    function StrataTab({ status, refresh }) {
      const [busy, setBusy] = useState('')
      const [log, setLog] = useState('')
      const [probe, setProbe] = useState(null)
      const mounted = useRef(true)

      useEffect(() => {
        mounted.current = true
        return () => { mounted.current = false }
      }, [])

      const strata = status?.strata
      const state = strata?.state || 'unknown'
      const up = Boolean(strata?.up)
      // The CLI's own word is the authority; `up` only says a socket accepted.
      const running = strataRunning(strata)

      const run = useCallback(async (action) => {
        setBusy(action)
        setLog(action === 'start'
          ? '正在启动 Strata：加载 38 GB 模型，通常需要 30–60 秒…'
          : action === 'stop'
            ? '正在停止 Strata：会先排空进行中的请求…'
            : '正在重启 Strata…')
        try {
          const result = await postStrata(action)
          if (!mounted.current) return
          if (result.ok === false) {
            setLog(`失败：${result.error || '未知原因'}`)
          } else {
            setLog(action === 'stop'
              ? '已停止'
              : `就绪 · ${result.readiness || result.state || 'ready'}${result.apiUrl ? ` · ${result.apiUrl}` : ''}`)
          }
        } catch (error) {
          if (mounted.current) setLog(`失败：${error && error.message ? error.message : error}`)
        } finally {
          if (mounted.current) setBusy('')
          if (typeof refresh === 'function') setTimeout(() => { void refresh() }, 800)
        }
      }, [refresh])

      const runProbe = useCallback(async () => {
        setBusy('probe')
        setLog('正在发送真实请求，首次会读盘，可能需要十几秒…')
        setProbe(null)
        try {
          const result = await postStrata('probe', {}, 200000)
          if (!mounted.current) return
          setProbe(result)
          setLog(`真实请求成功：${result.seconds ? result.seconds.toFixed(1) : '?'} 秒`)
        } catch (error) {
          if (mounted.current) setLog(`请求失败：${error && error.message ? error.message : error}`)
        } finally {
          if (mounted.current) setBusy('')
        }
      }, [])

      const openWebUi = useCallback(async () => {
        setBusy('open-ui')
        setLog('正在打开 Strata 原生网页…')
        try {
          const result = await postStrata('open-ui', {}, 30000)
          if (!mounted.current) return
          if (result.ok === false) {
            setLog(`打开失败：${result.error || '未知原因'}`)
          } else {
            setLog(`已打开原生网页：${result.url || strata?.webUrl || 'http://127.0.0.1:8080'}`)
          }
        } catch (error) {
          if (mounted.current) setLog(`打开失败：${error && error.message ? error.message : error}`)
        } finally {
          if (mounted.current) setBusy('')
        }
      }, [strata])

      if (!strata) {
        return h('div', { style: { opacity: 0.6, fontSize: 12, padding: '10px 0' } }, '加载中…')
      }

      return h('div', null,
        h('div', { style: styles.row },
          h('span', { style: styles.label }, `Strata 服务 (${strata.port})`),
          h('span', { style: styles.pill },
            // Green while the CLI says starting, not only once the port opens:
            // a 38 GB load leaves the socket closed for the first half minute,
            // and a red dot during a healthy start reads as a failure.
            h('span', { style: styles.dot(up || running) }),
            h('span', null, up ? '端口有响应' : running ? `${state}（端口未开）` : '未监听'),
          ),
        ),
        h('div', { style: styles.row },
          h('span', { style: styles.label }, '运行时状态'),
          h('span', { style: styles.mono }, state),
        ),
        strata.modelState
          ? h('div', { style: styles.row },
              h('span', { style: styles.label }, '模型'),
              h('span', { style: styles.mono }, strata.modelState),
            )
          : null,
        strata.apiUrl
          ? h('div', { style: styles.row },
              h('span', { style: styles.label }, 'API'),
              h('span', { style: styles.mono }, `${strata.apiUrl}/v1`),
            )
          : null,
        strata.webUrl
          ? h('div', { style: styles.row },
              h('span', { style: styles.label }, '原生网页'),
              h('span', { style: styles.mono }, strata.webUrl),
            )
          : null,
        h('div', { style: styles.row },
          h('span', { style: styles.label }, 'Profile'),
          h('span', { style: styles.mono }, strata.profile),
        ),

        strata.error
          ? h('div', { style: styles.errorText }, `读取状态失败：${strata.error}`)
          : null,
        strata.available === false
          ? h('div', { style: styles.errorText }, `找不到 ${strata.cmd}`)
          : null,

        h('div', { style: { ...styles.hint, marginTop: 10, lineHeight: 1.7 } },
          'Strata 由 `strata runtime` 作为后台服务管理，控制台负责启停；模型与上下文写在 profile 里，更细的模型、参数、基准与校准调控在 Strata 原生网页里。'),

        log ? h('div', { style: styles.log }, log) : null,

        probe
          ? h('div', { style: styles.section },
              h('div', { style: { ...styles.label, marginBottom: 6 } }, '真实请求结果'),
              h('div', { style: { ...styles.mono, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 12 } },
                (probe.content || probe.reasoning || '(空)').slice(0, 500)),
              probe.timings
                ? h('div', { style: { ...styles.hint, marginTop: 6 } },
                    `decode ${probe.timings.predicted_per_second ? probe.timings.predicted_per_second.toFixed(1) : '?'} tok/s · ` +
                    `prompt ${probe.timings.prompt_per_second ? probe.timings.prompt_per_second.toFixed(1) : '?'} tok/s`)
                : null,
            )
          : null,

        h('div', { style: styles.actions },
          h('button', {
            type: 'button', style: styles.btn(true),
            disabled: Boolean(busy) || running, onClick: () => run('start'),
          }, busy === 'start' ? '启动中…' : '启动 Strata'),
          h('button', {
            type: 'button', style: styles.btn(false),
            disabled: Boolean(busy) || !running, onClick: () => run('stop'),
          }, busy === 'stop' ? '停止中…' : '停止'),
          h('button', {
            type: 'button', style: styles.btn(false),
            disabled: Boolean(busy) || !running, onClick: () => run('restart'),
          }, busy === 'restart' ? '重启中…' : '重启'),
          h('button', {
            type: 'button', style: styles.btn(false),
            disabled: Boolean(busy) || !up, onClick: runProbe,
          }, busy === 'probe' ? '请求中…' : '测试请求'),
          h('button', {
            type: 'button', style: styles.btn(false),
            disabled: Boolean(busy) || !up, onClick: openWebUi,
            title: '在浏览器打开 Strata 自带网页，模型/参数/基准/校准都在那里',
          }, busy === 'open-ui' ? '打开中…' : '打开原生网页'),
        ),
      )
    }

    /**
     * Native model data tab: Ollama's own /api/show record plus the debugging
     * actions (`ollama show` / `copy` / `create` / `delete` / `pull`) and the
     * newest serve log. Read-only by default; every mutation asks first.
     */
    function ModelDataTab({ status, refresh }) {
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [info, setInfo] = useState(null)
      const [log, setLog] = useState(null)
      const [paths, setPaths] = useState(null)
      const [chosen, setChosen] = useState('')
      const [modelfile, setModelfile] = useState('')
      const [editMode, setEditMode] = useState('create')
      const [target, setTarget] = useState('')
      const [source, setSource] = useState('')
      const [systemPrompt, setSystemPrompt] = useState('')
      const [params, setParams] = useState('')
      const [pullName, setPullName] = useState('')
      const mounted = useRef(true)

      useEffect(() => {
        mounted.current = true
        return () => { mounted.current = false }
      }, [])

      const installed = Array.isArray(status?.installed) ? status.installed : []
      const selected = chosen || status?.activeModel || (installed[0] && installed[0].name) || ''

      const loadInfo = useCallback(async (name) => {
        if (!name) {
          setInfo(null)
          return
        }
        setBusy('info')
        setError('')
        try {
          const result = await fetchModelInfo(name)
          if (!mounted.current) return
          setInfo(result.info || null)
          setLog(result.log || null)
          setPaths(result.paths || null)
          setModelfile(result.info?.modelfile || '')
        } catch (e) {
          if (mounted.current) {
            setError(e instanceof Error ? e.message : String(e))
            setInfo(null)
          }
        } finally {
          if (mounted.current) setBusy('')
        }
      }, [])

      useEffect(() => {
        if (selected) loadInfo(selected)
      }, [selected, loadInfo])

      const run = useCallback(async (label, payload, okText) => {
        setBusy(label)
        setError('')
        setNotice('')
        try {
          await postModelEdit(payload)
          if (!mounted.current) return
          setNotice(okText)
          if (typeof refresh === 'function') setTimeout(() => { void refresh() }, 500)
          if (payload.action !== 'pull' && payload.action !== 'delete') loadInfo(selected)
        } catch (e) {
          if (mounted.current) setError(e instanceof Error ? e.message : String(e))
        } finally {
          if (mounted.current) setBusy('')
        }
      }, [refresh, loadInfo, selected])

      const copyModel = useCallback(async () => {
        if (!source.trim() || !target.trim()) return
        await run('copy', { action: 'copy', source: source.trim(), destination: target.trim() },
          `已复制 ${source.trim()} → ${target.trim()}`)
      }, [source, target, run])

      const createModel = useCallback(async () => {
        if (!target.trim() || !source.trim()) return
        let parsed = null
        if (params.trim()) {
          try {
            parsed = JSON.parse(params)
          } catch (e) {
            setError('参数必须是 JSON 对象，例如 {"temperature":0.7,"num_ctx":98304}')
            return
          }
        }
        await run('create', {
          action: 'create',
          model: target.trim(),
          from: source.trim(),
          system: systemPrompt,
          parameters: parsed || undefined,
        }, `已创建 ${target.trim()}`)
      }, [target, source, systemPrompt, params, run])

      const deleteModel = useCallback(async () => {
        if (!selected) return
        if (typeof window !== 'undefined' && typeof window.confirm === 'function'
          && !window.confirm(`删除模型 ${selected}？此操作不可撤销。`)) return
        await run('delete', { action: 'delete', name: selected }, `已删除 ${selected}`)
      }, [selected, run])

      const pullModel = useCallback(async () => {
        if (!pullName.trim()) return
        await run('pull', { action: 'pull', name: pullName.trim() }, `已拉取 ${pullName.trim()}`)
      }, [pullName, run])

      const capabilities = Array.isArray(info?.capabilities) ? info.capabilities : []
      const parameterRows = info?.parameters && typeof info.parameters === 'object'
        ? Object.entries(info.parameters)
        : []

      return h('div', null,
        h('div', { style: { ...styles.label, marginBottom: 6 } }, '模型'),
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
          h('select', {
            style: { ...styles.select, flex: '1 1 auto' },
            value: selected,
            disabled: Boolean(busy),
            onChange: e => { setChosen(e.target.value); setNotice('') },
          },
            installed.length === 0
              ? h('option', { value: '' }, '（没有模型）')
              : installed.map(model => h('option', { key: model.name, value: model.name }, model.name)),
          ),
          h('button', {
            type: 'button', style: styles.smallBtn,
            disabled: Boolean(busy) || !selected, onClick: () => loadInfo(selected),
          }, busy === 'info' ? '读取中…' : '读取 /api/show'),
        ),
        h('div', { style: styles.hint }, '数据来自 Ollama 原生 /api/show，等同 `ollama show <模型>`'),

        info
          ? h('div', { style: { marginTop: 10 } },
              h('div', { style: styles.row },
                h('span', { style: styles.label }, '能力'),
                h('span', { style: styles.mono }, capabilities.length ? capabilities.join(', ') : '—'),
              ),
              h('div', { style: styles.row },
                h('span', { style: styles.label }, '参数'),
                h('span', { style: styles.mono },
                  parameterRows.length
                    ? parameterRows.map(([k, v]) => `${k}=${v}`).join(' · ')
                    : '—'),
              ),
              h('div', { style: styles.row },
                h('span', { style: styles.label }, '家族'),
                h('span', { style: styles.mono },
                  [info.details?.family, info.details?.parameter_size, info.details?.quantization_level]
                    .filter(Boolean).join(' · ') || '—'),
              ),
              h('div', { style: styles.field, marginTop: 8 },
                h('span', { style: styles.fieldLabel }, 'Modelfile（只读，原生数据）'),
                h('textarea', {
                  style: { ...styles.textarea, minHeight: 110, fontSize: 11 },
                  value: modelfile,
                  readOnly: true,
                }),
              ),
              info.system
                ? h('div', { style: styles.field },
                    h('span', { style: styles.fieldLabel }, 'System（模型自带）'),
                    h('textarea', {
                      style: { ...styles.textarea, minHeight: 60, fontSize: 11 },
                      value: info.system,
                      readOnly: true,
                    }),
                  )
                : null,
              info.template
                ? h('div', { style: styles.field },
                    h('span', { style: styles.fieldLabel }, 'Template'),
                    h('textarea', {
                      style: { ...styles.textarea, minHeight: 50, fontSize: 11 },
                      value: info.template,
                      readOnly: true,
                    }),
                  )
                : null,
            )
          : h('div', { style: { ...styles.hint, marginTop: 10 } },
              selected ? '点「读取 /api/show」查看该模型的原生数据。' : '先选一个模型。'),

        // ── 调试动作 ────────────────────────────────────────────────────────
        h('div', { style: styles.section },
          h('div', { style: { ...styles.label, marginBottom: 6 } }, '原生调试 / 修改模型数据'),
          h('div', { style: { display: 'flex', gap: 6, marginBottom: 8 } },
            [
              ['create', '新建（create）'],
              ['copy', '复制（copy）'],
              ['delete', '删除（delete）'],
              ['pull', '拉取（pull）'],
            ].map(([key, label]) => h('button', {
              key,
              type: 'button',
              style: {
                ...styles.smallBtn,
                ...(editMode === key
                  ? { background: 'rgba(36,123,191,0.28)', borderColor: 'rgba(36,123,191,0.9)', fontWeight: 600 }
                  : {}),
              },
              onClick: () => { setEditMode(key); setNotice(''); setError('') },
            }, label)),
          ),

          editMode === 'create'
            ? h('div', null,
                h('div', { style: styles.field },
                  h('span', { style: styles.fieldLabel }, '新模型名'),
                  h('input', { style: styles.input, value: target, onChange: e => setTarget(e.target.value), placeholder: '例如 qwen35-4b-mytuned' }),
                ),
                h('div', { style: styles.field },
                  h('span', { style: styles.fieldLabel }, '源模型（FROM）'),
                  h('input', { style: styles.input, value: source, onChange: e => setSource(e.target.value), placeholder: selected || 'qwen3.5:4b-q4_K_M_96k' }),
                ),
                h('div', { style: styles.field },
                  h('span', { style: styles.fieldLabel }, 'System（可选）'),
                  h('textarea', { style: { ...styles.textarea, minHeight: 70 }, value: systemPrompt, onChange: e => setSystemPrompt(e.target.value) }),
                ),
                h('div', { style: styles.field },
                  h('span', { style: styles.fieldLabel }, '参数 JSON（可选）'),
                  h('input', { style: styles.input, value: params, onChange: e => setParams(e.target.value), placeholder: '{"temperature":0.7,"num_ctx":98304}' }),
                ),
                h('button', {
                  type: 'button', style: styles.btn(true),
                  disabled: Boolean(busy) || !target.trim() || !source.trim(),
                  onClick: createModel,
                }, busy === 'create' ? '创建中…' : '创建模型'),
              )
            : null,

          editMode === 'copy'
            ? h('div', null,
                h('div', { style: styles.field },
                  h('span', { style: styles.fieldLabel }, '源模型'),
                  h('input', { style: styles.input, value: source, onChange: e => setSource(e.target.value), placeholder: selected || '源模型名' }),
                ),
                h('div', { style: styles.field },
                  h('span', { style: styles.fieldLabel }, '新模型名'),
                  h('input', { style: styles.input, value: target, onChange: e => setTarget(e.target.value), placeholder: '例如 my-copy' }),
                ),
                h('button', {
                  type: 'button', style: styles.btn(true),
                  disabled: Boolean(busy) || !source.trim() || !target.trim(),
                  onClick: copyModel,
                }, busy === 'copy' ? '复制中…' : '复制模型'),
              )
            : null,

          editMode === 'delete'
            ? h('div', null,
                h('div', { style: styles.hint, marginBottom: 8 },
                  `将删除：${selected || '（未选）'}。删除不可撤销。`),
                h('button', {
                  type: 'button', style: styles.btn(false),
                  disabled: Boolean(busy) || !selected,
                  onClick: deleteModel,
                }, busy === 'delete' ? '删除中…' : '删除所选模型'),
              )
            : null,

          editMode === 'pull'
            ? h('div', null,
                h('div', { style: styles.field },
                  h('span', { style: styles.fieldLabel }, '模型名（registry/name:tag）'),
                  h('input', { style: styles.input, value: pullName, onChange: e => setPullName(e.target.value), placeholder: '例如 qwen3.5:4b' }),
                ),
                h('button', {
                  type: 'button', style: styles.btn(true),
                  disabled: Boolean(busy) || !pullName.trim(),
                  onClick: pullModel,
                }, busy === 'pull' ? '拉取中…' : '拉取模型'),
              )
            : null,
        ),

        // ── 日志与路径 ──────────────────────────────────────────────────────
        h('div', { style: styles.section },
          h('div', { style: { ...styles.label, marginBottom: 6 } }, '调试信息'),
          paths
            ? h('div', { style: styles.hint },
                `Ollama: ${paths.home} · 模型: ${paths.models} · 日志: ${paths.logs}`)
            : null,
          log && log.tail
            ? h('textarea', {
                style: { ...styles.textarea, minHeight: 100, fontSize: 11, marginTop: 6 },
                value: log.tail,
                readOnly: true,
              })
            : h('div', { style: styles.hint }, log?.error || '没有可显示的日志'),
        ),

        error ? h('div', { style: styles.errorText }, error) : null,
        notice ? h('div', { style: { ...styles.saved, marginTop: 8 } }, notice) : null,
        h('div', { style: { ...styles.hint, marginTop: 10 } }, BUILD),
      )
    }

    /** Overlay panel: health, VRAM, resident models, prompt injection, controls. */
    function Panel() {
      const [open, setOpen] = useState(false)
      const [tab, setTab] = useState('status')
      const [status, setStatus] = useState(null)
      const [busy, setBusy] = useState('')
      const [log, setLog] = useState('')
      const [notice, setNotice] = useState('')
      // Which model the picker points at. Kept separate from `status` so a poll
      // landing mid-selection cannot yank the user's choice back.
      const [picked, setPicked] = useState('')
      const [swapping, setSwapping] = useState(false)
      // Note draft for the picked model; reloaded from status when the pick changes.
      const [noteDraft, setNoteDraft] = useState('')
      // The model whose saved note was last loaded into the box. Without this
      // guard every 5 s poll replaces the draft with the stored value and wipes
      // whatever the user is still typing.
      const noteLoadedFor = useRef('')
      // Optimistic local copy of the thinking switch; the poll refreshes it, but
      // clicking a button must flip the highlight immediately, not 5 s later.
      const [thinking, setThinking] = useState('auto')
      const mounted = useRef(true)
      const polling = useRef(false)

      useEffect(() => {
        mounted.current = true
        const register = () => setOpen(true)
        openers.add(register)
        return () => {
          openers.delete(register)
          // Do NOT set mounted.current = false here. Under StrictMode React runs
          // mount -> unmount -> mount, and the unmount cleanup would leave it
          // false forever, silently blocking every setStatus/setLog afterwards.
        }
      }, [])

      const refresh = useCallback(async () => {
        // Skip if the previous poll is still in flight; otherwise a slow host
        // stacks requests every 5 s and they all resolve out of order.
        if (polling.current) return
        polling.current = true
        try {
          const data = await fetchStatus()
          if (mounted.current) {
            setStatus(data)
            // Follow the file, so a hand edit or another tab shows up here.
            if (typeof data?.thinking === 'string') setThinking(data.thinking)
          }
        } catch (error) {
          if (mounted.current) setStatus({ error: String(error && error.message ? error.message : error) })
        } finally {
          polling.current = false
        }
      }, [])

      // Poll only while open: a closed panel costs nothing.
      useEffect(() => {
        if (!open) return undefined
        refresh()
        const timer = setInterval(refresh, 5000)
        return () => clearInterval(timer)
      }, [open, refresh])

      // Seed the picker with whatever is resident, once, so opening the panel
      // shows the current model instead of an empty dropdown. Deliberately
      // guarded by `!picked`: after the user picks something the 5 s poll must
      // not overwrite their choice.
      useEffect(() => {
        if (picked) return
        const active = typeof status?.activeModel === 'string' && status.activeModel
          ? status.activeModel
          : null
        const resident = Array.isArray(status?.models) ? status.models[0] : null
        const installedFirst = Array.isArray(status?.installed) ? status.installed[0] : null
        const name = active || (resident && resident.name) || (installedFirst && installedFirst.name)
        if (name) setPicked(name)
      }, [status, picked])

      // Keep the note box in sync with the picked model and the latest status.
      useEffect(() => {
        if (noteLoadedFor.current === picked) return
        noteLoadedFor.current = picked
        const notes = status?.modelNotes && typeof status.modelNotes === 'object' ? status.modelNotes : {}
        setNoteDraft(picked && typeof notes[picked] === 'string' ? notes[picked] : '')
      }, [picked, status])

      const saveNote = useCallback(async () => {
        if (!picked) return
        setBusy('note')
        try {
          const result = await postModelNote(picked, noteDraft)
          if (!mounted.current) return
          setStatus(prev => ({ ...prev, modelNotes: result.modelNotes || {} }))
          setNotice(noteDraft.trim() ? `已保存 ${picked} 的备注` : `已清除 ${picked} 的备注`)
        } catch (error) {
          if (mounted.current) setLog(`保存备注失败：${error && error.message ? error.message : error}`)
        } finally {
          if (mounted.current) setBusy('')
        }
      }, [picked, noteDraft])

      const activateOnly = useCallback(async () => {
        if (!picked) return
        setBusy('activate')
        try {
          const result = await postActivateModel(picked)
          if (!mounted.current) return
          setStatus(prev => ({ ...prev, activeModel: result.activeModel || picked }))
          setNotice(`当前模型已设为 ${picked}（未加载，DSH 的 Ollama-model 会路由到它）`)
        } catch (error) {
          if (mounted.current) setLog(`设置当前模型失败：${error && error.message ? error.message : error}`)
        } finally {
          if (mounted.current) setBusy('')
        }
      }, [picked])

      const act = useCallback(async (verb) => {
        console.log(`[ollama-console] act(${verb}) build=${BUILD}`)
        // These commands are fire-and-forget: the host returns 202 immediately
        // and runs the script in the background. The panel's own poll reports
        // the real state, so the button must never wait on the outcome.
        setBusy(verb)
        setLog(verb === 'start' && picked
          ? `已发送启动，随后会加载 ${picked}…`
          : `已发送 ${verb}，状态会自动更新…`)
        try {
          const response = await fetchTimed(`${API}/${verb}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(verb === 'start' && picked ? { name: picked } : {}),
          }, 15000)
          console.log(`[ollama-console] act(${verb}) -> HTTP ${response.status}`)
          // Drain the body so the connection is released, but don't depend on it.
          response.json().catch(() => null)
        } catch (error) {
          console.error(`[ollama-console] act(${verb}) failed:`, error)
          setLog(`发送失败：${error && error.message ? error.message : error}`)
        } finally {
          setBusy('')
        }
        // Kick a status read shortly after so the UI reflects the change.
        setTimeout(() => { void refresh() }, 1500)
      }, [refresh, picked])

      /** Flip the thinking switch; optimistic so the highlight moves at once. */
      const setThinkingMode = useCallback(async (mode) => {
        const previous = thinking
        setThinking(mode)
        setBusy(`thinking:${mode}`)
        try {
          const result = await postThinking(mode)
          if (!mounted.current) return
          if (typeof result?.thinking === 'string') setThinking(result.thinking)
          setNotice(`思考模式：${
            result.thinking === 'on' ? '开' : result.thinking === 'off' ? '关' : '自动'
          }（下一条消息生效）`)
          setLog('')
        } catch (error) {
          if (!mounted.current) return
          setThinking(previous)
          setLog(`设置思考模式失败：${error && error.message ? error.message : error}`)
        } finally {
          setBusy('')
        }
      }, [thinking])

      /**
       * Swap VRAM to the picked model. Unlike act() this one *does* wait for the
       * host: the whole operation is evict-then-load, and the only honest moment
       * to say "done" is when the host has confirmed the new model is resident.
       */
      const swapTo = useCallback(async () => {
        const target = picked
        if (!target) return
        setSwapping(true)
        setLog(`正在切换到 ${target}：先卸载其他模型，等显存释放，再加载…`)
        try {
          const result = await postSelectModel(target)
          const resident = Array.isArray(result.models) ? result.models.map(m => m.name) : []
          const parts = [`已切换到 ${result.selected}`]
          if (Array.isArray(result.unloaded) && result.unloaded.length) {
            parts.push(`卸载 ${result.unloaded.join(', ')}`)
          }
          if (result.evictedInTime === false && Array.isArray(result.stillResident) && result.stillResident.length) {
            parts.push(`警告：${result.stillResident.join(', ')} 未能及时释放显存`)
          }
          parts.push(`当前常驻 ${resident.join(', ') || '无'}`)
          setLog(parts.join(' · '))
          setNotice(`已切换到 ${result.selected}`)
        } catch (error) {
          const message = error && error.message ? error.message : String(error)
          console.error('[ollama-console] swap failed:', error)
          setLog(`切换失败：${message}`)
          setNotice('')
        } finally {
          setSwapping(false)
          void refresh()
        }
      }, [picked, refresh])

      if (!open) return null

      const ollamaUp = Boolean(status?.ollama?.up)
      const adapterUp = Boolean(status?.adapter?.up)
      // Ollama-only: this gates the Ollama "停止" button, which kills ollama.exe
      // and the adapter. Folding Strata in here would leave that button live
      // while nothing Ollama-related is running.
      const anyUp = ollamaUp || adapterUp
      // Strata is a separate runtime with its own tab and its own controls; the
      // Ollama tab only reports it so a green footer dot is never unexplained.
      const strataState = status?.strata?.state
      const strataUp = strataRunning(status?.strata)
      const gpu = status?.gpu
      const models = Array.isArray(status?.models) ? status.models : []
      const installed = Array.isArray(status?.installed) ? status.installed : []
      const activeModel = typeof status?.activeModel === 'string' ? status.activeModel : ''
      const modelNotes = status?.modelNotes && typeof status.modelNotes === 'object' ? status.modelNotes : {}

      return h('div', { style: styles.overlay, onClick: () => setOpen(false) },
        h('div', { style: { ...styles.card, width: 560 }, onClick: e => e.stopPropagation() },
          h('div', { style: styles.header },
            h('span', { style: styles.title }, '本地模型控制台'),
            h('button', {
              type: 'button', style: styles.close,
              onClick: () => setOpen(false), title: '关闭',
            }, '\u00d7'),
          ),

          h('div', { style: styles.tabs },
            h('button', {
              type: 'button', style: styles.tab(tab === 'status'),
              onClick: () => setTab('status'),
            }, 'Ollama'),
            h('button', {
              type: 'button', style: styles.tab(tab === 'strata'),
              onClick: () => { setTab('strata'); setNotice('') },
            }, 'Strata'),
            h('button', {
              type: 'button', style: styles.tab(tab === 'modeldata'),
              onClick: () => { setTab('modeldata'); setNotice('') },
            }, '模型数据'),
            h('button', {
              type: 'button', style: styles.tab(tab === 'prompts'),
              onClick: () => { setTab('prompts'); setNotice('') },
            }, '默认提示词'),
          ),

          // Fixed-height body: the card never grows or shrinks per tab; long
          // content scrolls with the wheel inside this box.
          h('div', { style: styles.body },
          tab === 'prompts'
            ? h(PromptsTab, { onNotice: setNotice })
            : tab === 'strata'
            ? h(StrataTab, { status, refresh })
            : tab === 'modeldata'
            ? h(ModelDataTab, { status, refresh })
            : h('div', null,

          h('div', { style: styles.row },
            h('span', { style: styles.label }, 'Ollama 服务 (11434)'),
            h('span', { style: styles.pill },
              h('span', { style: styles.dot(ollamaUp) }),
              h('span', null, ollamaUp ? '运行中' : '已停止'),
            ),
          ),
          h('div', { style: styles.row },
            h('span', { style: styles.label }, '适配代理 (11435)'),
            h('span', { style: styles.pill },
              h('span', { style: styles.dot(adapterUp) }),
              h('span', null, adapterUp ? '运行中' : '已停止'),
            ),
          ),
          // The footer dot covers both runtimes, so this tab names the other one
          // instead of leaving a green dot unexplained while Ollama is stopped.
          h('div', { style: styles.row },
            h('span', { style: styles.label }, `Strata 服务 (${status?.strata?.port ?? 8080})`),
            h('span', { style: styles.pill },
              h('span', { style: styles.dot(strataUp) }),
              h('span', null, strataUp
                ? (strataState && strataState !== 'unknown' ? `运行中 · ${strataState}` : '运行中')
                : '已停止'),
            ),
          ),
          gpu
            ? h('div', { style: styles.row },
                h('span', { style: styles.label }, '显存'),
                h('span', { style: styles.mono },
                  `${fmtMiB(gpu.usedMiB)} / ${fmtMiB(gpu.totalMiB)}`),
              )
            : null,

          h('div', { style: styles.section },
            h('div', { style: { ...styles.label, marginBottom: 6 } }, '已加载模型'),
            models.length === 0
              ? h('div', { style: { opacity: 0.5, fontSize: 12 } },
                  '无（模型空闲 30 分钟后自动卸载）')
              : models.map(model => h('div', { key: model.name, style: styles.row },
                  h('span', { style: styles.mono }, model.name),
                  h('span', { style: { ...styles.mono, opacity: 0.7 } },
                    [
                      model.processor || null,
                      model.context ? `${model.context} ctx` : null,
                      fmtSize(model.sizeVram || model.size) || null,
                    ].filter(Boolean).join(' · ')),
                )),
          ),

          // The swap control. 8 GB of VRAM holds one 3 GB model plus its KV
          // cache, not two, so "pick a model" is really "replace what's loaded".
          // The host does the evict-then-wait-then-load dance; this only asks.
          h('div', { style: styles.section },
            h('div', { style: { ...styles.label, marginBottom: 6 } }, '选取模型'),
            installed.length === 0
              ? h('div', { style: { opacity: 0.5, fontSize: 12 } },
                  ollamaUp ? '读取模型列表失败' : 'Ollama 未运行，且磁盘上没有找到模型')
              : h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
                  h('select', {
                    style: { ...styles.select, flex: '1 1 auto' },
                    value: picked,
                    disabled: swapping || Boolean(busy),
                    onChange: e => setPicked(e.target.value),
                  },
                    h('option', { value: '' }, '— 选择要加载的模型 —'),
                    installed.map(model => h('option', { key: model.name, value: model.name },
                      [
                        model.name,
                        model.parameterSize || null,
                        model.quantization || null,
                        fmtSize(model.size) || null,
                        model.offline ? '离线清单' : null,
                      ].filter(Boolean).join(' · '))),
                  ),
                  h('button', {
                    type: 'button', style: styles.btn(true),
                    disabled: swapping || Boolean(busy) || !picked || !ollamaUp,
                    onClick: swapTo,
                  }, swapping ? '切换中…' : (ollamaUp ? '切换' : '需先启动')),
                  h('button', {
                    type: 'button', style: styles.btn(false),
                    disabled: Boolean(busy) || !picked || picked === activeModel,
                    onClick: activateOnly,
                    title: '不加载模型，只把 DSH 的 Ollama-model 指向它',
                  }, busy === 'activate' ? '设置中…' : '设为当前'),
                ),
            h('div', { style: styles.hint },
              swapping
                ? '正在卸载其他模型并等待显存释放，冷盘加载可能要几十秒…'
                : '切换会先卸载其他已加载模型，避免两个模型抢显存被挤到 CPU。Ollama 没启动时仍可先选模型，点「启动」会加载它'),
            activeModel
              ? h('div', { style: { ...styles.hint, marginTop: 4 } },
                  `DSH 的 Ollama-model 当前路由到：${activeModel}`)
              : h('div', { style: { ...styles.hint, marginTop: 4 } },
                  'DSH 的 Ollama-model 还没指向任何模型（启动或点「设为当前」后生效）'),
          ),

          // 每个模型一条备注，存 prompts/model-notes.json，只是给人看的。
          h('div', { style: styles.section },
            h('div', { style: { ...styles.label, marginBottom: 6 } }, '模型备注'),
            h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
              h('input', {
                style: { ...styles.input, flex: '1 1 auto' },
                value: noteDraft,
                maxLength: 200,
                placeholder: picked ? `给 ${picked} 写一句备注` : '先选一个模型',
                disabled: !picked || Boolean(busy),
                onChange: e => setNoteDraft(e.target.value),
              }),
              h('button', {
                type: 'button', style: styles.btn(false),
                disabled: !picked || Boolean(busy),
                onClick: saveNote,
              }, busy === 'note' ? '保存中…' : '保存备注'),
            ),
            picked && modelNotes[picked]
              ? h('div', { style: styles.hint }, `已保存：${modelNotes[picked]}`)
              : h('div', { style: styles.hint }, '备注只在这里显示，不会注入提示词'),
          ),

          // Thinking switch. Qwen3.5 spends the whole budget in `thinking` and
          // returns empty content when it is on, so this is the difference
          // between a reply and an apparent hang — worth a permanent control,
          // not a hidden config file.
          h('div', { style: styles.section },
            h('div', { style: { ...styles.label, marginBottom: 6 } }, '思考模式'),
            h('div', { style: { display: 'flex', gap: 6 } },
              [
                ['auto', '自动', '文本模型关思考，视觉模型开思考'],
                ['on', '开', '所有模型都思考（可能回空内容）'],
                ['off', '关', '所有模型都不思考'],
              ].map(([value, text, tip]) => h('button', {
                key: value,
                type: 'button',
                title: tip,
                style: {
                  ...styles.smallBtn,
                  flex: '1 1 0',
                  padding: '6px 10px',
                  ...(thinking === value
                    ? { background: 'rgba(36,123,191,0.28)', borderColor: 'rgba(36,123,191,0.9)', fontWeight: 600 }
                    : {}),
                },
                disabled: Boolean(busy),
                onClick: () => setThinkingMode(value),
              }, text)),
            ),
            h('div', { style: styles.hint },
              thinking === 'auto'
                ? '当前：自动 — qwen3.5 文本族关闭思考，qwen3-vl 视觉族开启'
                : thinking === 'on'
                  ? '当前：强制开启 — 若回复为空，说明思考吃满了 token 预算'
                  : '当前：强制关闭 — 视觉模型可能返回空内容'),
          ),

          log ? h('div', { style: styles.log }, log) : null,

          h('div', { style: styles.actions },
            h('button', {
              type: 'button', style: styles.btn(true),
              disabled: Boolean(busy), onClick: () => act('start'),
            }, busy === 'start' ? '启动中…' : '启动'),
            h('button', {
              type: 'button', style: styles.btn(false),
              disabled: Boolean(busy) || !anyUp, onClick: () => act('stop'),
            }, busy === 'stop' ? '停止中…' : '停止'),
            h('button', {
              type: 'button', style: styles.btn(false),
              disabled: Boolean(busy), onClick: refresh,
            }, '刷新'),
          ),
          ),
          ),

          notice ? h('div', { style: { ...styles.saved, marginTop: 8 } }, notice) : null,
          h('div', {
            style: { ...styles.mono, marginTop: 8, opacity: 0.35, fontSize: 11, textAlign: 'right' },
          }, BUILD),
        ),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'ollama-console-toggle',
          order: 20,
        }, FooterButton))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'ollama-console-panel',
          order: 900,
        }, Panel))
      },
    }
  },
})
