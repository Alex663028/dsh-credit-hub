    // ── channel-pack RPC（与 ofm 的 useChannelRpc 同款） ────────────────────────
    function useChannelRpc(ctx) {
      const readTransport = useCallback(() => {
        let connection
        try { connection = ctx?.connection } catch {}
        if (connection === undefined || connection === null) {
          try { connection = ctx?.get?.('connection') } catch {}
        }
        try {
          const call = connection?.rpc?.call
          return typeof call === 'function' ? { connection, call } : null
        } catch { return null }
      }, [])
      const [transport, setTransport] = useState(readTransport)
      useEffect(() => {
        let alive = true
        const check = () => { if (alive) setTransport(previous => { const next = readTransport(); return next === previous ? previous : next }) }
        check()
        const timer = setInterval(check, 800)
        return () => { alive = false; clearInterval(timer) }
      }, [readTransport])
      const rpc = useCallback(async (method, payload, timeoutMs = 60_000) => {
        const latest = readTransport()
        if (latest === null) throw new Error('no-connection')
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
          const result = await latest.call.call(latest.connection.rpc, '/api', 'channel-pack', { method, payload }, controller.signal)
          if (result?.ok === true) return result.value
          if (result?.ok === false) throw new Error(result.error?.message ?? result.error?.code ?? 'rpc-failed')
          return result
        } finally { clearTimeout(timer) }
      }, [readTransport, transport])
      return { available: transport !== null, rpc }
    }

    /**
     * 一键签到：渠道包全部「在用」provider 领积分 + WorkBuddy 全部国内账号签到。
     *
     * 只对确实有账号的 provider 发 claimAll —— `/summary.pack.view` 已经给出
     * 每个渠道的账号行（含 provider 与 disabled），据此收敛目标，避免对空渠道
     * 发请求换来一堆「无账号」噪声错误。两类任务并行，失败逐条回收不中断其它。
     */
    async function runCheckinAll({ available, rpc }) {
      const tasks = []
      // opencode 是匿名免费车道（无账号、无积分可领），不参与签到。
      const SKIP = new Set(['opencode'])
      /** 「今天已签到 / 已领取」不是失败，是已完成。 */
      const alreadyDone = message => /已签到|已领取|已领过|already/i.test(String(message ?? ''))
      if (available) {
        let providers = []
        try {
          const payload = await api('/summary')
          const view = payload?.pack?.view ?? []
          providers = [...new Set(view
            .filter(row => row?.disabled !== true && typeof row?.provider === 'string' && row.provider !== '' && !SKIP.has(row.provider))
            .map(row => row.provider))]
        } catch {}
        for (const provider of providers) {
          tasks.push(rpc('credits.claimAll', { provider }, 120_000).then(
            () => ({ ok: true, label: provider }),
            error => alreadyDone(error?.message)
              ? { ok: true, label: provider }
              : { ok: false, label: provider, message: String(error?.message ?? error) }))
        }
      }
      try {
        const payload = await api('/workbuddy/accounts')
        const accounts = (payload?.accounts ?? []).filter(row => row?.realm === 'cn' && row?.enabled !== false)
        for (const account of accounts) {
          const label = `WorkBuddy ${account?.label ?? account?.id ?? ''}`.trim()
          tasks.push(api('/workbuddy/checkin', { id: account.id }).then(
            () => ({ ok: true, label }),
            error => alreadyDone(error?.message)
              ? { ok: true, label }
              : { ok: false, label, message: String(error?.message ?? error) }))
        }
      } catch {}
      const settled = await Promise.all(tasks)
      return {
        total: settled.length,
        ok: settled.filter(row => row.ok).length,
        failed: settled.filter(row => !row.ok),
      }
    }

    /** 「一键签到」按钮（总览与账号渠道页共用）。 */
    function CheckinAllButton({ ctx, showToast, onDone }) {
      const { available, rpc } = useChannelRpc(ctx)
      const [busy, setBusy] = useState(false)
      const run = async () => {
        setBusy(true)
        try {
          const result = await runCheckinAll({ available, rpc })
          if (result.total === 0) showToast(t('ci.none'), 'warn')
          else {
            const text = fmt('ci.done', { ok: result.ok, failed: result.failed.length })
            if (result.failed.length === 0) showToast(text)
            else {
              const detail = result.failed.map(row => `${row.label}(${row.message})`).join('；')
              showToast(`${text} — ${detail}`, 'warn')
            }
          }
          onDone?.()
        } catch (error) { showToast(String(error?.message ?? error), 'warn') } finally { setBusy(false) }
      }
      return h(Btn, { kind: 'primary', small: true, busy, onClick: run, title: t('ci.hint') },
        busy ? t('ci.busy') : t('ci.run'))
    }

