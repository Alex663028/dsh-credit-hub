    // ── 总览 ───────────────────────────────────────────────────────────────────
    function Overview({ settings, onSettings, goTab, ctx }) {
      const [summary, setSummary] = useState(null)
      const [gateway, setGateway] = useState(null)
      const [toast, showToast] = useToast()
      const seq = useRef(0)
      const load = useCallback(() => {
        const mySeq = ++seq.current
        void api('/summary').then(payload => { if (mySeq === seq.current) setSummary(payload) }).catch(() => {})
        void api('/gateway').then(payload => { if (mySeq === seq.current) setGateway(payload) }).catch(() => {})
      }, [])
      // 强制刷新模型清单：清 WorkBuddy 缓存 + 逐上游重新 discover + 重算目录。
      // 与「刷新」不同——那个只重读缓存，上架新模型后永远看不到。
      const [refreshing, setRefreshing] = useState(false)
      const refreshModels = async () => {
        setRefreshing(true)
        try {
          const payload = await api('/refresh-models', {})
          const detail = (payload.details?.upstreams ?? [])
            .map(row => `${row.name}: ${row.error ? `✘ ${row.error}` : `+${row.models}`}`)
            .join('；')
          const text = fmt('ov.refreshModels.done', { before: payload.before, after: payload.after, added: payload.added })
          if ((payload.details?.errors ?? []).length > 0) showToast(`${text} — ${payload.details.errors.join('；')}`, 'warn')
          else showToast(detail ? `${text}（${detail}）` : text)
          load()
        } catch (error) { showToast(`${t('common.failed')}: ${error.message}`, 'warn') } finally { setRefreshing(false) }
      }
      usePoll(load, 10_000)

      const bind = gateway?.bind ?? '127.0.0.1:8330'
      const key = gateway?.key ?? ''
      // 密钥遮罩（清单 #4）：总览页常驻展示配方，Key 默认打码，点「显示」才完整出现。
      const [recipeReveal, setRecipeReveal] = useState(false)
      const masked = key ? `${key.slice(0, 4)}…${key.slice(-4)}` : ''
      const maskKey = text => (recipeReveal || !key ? text : text.split(key).join(masked))
      const openaiRecipe = maskKey(`OPENAI_BASE_URL=http://${bind}/v1\nOPENAI_API_KEY=${key}`)
      const claudeRecipe = maskKey(`ANTHROPIC_BASE_URL=http://${bind}\nANTHROPIC_AUTH_TOKEN=${key}`)

      const stat = (label, value, sub) => h('div', { className: 'ch-stat' },
        h('div', { className: 'ch-stat-value' }, value ?? '—'),
        h('div', { className: 'ch-stat-label' }, label),
        sub ? h('div', { className: 'ch-stat-sub' }, sub) : null)

      const srcCard = (title, dot, line, tab) => h('div', { className: 'ch-src' },
        h('div', { className: 'ch-src-head' }, h(Dot, { state: dot.state }), h('b', null, title)),
        h('div', { className: 'ch-src-line' }, line),
        h('button', { className: 'ch-link', onClick: () => goTab(tab) }, `${t('ov.configure')} →`))

      const statsBlock = h('div', { className: 'ch-stats' },
        stat(t('ov.gateway'), summary?.gateway?.running ? summary.gateway.bind : t('ov.off')),
        stat(t('ov.src.wb'), `${summary?.workbuddy?.ok ?? 0}/${summary?.workbuddy?.accounts ?? 0}`),
        stat(t('ov.src.up'), summary?.upstreams?.models ?? 0, `${summary?.upstreams?.upstreams ?? 0} upstream`))

      const recipeCard = (title, recipe) => h(Card, { title, accent: '#4b7bff' },
        h('pre', { className: 'ch-recipe' }, recipe),
        h('div', { className: 'ch-row' },
          h(CopyBtn, { text: recipe }),
          key ? h(Btn, { small: true, onClick: () => setRecipeReveal(!recipeReveal) }, recipeReveal ? t('gw.hide') : t('gw.show')) : null))

      return h('div', { className: 'ch-stack' },
        h(Onboarding, { settings, onSettings, goTab }),
        statsBlock,
        h(Card, { title: t('ci.run'), accent: '#31b573' },
          h('div', { className: 'ch-row' },
            h(CheckinAllButton, { ctx, showToast, onDone: load }),
            h(Muted, null, t('ci.hint')))),
        h(Card, { title: t('ov.recipe'), accent: '#9d5cff' },
          h('div', { className: 'ch-grid2' },
            recipeCard(t('ov.recipe.openai'), openaiRecipe),
            recipeCard(t('ov.recipe.claude'), claudeRecipe))),
        h(Card, { title: t('ov.sources') },
          h('div', { className: 'ch-grid2' },
            srcCard(t('ov.src.wb'), { state: (summary?.workbuddy?.ok ?? 0) > 0 ? 'ok' : 'off' },
              `${summary?.workbuddy?.accounts ?? 0} ${t('chan.accounts')}`, 'channels'),
            srcCard(t('ov.src.up'), { state: (summary?.upstreams?.upstreams ?? 0) > 0 ? 'ok' : 'off' },
              `${summary?.upstreams?.upstreams ?? 0} upstream · ${summary?.upstreams?.models ?? 0} ${t('up.models')}`, 'upstreams'))),
        summary?.usage?.length > 0 && h(Card, { title: t('ov.usage') },
          h('div', { className: 'ch-rows' }, summary.usage.map(row => h('div', { className: 'ch-rowline', key: row.model },
            h('div', { className: 'ch-rowline-main' },
              h('b', null, row.model),
              h('span', { className: 'ch-credit' }, `✔ ${row.ok}`),
              row.failed > 0 ? h('span', { className: 'ch-error' }, `✘ ${row.failed}`) : null,
              row.skipped > 0 ? h(Muted, null, `⤼ ${row.skipped}`) : null,
              h(Muted, null, `${row.inputTokens ?? 0} → ${row.outputTokens ?? 0} tok`)),
            h('div', { className: 'ch-muted' }, row.lastAt ? new Date(row.lastAt).toLocaleTimeString() : ''))))),
        h(Card, { title: undefined },
          h('div', { className: 'ch-toggles' },
            h(Toggle, { label: t('ov.enabled'), checked: settings.enabled !== false, onChange: value => onSettings({ enabled: value }) }),
            h(Toggle, { label: t('ov.gatewayToggle'), checked: settings.gatewayEnabled !== false, onChange: value => onSettings({ gatewayEnabled: value }) }),
            h(Toggle, { label: t('ov.autoCheckin'), checked: settings.autoCheckin === true, onChange: value => onSettings({ autoCheckin: value }) }),
            h(Toggle, { label: t('ov.packGateway'), checked: settings.packGateway === true, onChange: value => onSettings({ packGateway: value }), title: t('ov.packGateway.hint') }),
            h(Btn, { small: true, busy: refreshing, onClick: refreshModels, title: t('ov.refreshModels.hint') },
              refreshing ? t('ov.refreshModels.busy') : t('ov.refresh'))),
          h('div', { className: 'ch-muted', style: { marginTop: '8px' } }, t('ov.layer.hint'))),
        h(Toast, { toast }))
    }

