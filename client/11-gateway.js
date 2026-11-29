    // ── 网关 ───────────────────────────────────────────────────────────────────
    function GatewayPage({ settings, onSettings }) {
      const [info, setInfo] = useState(null)
      const [reveal, setReveal] = useState(false)
      const [newKey, setNewKey] = useState('')
      const [port, setPort] = useState(String(settings.gatewayPort ?? 8330))
      const [toast, showToast] = useToast()
      const load = useCallback(() => { void api('/gateway').then(setInfo).catch(() => {}) }, [])
      usePoll(load, 6000)

      const bind = info?.bind ?? `127.0.0.1:${settings.gatewayPort ?? 8330}`
      const key = info?.key ?? ''
      const openaiRecipe = `OPENAI_BASE_URL=http://${bind}/v1\nOPENAI_API_KEY=${key}`
      const claudeRecipe = `ANTHROPIC_BASE_URL=http://${bind}\nANTHROPIC_AUTH_TOKEN=${key}`
      const curlRecipe = `curl http://${bind}/v1/chat/completions \\\n  -H "Authorization: Bearer ${key}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"<模型id>","messages":[{"role":"user","content":"hi"}]}'`

      const restart = async () => {
        try { const payload = await api('/gateway/restart'); setInfo(payload); showToast(t('common.ok')) } catch (error) { showToast(String(error.message), 'warn') }
      }

      const running = info?.running === true
      const recipe = (title, text) => h(Card, { title, accent: '#4b7bff' },
        h('pre', { className: 'ch-recipe' }, text),
        h('div', { className: 'ch-row' }, h(CopyBtn, { text })))

      return h('div', { className: 'ch-stack' },
        h(Card, { title: t('tab.gateway'), accent: running ? '#31b573' : '#8a93a8', badge: h(StateBadge, { state: running ? 'ok' : 'off', text: running ? t('gw.running') : t('gw.stopped') }) },
          h('div', { className: 'ch-row' },
            h(Toggle, { label: t('ov.gatewayToggle'), checked: settings.gatewayEnabled !== false, onChange: value => onSettings({ gatewayEnabled: value }) }),
            h(Toggle, { label: t('gw.thinkingOff'), checked: settings.thinkingOffByDefault === true, onChange: value => onSettings({ thinkingOffByDefault: value }) }),
            h('span', { className: 'ch-field-label' }, t('gw.port')),
            h('input', { className: 'ch-input', style: { width: '90px' }, type: 'number', value: port, onChange: e => setPort(e.target.value) }),
            h(Btn, { small: true, onClick: () => {
              const value = Number(port)
              if (!Number.isInteger(value) || value < 1024 || value > 65535) { showToast(t('gw.portInvalid'), 'warn'); return }
              onSettings({ gatewayPort: value })
            } }, t('gw.apply')),
            h(Btn, { small: true, onClick: restart }, running ? '↻' : t('gw.start'))),
          h('div', { className: 'ch-kv' },
            h('span', { className: 'ch-kv-label' }, t('gw.key')),
            h('code', null, reveal ? key : `${key.slice(0, 6)}…${key.slice(-4)}`),
            h(Btn, { small: true, onClick: () => setReveal(!reveal) }, reveal ? t('gw.hide') : t('gw.show')),
            h(CopyBtn, { text: key })),
          h('div', { className: 'ch-kv' },
            h('span', { className: 'ch-kv-label' }, t('gw.setKey')),
            h('input', { className: 'ch-input', style: { width: '220px', fontFamily: 'ui-monospace,monospace' }, value: newKey, onChange: e => setNewKey(e.target.value), placeholder: 'sk-my-own-key-2026' }),
            h(Btn, { small: true, kind: 'primary', disabled: newKey.trim().length < 16, onClick: async () => {
              try { const payload = await api('/gateway/set-key', { key: newKey.trim() }); setInfo(current => ({ ...(current ?? {}), key: payload.key })); setNewKey(''); showToast(t('gw.keyApplied')) } catch (error) { showToast(String(error.message), 'warn') }
            } }, t('gw.apply'))),
          h('div', { className: 'ch-stats', style: { marginTop: '12px' } },
            h('div', { className: 'ch-stat' }, h('div', { className: 'ch-stat-value' }, info?.stats?.requests ?? 0), h('div', { className: 'ch-stat-label' }, t('gw.requests'))),
            h('div', { className: 'ch-stat' }, h('div', { className: 'ch-stat-value' }, info?.stats?.ok ?? 0), h('div', { className: 'ch-stat-label' }, t('gw.ok'))),
            h('div', { className: 'ch-stat' }, h('div', { className: 'ch-stat-value' }, info?.stats?.failed ?? 0), h('div', { className: 'ch-stat-label' }, t('gw.failed'))))),
        h('div', { className: 'ch-grid2' },
          recipe(t('ov.recipe.openai'), openaiRecipe),
          recipe(t('ov.recipe.claude'), claudeRecipe)),
        recipe('curl', curlRecipe),
        h(Toast, { toast }))
    }

