    // ── 渠道包卡（RPC 驱动） ────────────────────────────────────────────────────
    function PackChannelCard({ channel, rpc, packNote }) {
      const [accounts, setAccounts] = useState(null)
      const [modelCount, setModelCount] = useState(null)
      const [showModels, setShowModels] = useState(false)
      const [models, setModels] = useState(null)
      const [modelBusy, setModelBusy] = useState('')
      const [login, setLogin] = useState(null)
      const [pollInfo, setPollInfo] = useState(null)
      const [busy, setBusy] = useState('')
      const [notice, setNotice] = useState(null)
      const [toast, showToast] = useToast()

      const load = useCallback(async () => {
        try {
          const value = await rpc('account.list', { provider: channel.id })
          setAccounts(value?.accounts ?? [])
        } catch { setAccounts(null); return }
        if (showModels !== true) return
        try {
          const value = await rpc('model.list', { provider: channel.id })
          const rows = Array.isArray(value?.models) ? value.models : Array.isArray(value?.ids) ? value.ids.map(id => ({ id, name: id })) : []
          setModelCount(rows.length)
          setModels(rows)
        } catch { setModelCount(null) }
      }, [rpc, channel.id, showModels])
      usePoll(load, 15_000, channel.offset ?? 0)

      const loadModels = useCallback(async () => {
        if (rpc === null) return
        try {
          const value = await rpc('model.list', { provider: channel.id })
          setModels(Array.isArray(value?.models) ? value.models : Array.isArray(value?.ids) ? value.ids.map(id => ({ id, name: id })) : [])
        } catch (error) { showToast(String(error?.message ?? error), 'warn') }
      }, [rpc, channel.id])

      const toggleModel = async model => {
        if (rpc === null) return
        setModelBusy(model.id)
        try {
          if (model.dead === true) await rpc('model.clearDead', { provider: channel.id, modelId: model.id })
          else await rpc('model.setDisabled', { provider: channel.id, modelId: model.id, disabled: model.disabled !== true })
          await loadModels()
        } catch (error) { showToast(String(error?.message ?? error), 'warn') } finally { setModelBusy('') }
      }

      const setAllModels = async disabled => {
        if (rpc === null) return
        setModelBusy('all')
        try {
          await rpc('model.setAllDisabled', { provider: channel.id, disabled })
          await loadModels()
        } catch (error) { showToast(String(error?.message ?? error), 'warn') } finally { setModelBusy('') }
      }

      const pollOnce = useCallback(async () => {
        if (!login) return null
        try {
          const value = await rpc('login.poll', { accountId: login.accountId, provider: channel.id })
          setPollInfo({ at: Date.now(), raw: value ?? null, error: null })
          if (value?.done === true) {
            setLogin(null)
            if (value.success === false) setNotice({ kind: 'warn', text: fmt('chan.loginFailed', { reason: value.error ?? '?' }) })
            else { setNotice({ kind: 'ok', text: fmt('chan.loginDone', { login: value.login ?? channel.name }) }); load() }
          }
          return value
        } catch (error) {
          setPollInfo({ at: Date.now(), error: String(error?.message ?? error).slice(0, 160) })
          return null
        }
      }, [login, rpc, channel.id, load])

      useEffect(() => {
        if (!login) return undefined
        let alive = true
        const timer = setInterval(() => {
          if (!alive) return
          if (Date.now() - login.startedAt > 10 * 60_000) {
            setLogin(null)
            setNotice({ kind: 'warn', text: t('chan.loginExpired') })
            return
          }
          void pollOnce()
        }, 3000)
        return () => { alive = false; clearInterval(timer) }
      }, [login, pollOnce])

      if (rpc === null) {
        return h(Card, { title: channel.name, accent: channel.accent }, h('div', { className: 'ch-muted' }, t('chan.rpc.unavailable')))
      }

      const startLogin = async () => {
        setBusy('login'); setNotice(null)
        let popup = null
        try { popup = window.open('about:blank', '_blank'); if (popup) popup.opener = null } catch { popup = null }
        try {
          const value = await rpc('account.create', {
            provider: channel.id,
            ...(channel.id === 'zcode' ? { zcodeProvider: 'bigmodel' } : {}),
          }, 90_000)
          const url = value?.loginUrl
          const accountId = value?.accountId
          if (typeof accountId !== 'string' || accountId === '') throw new Error('bad-answer')
          if (typeof url === 'string' && url !== '') {
            let opened = false
            try { if (popup && !popup.closed) { popup.location.replace(url); opened = true } } catch {}
            try { popup?.close?.() } catch {}
            if (!opened) { try { window.open(url, '_blank', 'noopener') } catch {} }
          } else { try { popup?.close?.() } catch {} }
          setLogin({ accountId, startedAt: Date.now() })
        } catch (error) {
          try { popup?.close?.() } catch {}
          setNotice({ kind: 'warn', text: String(error.message ?? error) })
        } finally { setBusy('') }
      }
      const act = async (key, fn) => {
        setBusy(key)
        try { await fn(); load() } catch (error) { showToast(String(error.message ?? error), 'warn') } finally { setBusy('') }
      }

      const headActions = h('div', { className: 'ch-row' },
        h(Btn, { small: true, kind: 'primary', busy: busy === 'login' || login !== null, onClick: startLogin }, t('chan.login')),
        rpc !== null && h(Btn, { small: true, active: showModels, onClick: () => { const next = !showModels; setShowModels(next); if (next && models === null) loadModels() } },
          `${t('chan.modelsToggle')}${modelCount !== null ? ` · ${modelCount}` : ''}`))

      const rows = accounts === null ? h('div', { className: 'ch-muted ch-pad' }, t('common.loading'))
        : accounts.length === 0 ? h('div', { className: 'ch-muted ch-pad' }, t('chan.empty'))
          : h('div', { className: 'ch-rows' }, accounts.map(account => h('div', { className: 'ch-rowline', key: account.id },
            h('div', { className: 'ch-rowline-main' },
              h(Dot, { state: account.enabled === false ? 'off' : 'ok' }),
              h('b', null, account.nickname ?? account.id),
              typeof account.expiresAt === 'number' && account.expiresAt > 0 ? h(Muted, null, new Date(account.expiresAt).toLocaleDateString()) : null,
              account.disabled === true ? h(StateBadge, { state: 'dead', text: t('state.disabled') }) : null),
              h('div', { className: 'ch-rowline-actions' },
                h(Btn, { small: true, busy: busy === `r-${account.id}`, onClick: () => act(`r-${account.id}`, () => rpc('account.refresh', { accountId: account.id }, 90_000)) }, t('chan.refreshAcct')),
                h(Btn, { small: true, onClick: () => act(`e-${account.id}`, () => rpc('account.update', { accountId: account.id, patch: { enabled: account.enabled === false } })) }, account.enabled === false ? t('chan.enable') : t('chan.disable')),
                h(Btn, { small: true, kind: 'danger', onClick: () => { if (!window.confirm(t('common.confirmRemove'))) return; act(`d-${account.id}`, () => rpc('account.delete', { accountId: account.id })) } }, t('chan.remove'))))))

      const modelsPanel = showModels ? h('div', { className: 'ch-uppanel' },
        h('div', { className: 'ch-row', style: { marginBottom: '8px' } },
          h(Muted, null, t('ov.chips.hint')),
          h(Btn, { small: true, busy: modelBusy === 'all', onClick: () => setAllModels(false) }, t('chan.model.enableAll')),
          h(Btn, { small: true, busy: modelBusy === 'all', onClick: () => setAllModels(true) }, t('chan.model.disableAll'))),
        models === null ? h('div', { className: 'ch-muted' }, t('common.loading'))
          : models.length === 0 ? h('div', { className: 'ch-muted' }, t('chan.empty'))
            : h('div', { className: 'ch-rows' }, models.map(model => h('div', { className: 'ch-rowline', key: model.id },
              h('div', { className: 'ch-rowline-main' },
                h('b', null, model.name ?? model.id),
                model.name && model.name !== model.id ? h(Muted, null, model.id) : null,
                model.isFree === true ? h(StateBadge, { state: 'ok', text: t('chan.model.free') }) : null,
                model.dead === true ? h(StateBadge, { state: 'dead', text: t('chan.model.dead') }) : null,
                model.disabled === true ? h(StateBadge, { text: t('chan.model.hidden') }) : null),
              h('div', { className: 'ch-rowline-actions' },
                h(Btn, {
                  small: true, kind: model.disabled === true || model.dead === true ? 'primary' : undefined,
                  busy: modelBusy === model.id,
                  onClick: () => toggleModel(model),
                }, model.dead === true ? t('chan.model.restore') : model.disabled === true ? t('chan.model.on') : t('chan.model.off'))))))) : null

      return h(Card, {
        title: channel.name, accent: channel.accent,
        badge: h('span', { className: 'ch-org' }, `${channel.org}${modelCount !== null ? ` · ${modelCount} ${t('chan.models')}` : ''}`),
        actions: headActions,
      },
        notice ? h('div', { className: `ch-notice ch-notice-${notice.kind}` }, notice.text) : null,
        rows,
        modelsPanel,
        login ? h('div', { className: 'ch-waiting' },
          `${t('chan.wb.waiting')}（${Math.round((Date.now() - login.startedAt) / 1000)}s）`,
          pollInfo?.error ? h('span', { className: 'ch-error' }, ` · ${pollInfo.error}`) : null,
          h(Btn, { small: true, onClick: async () => {
            const raw = await pollOnce()
            showToast(raw ? JSON.stringify(raw).slice(0, 180) : 'poll: no answer', 'warn')
          } }, t('chan.checkNow'))) : null,
        packNote ? h('div', { className: 'ch-risk' }, `ℹ ${packNote}`) : null,
        h(Toast, { toast }))
    }

    function ChannelsPage({ ctx }) {
      const { available, rpc } = useChannelRpc(ctx)
      const [summary, setSummary] = useState(null)
      const [hubModels, setHubModels] = useState([])
      const [toast, showToast] = useToast()
      const pageSeq = useRef(0)
      useEffect(() => {
        const mySeq = ++pageSeq.current
        void api('/summary').then(payload => { if (mySeq === pageSeq.current) setSummary(payload) }).catch(() => {})
        void api('/models').then(payload => { if (mySeq === pageSeq.current) setHubModels(payload.models ?? []) }).catch(() => {})
      }, [])
      const packReason = summary?.pack?.status?.reason
      const mounted = packReason === 'forced' || packReason === 'auto' || summary?.pack?.status?.mounted === true
      const packNote = mounted ? t('chan.pack.byMe')
        : packReason === 'ofm-installed' ? t('chan.pack.ofmBlock')
          : packReason === 'ofm-present' ? t('chan.pack.byOfm') : t('chan.pack.none')
      const dualWarn = mounted && summary?.pack?.ofmPresent === true ? t('chan.pack.dual') : null

      const packStatus = summary?.pack?.status
      const packOffline = mounted === false && packStatus !== undefined && packStatus !== null && packStatus.reason !== 'pending'
      const diag = async () => {
        try {
          const probe = await api('/pack/probe')
          showToast(`ofm标记:${probe.ofmPresent ? '存在' : '无'} · pack.js加载:${probe.importOk ? 'OK' : probe.importError ?? '失败'} · 挂载:${probe.mount?.reason ?? '?'}`, 'warn')
        } catch (error) { showToast(String(error.message), 'warn') }
      }

      // 一键刷新模型清单：清 WorkBuddy 缓存 + 逐上游重新 discover + 重算目录，
      // 覆盖旧清单——新上架的模型立即出现，已下线的立即消失。
      const [refreshing, setRefreshing] = useState(false)
      const refreshModels = async () => {
        setRefreshing(true)
        try {
          const payload = await api('/refresh-models', {})
          const detail = (payload.details?.upstreams ?? [])
            .map(row => `${row.name}: ${row.error ? `✘ ${row.error}` : `+${row.models}`}`)
            .join('；')
          const text = fmt('chan.refreshModels.done', { before: payload.before, after: payload.after, added: payload.added })
          if ((payload.details?.errors ?? []).length > 0) showToast(`${text} — ${payload.details.errors.join('；')}`, 'warn')
          else showToast(detail ? `${text}（${detail}）` : text)
          const mySeq = ++pageSeq.current
          void api('/models').then(payload => { if (mySeq === pageSeq.current) setHubModels(payload.models ?? []) }).catch(() => {})
          void api('/summary').then(payload => { if (mySeq === pageSeq.current) setSummary(payload) }).catch(() => {})
        } catch (error) { showToast(`${t('common.failed')}: ${error.message}`, 'warn') } finally { setRefreshing(false) }
      }

      return h('div', { className: 'ch-stack' },
        dualWarn ? h('div', { className: 'ch-notice ch-notice-warn' }, dualWarn) : null,
        packOffline ? h('div', { className: 'ch-notice ch-notice-warn' },
          `${t('chan.pack.offLine')}（${packStatus.reason}）${packStatus.error ? ` — ${packStatus.error}` : ''} `,
          h(Btn, { small: true, onClick: diag }, t('chan.pack.diag'))) : null,
        h(Card, { title: t('chan.refreshModels'), accent: '#4b7bff' },
          h('div', { className: 'ch-row' },
            h(Btn, { busy: refreshing, onClick: refreshModels, title: t('chan.refreshModels.hint') },
              refreshing ? t('chan.refreshModels.busy') : t('chan.refreshModels')),
            h(Muted, null, t('chan.refreshModels.hint')))),
        h('div', { className: 'ch-row' },
          h(CheckinAllButton, { ctx, showToast, onDone: () => { void api('/summary').then(setSummary).catch(() => {}) } }),
          h(Muted, null, t('ci.hint'))),
        h(WorkBuddyCard),
        h('div', { className: 'ch-cards-grid' }, CHANNEL_PROVIDERS.map((channel, index) => h(PackChannelCard, {
          key: channel.id, channel: { ...channel, offset: (index % 5) * 3000 }, rpc: available ? rpc : null, packNote,
        }))),
        h(BridgeModelsCard, { hubModels }),
        h(Toast, { toast }))
    }

