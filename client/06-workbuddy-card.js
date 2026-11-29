    // ── WorkBuddy 卡 ───────────────────────────────────────────────────────────
    function WorkBuddyCard() {
      const [accounts, setAccounts] = useState(null)
      const [login, setLogin] = useState(null) // {loginId, realm}
      const [busy, setBusy] = useState('')
      const [notice, setNotice] = useState(null)
      const [showImport, setShowImport] = useState(false)
      const [showWbModels, setShowWbModels] = useState(false)
      const [wbModels, setWbModels] = useState(null)
      const [import_, setImport] = useState({ accessToken: '', refreshToken: '' })
      const [toast, showToast] = useToast()

      // 操作序号（清单 #5）：轮询与手动操作并发时，只有「最新发出」的响应才允许
      // 写状态 —— 旧请求晚到覆盖新数据（账号列表闪烁回旧值）是典型症状。
      const loadSeq = useRef(0)
      const load = useCallback(() => {
        const seq = ++loadSeq.current
        void api('/workbuddy/accounts').then(payload => {
          if (seq === loadSeq.current) setAccounts(payload.accounts)
        }).catch(() => {})
      }, [])
      usePoll(load, 8000)

      const loadWbModels = useCallback(async () => {
        try {
          const payload = await api('/models')
          setWbModels((payload.models ?? []).filter(row => row.source === 'workbuddy'))
        } catch { setWbModels([]) }
      }, [])

      const toggleWbModel = async model => {
        try {
          await api('/models/toggle', { id: model.id, disabled: model.disabled !== true })
          await loadWbModels()
        } catch (error) { showToast(String(error.message), 'warn') }
      }

      useEffect(() => {
        if (!login?.loginId) return undefined
        let alive = true
        const timer = setInterval(async () => {
          try {
            const result = await api('/workbuddy/poll', { loginId: login.loginId })
            if (!alive) return
            if (result.status === 'done') {
              setLogin(null)
              setNotice({ kind: 'ok', text: fmt('chan.loginDone', { login: result.account?.label ?? 'workbuddy' }) })
              load()
            } else if (result.status === 'expired') {
              setLogin(null)
              setNotice({ kind: 'warn', text: t('chan.loginExpired') })
            }
          } catch { /* keep polling */ }
        }, 2500)
        return () => { alive = false; clearInterval(timer) }
      }, [login?.loginId])

      const startLogin = async realm => {
        setBusy(realm); setNotice(null)
        try {
          const started = await api('/workbuddy/login', { realm })
          try { window.open(started.authUrl, '_blank', 'noopener') } catch {}
          setLogin(started)
        } catch (error) { setNotice({ kind: 'warn', text: String(error.message) }) } finally { setBusy('') }
      }
      const act = async (key, fn, okText) => {
        setBusy(key)
        try { await fn(); if (okText) showToast(okText); load() } catch (error) { showToast(`${t('common.failed')}: ${error.message}`, 'warn') } finally { setBusy('') }
      }

      const loginRow = h('div', { className: 'ch-row' },
        h(Btn, { kind: 'primary', busy: busy === 'cn', onClick: () => startLogin('cn') }, t('chan.wb.cn')),
        h(Btn, { busy: busy === 'global', onClick: () => startLogin('global') }, t('chan.wb.global')),
        h(Btn, { small: true, onClick: () => setShowImport(!showImport) }, t('chan.wb.import')),
        h(Btn, { small: true, active: showWbModels, onClick: () => { const next = !showWbModels; setShowWbModels(next); if (next && wbModels === null) loadWbModels() } },
          `${t('chan.modelsToggle')}${wbModels !== null ? ` · ${wbModels.length}` : ''}`),
        login ? h('span', { className: 'ch-waiting' }, t('chan.wb.waiting')) : null)

      const wbModelsPanel = showWbModels ? h('div', { className: 'ch-uppanel' },
        h('div', { className: 'ch-row', style: { marginBottom: '8px' } },
          h(Muted, null, t('ov.chips.hint')),
          wbModels !== null && wbModels.some(model => model.disabled === true) && h(Btn, { small: true, onClick: async () => {
            for (const model of wbModels.filter(row => row.disabled === true)) await toggleWbModel({ ...model, disabled: false })
          } }, t('chan.model.enableAll'))),
        wbModels === null ? h('div', { className: 'ch-muted' }, t('common.loading'))
          : h('div', { className: 'ch-rows' }, wbModels.map(model => h('div', { className: 'ch-rowline', key: model.id },
            h('div', { className: 'ch-rowline-main' },
              h('b', null, model.name),
              h(Muted, null, model.realm === 'global' ? 'global' : 'cn'),
              h(Muted, null, model.modelId),
              model.disabled === true ? h(StateBadge, { text: t('chan.model.hidden') }) : null),
            h('div', { className: 'ch-rowline-actions' },
              h(Btn, { small: true, kind: model.disabled === true ? 'primary' : undefined, onClick: () => toggleWbModel(model) },
                model.disabled === true ? t('chan.model.on') : t('chan.model.off'))))))) : null

      const importBlock = showImport ? h('div', { className: 'ch-import' },
        h('div', { className: 'ch-grid' },
          h(Field, { label: t('chan.wb.accessToken'), value: import_.accessToken, onChange: value => setImport({ ...import_, accessToken: value }) }),
          h(Field, { label: t('chan.wb.refreshToken'), value: import_.refreshToken, onChange: value => setImport({ ...import_, refreshToken: value }) })),
        h(Btn, { small: true, disabled: import_.accessToken.trim().length < 8, onClick: () => act('import', async () => {
          await api('/workbuddy/import', { realm: 'cn', accessToken: import_.accessToken.trim(), refreshToken: import_.refreshToken.trim() || undefined })
          setImport({ accessToken: '', refreshToken: '' })
        }, t('chan.wb.importBtn')) }, t('chan.wb.importBtn'))) : null

      const rows = accounts === null ? h('div', { className: 'ch-muted ch-pad' }, t('common.loading'))
        : accounts.length === 0 ? h('div', { className: 'ch-muted ch-pad' }, t('chan.empty'))
          : h('div', { className: 'ch-rows' }, accounts.map(account => h('div', { className: 'ch-rowline', key: account.id },
            h('div', { className: 'ch-rowline-main' },
              h(Dot, { state: account.state === 'ok' ? 'ok' : account.state }),
              h('b', null, account.label ?? account.id),
              h(Muted, null, account.realm === 'global' ? 'global' : 'cn'),
              account.credits ? h('span', { className: 'ch-credit' }, `${account.credits.remain}/${account.credits.total}`) : null,
              account.lastError ? h('span', { className: 'ch-error', title: account.lastError }, '⚠') : null),
            h('div', { className: 'ch-rowline-actions' },
              h(Btn, { small: true, busy: busy === `c-${account.id}`, onClick: () => act(`c-${account.id}`, () => api('/workbuddy/credits', { id: account.id })) }, t('chan.credits')),
              h(Btn, { small: true, onClick: () => act(`e-${account.id}`, () => api('/workbuddy/enable', { id: account.id, enabled: account.enabled === false })) }, account.enabled === false ? t('chan.enable') : t('chan.disable')),
              h(Btn, { small: true, kind: 'danger', onClick: () => { if (!window.confirm(t('common.confirmRemove'))) return; act(`d-${account.id}`, () => api('/workbuddy/remove', { id: account.id })) } }, t('chan.remove'))))))

      return h(Card, { title: 'WorkBuddy / CodeBuddy', accent: '#2b6cf0', badge: h(StateBadge, { state: (accounts?.length ?? 0) > 0 ? 'ok' : 'off', text: `${accounts?.length ?? 0} ${t('chan.accounts')}` }) },
        h('div', { className: 'ch-muted', style: { marginBottom: '10px' } }, t('chan.wb.desc')),
        loginRow,
        importBlock,
        wbModelsPanel,
        notice ? h('div', { className: `ch-notice ch-notice-${notice.kind}` }, notice.text) : null,
        rows,
        h('div', { className: 'ch-risk' }, `ℹ ${t('chan.wb.risk')}`),
        h(Toast, { toast }))
    }

