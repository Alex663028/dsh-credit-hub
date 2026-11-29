    // ── 日志 ───────────────────────────────────────────────────────────────────
    function LogsPage() {
      const [rows, setRows] = useState(null)
      const load = useCallback(() => { void api('/logs').then(payload => setRows(payload.logs ?? [])).catch(() => {}) }, [])
      usePoll(load, 5000)
      return h(Card, { title: t('tab.logs'), actions: h(Btn, { small: true, onClick: () => void api('/logs/clear', {}).then(load) }, t('logs.clear')) },
        rows === null ? h('div', { className: 'ch-muted ch-pad' }, t('common.loading'))
          : rows.length === 0 ? h('div', { className: 'ch-muted ch-pad' }, t('logs.empty'))
            : h('div', { className: 'ch-logs' }, rows.slice().reverse().map((row, index) => h('div', { className: `ch-log ch-log-${row.level ?? 'info'}`, key: index },
              h('span', { className: 'ch-log-time' }, new Date(row.at).toLocaleTimeString()),
              h('span', null, row.message ?? row.scope ?? '')))))
    }

