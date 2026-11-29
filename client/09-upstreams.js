    // ── API 中转 ───────────────────────────────────────────────────────────────
    function PresetCard({ preset, onSaved }) {
      const [key, setKey] = useState('')
      const [entry, setEntry] = useState(null)
      const [busy, setBusy] = useState(false)
      const [toast, showToast] = useToast()
      const load = useCallback(() => {
        void api('/upstreams').then(payload => {
          setEntry((payload.upstreams ?? []).find(row => row.id === `preset-${preset.id}`) ?? null)
        }).catch(() => {})
      }, [preset.id])
      usePoll(load, 20_000)

      const save = async () => {
        setBusy(true)
        try {
          await api('/upstreams/save', { id: `preset-${preset.id}`, name: preset.name, kind: preset.kind, baseURL: preset.baseURL, apiKey: key.trim(), enabled: true })
          setKey('')
          showToast(t('up.saved'))
          // 保存成功后自动拉取模型列表（失败不阻断，让用户可手动重试）
          const payload = await api('/upstreams/discover', { id: `preset-${preset.id}` }).catch(() => null)
          if (payload) showToast(fmt('up.discovered', { n: payload.models?.length ?? 0 }))
          load(); onSaved?.()
        } catch (error) { showToast(String(error.message), 'warn') } finally { setBusy(false) }
      }
      const discover = async () => {
        setBusy(true)
        try {
          const payload = await api('/upstreams/discover', { id: `preset-${preset.id}` })
          showToast(fmt('up.discovered', { n: payload.models?.length ?? 0 }))
          load(); onSaved?.()
        } catch (error) { showToast(String(error.message), 'warn') } finally { setBusy(false) }
      }

      const connected = entry?.hasKey === true
      return h(Card, {
        title: preset.name, accent: connected ? '#31b573' : '#8a93a8',
        badge: h(StateBadge, { state: connected ? 'ok' : 'off', text: connected ? (entry?.keyFingerprint ?? '✔') : t('up.noKey') }),
      },
        h('div', { className: 'ch-muted', style: { marginBottom: '8px' } }, preset.baseURL),
        h('div', { className: 'ch-row' },
          preset.keyUrl ? h('a', { className: 'ch-btn ch-btn-sm', href: preset.keyUrl, target: '_blank', rel: 'noreferrer' }, t('up.getKey')) : null,
          h('input', { className: 'ch-input ch-grow', type: 'password', value: key, onChange: e => setKey(e.target.value), placeholder: t('up.keyPlaceholder') }),
          h(Btn, { kind: 'primary', small: true, busy, disabled: key.trim().length < 8, onClick: save }, t('up.save')),
          connected && h(Btn, { small: true, busy, onClick: discover }, t('up.discover'))),
        connected && h('div', { className: 'ch-muted', style: { marginTop: '6px' } }, `${entry?.modelCount ?? 0} ${t('up.models')}`),
        h(Toast, { toast }))
    }

    /** 每行：`id | 显示名 | 上下文窗口`，后两项可省。 */
    const parseModelLines = text => String(text ?? '').split(/\n+/).map(line => line.trim()).filter(Boolean).map(line => {
      const parts = line.split('|').map(part => part.trim())
      if (!parts[0]) return null
      const ctxNum = Number(parts[2])
      return {
        id: parts[0],
        ...(parts[1] ? { name: parts[1] } : {}),
        ...(parts[2] && Number.isFinite(ctxNum) ? { contextWindow: ctxNum } : {}),
      }
    }).filter(Boolean)

    function UpstreamRow({ row, gw, hubModels, onChanged, showToast }) {
      const [panel, setPanel] = useState(null) // 'edit' | 'local' | 'models' | null
      const [form, setForm] = useState(null)
      const [busy, setBusy] = useState(false)

      const openEdit = () => {
        if (panel === 'edit') { setPanel(null); return }
        setForm({
          name: row.name,
          baseURL: row.baseURL,
          kind: row.kind,
          apiKey: '',
          modelsText: (row.models ?? []).map(model => [
            model.id,
            model.name && model.name !== model.id ? model.name : '',
            model.contextWindow,
          ].filter(part => part !== undefined && part !== '').join(' | ')).join('\n'),
        })
        setPanel('edit')
      }

      const save = async () => {
        setBusy(true)
        try {
          await api('/upstreams/save', {
            id: row.id,
            name: form.name.trim() || row.name,
            baseURL: form.baseURL.trim(),
            kind: form.kind,
            ...(form.apiKey.trim() ? { apiKey: form.apiKey.trim() } : {}),
            models: parseModelLines(form.modelsText),
            enabled: true,
          })
          showToast(t('up.saved'))
          setPanel(null)
          onChanged?.()
        } catch (error) { showToast(String(error.message), 'warn') } finally { setBusy(false) }
      }

      const bind = gw?.bind ?? '127.0.0.1:8330'
      const key = gw?.key ?? ''
      const exampleModel = row.models?.[0]?.id ? `up/${row.id}/${row.models[0].id}` : `up/${row.id}/<模型id>`
      // 同总览页：默认打码，面板打开时本来就是主动操作场景，完整显示但复制按钮用完整串
      const maskedKey = key ? `${key.slice(0, 4)}…${key.slice(-4)}` : ''
      const curl = `curl http://${bind}/v1/chat/completions \\\n  -H "Authorization: Bearer ${maskedKey}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${exampleModel}","messages":[{"role":"user","content":"hi"}]}'`

      const editPanel = panel === 'edit' && form ? h('div', { className: 'ch-uppanel' },
        h('div', { className: 'ch-grid' },
          h(Field, { label: t('up.name'), value: form.name, onChange: value => setForm({ ...form, name: value }) }),
          h(Field, { label: t('up.baseURL'), value: form.baseURL, onChange: value => setForm({ ...form, baseURL: value }) }),
          h('label', { className: 'ch-field' },
            h('span', { className: 'ch-field-label' }, t('up.kind')),
            h('select', { className: 'ch-input ch-select', value: form.kind, onChange: e => setForm({ ...form, kind: e.target.value }) },
              h('option', { value: 'openai-chat' }, 'openai-chat'),
              h('option', { value: 'anthropic-messages' }, 'anthropic-messages'))),
          h(Field, { label: `${t('up.key')}（${t('up.keyKeep')}）`, value: form.apiKey, onChange: value => setForm({ ...form, apiKey: value }) })),
        h(Field, { area: true, rows: 3, label: t('up.modelsField'), value: form.modelsText, onChange: value => setForm({ ...form, modelsText: value }) }),
        h('div', { className: 'ch-row', style: { marginTop: '8px' } },
          h(Btn, { kind: 'primary', small: true, busy, disabled: !form.baseURL.trim(), onClick: save }, t('up.save')))) : null

      const localPanel = panel === 'local' ? h('div', { className: 'ch-uppanel' },
        h('pre', { className: 'ch-recipe' }, curl),
        h('div', { className: 'ch-muted' }, `model id 形如 up/${row.id}/<模型id> · Key 与网关页一致`),
        h('div', { className: 'ch-row', style: { marginTop: '6px' } }, h(CopyBtn, { text: curl }))) : null

      const rowModels = (hubModels ?? []).filter(model => model.upstreamId === row.id)
      const modelsPanel = panel === 'models' ? h('div', { className: 'ch-uppanel' },
        h('div', { className: 'ch-row', style: { marginBottom: '8px' } },
          h(Muted, null, t('ov.chips.hint')),
          rowModels.some(model => model.disabled === true) && h(Btn, { small: true, onClick: async () => {
            for (const model of rowModels.filter(row2 => row2.disabled === true)) await api('/models/toggle', { id: model.id, disabled: false }).catch(() => {})
            onChanged?.()
          } }, t('chan.model.enableAll'))),
        rowModels.length === 0 ? h('div', { className: 'ch-muted' }, t('chan.empty'))
          : h('div', { className: 'ch-rows' }, rowModels.map(model => h('div', { className: 'ch-rowline', key: model.id },
            h('div', { className: 'ch-rowline-main' },
              h('b', null, model.name),
              h(Muted, null, model.modelId),
              model.disabled === true ? h(StateBadge, { text: t('chan.model.hidden') }) : null),
            h('div', { className: 'ch-rowline-actions' },
              h(Btn, { small: true, kind: model.disabled === true ? 'primary' : undefined, onClick: () => {
                void api('/models/toggle', { id: model.id, disabled: model.disabled !== true }).then(onChanged).catch(error => showToast(String(error.message), 'warn'))
              } }, model.disabled === true ? t('chan.model.on') : t('chan.model.off'))))))) : null

      return h('div', { className: 'ch-uprow' },
        h('div', { className: 'ch-rowline' },
          h('div', { className: 'ch-rowline-main' },
            h(Dot, { state: row.enabled && row.hasKey ? 'ok' : 'off' }),
            h('b', null, row.name),
            h(Muted, null, row.kind),
            h(Muted, null, row.hasKey ? row.keyFingerprint ?? '✔' : t('up.noKey')),
            h(Muted, null, `${row.modelCount} ${t('up.models')}`)),
          h('div', { className: 'ch-rowline-actions' },
            h(Btn, { small: true, active: panel === 'models', onClick: () => setPanel(panel === 'models' ? null : 'models') },
              `${t('chan.modelsToggle')} · ${row.modelCount}`),
            h(Btn, { small: true, active: panel === 'local', onClick: () => setPanel(panel === 'local' ? null : 'local') }, t('up.local')),
            h(Btn, { small: true, active: panel === 'edit', onClick: openEdit }, t('up.edit')),
            h(Btn, { small: true, busy, onClick: async () => {
              setBusy(true)
              try { const payload = await api('/upstreams/discover', { id: row.id }); showToast(fmt('up.discovered', { n: payload.models?.length ?? 0 })); onChanged?.() } catch (error) { showToast(String(error.message), 'warn') } finally { setBusy(false) }
            } }, t('up.discover')),
            h(Btn, { small: true, onClick: async () => {
              try { await api('/upstreams/enable', { id: row.id, enabled: row.enabled === false }); onChanged?.() } catch (error) { showToast(String(error.message), 'warn') }
            } }, row.enabled === false ? t('up.enable') : t('up.disable')),
            h(Btn, { small: true, kind: 'danger', onClick: async () => {
              if (!window.confirm(t('common.confirmRemove'))) return
              try { await api('/upstreams/remove', { id: row.id }); onChanged?.() } catch (error) { showToast(String(error.message), 'warn') }
            } }, t('up.remove')))),
        editPanel,
        localPanel,
        modelsPanel)
    }

    function UpstreamsPage() {
      const [rows, setRows] = useState(null)
      const [presets, setPresets] = useState([])
      const [gw, setGw] = useState(null)
      const [hubModels, setHubModels] = useState([])
      const [custom, setCustom] = useState({ name: '', baseURL: '', kind: 'openai-chat', apiKey: '' })
      const [showCustom, setShowCustom] = useState(false)
      const [busy, setBusy] = useState(false)
      const [toast, showToast] = useToast()
      const load = useCallback(() => {
        void api('/upstreams').then(payload => setRows(payload.upstreams)).catch(() => {})
        void api('/gateway').then(setGw).catch(() => {})
        void api('/models').then(payload => setHubModels(payload.models ?? [])).catch(() => {})
      }, [])
      usePoll(load, 20_000)
      useEffect(() => { void api('/upstreams/presets').then(payload => setPresets(payload.presets ?? [])).catch(() => {}) }, [])

      const act = async (fn, okText) => {
        setBusy(true)
        try { await fn(); if (okText) showToast(okText); load() } catch (error) { showToast(String(error.message), 'warn') } finally { setBusy(false) }
      }

      const customCard = h(Card, { title: t('up.custom'), accent: '#9d5cff' },
        h('div', { className: 'ch-row' },
          h(Btn, { small: true, onClick: () => setShowCustom(!showCustom) }, showCustom ? '−' : '+')),
        showCustom ? h('div', null,
          h('div', { className: 'ch-grid' },
            h(Field, { label: t('up.name'), value: custom.name, onChange: value => setCustom({ ...custom, name: value }) }),
            h(Field, { label: t('up.baseURL'), value: custom.baseURL, onChange: value => setCustom({ ...custom, baseURL: value }), placeholder: 'https://…/v1' }),
            h('label', { className: 'ch-field' },
              h('span', { className: 'ch-field-label' }, t('up.kind')),
              h('select', { className: 'ch-input ch-select', value: custom.kind, onChange: e => setCustom({ ...custom, kind: e.target.value }) },
                h('option', { value: 'openai-chat' }, 'openai-chat'),
                h('option', { value: 'anthropic-messages' }, 'anthropic-messages'))),
            h(Field, { label: t('up.key'), value: custom.apiKey, onChange: value => setCustom({ ...custom, apiKey: value }) })),
          h(Btn, { kind: 'primary', small: true, busy, disabled: !custom.baseURL.trim(), onClick: () => act(async () => {
            await api('/upstreams/save', { ...custom, baseURL: custom.baseURL.trim() })
            setCustom({ name: '', baseURL: '', kind: 'openai-chat', apiKey: '' })
            setShowCustom(false)
          }, t('up.saved')) }, t('up.save'))) : null)

      const listCard = h(Card, { title: `${t('tab.upstreams')} · ${rows?.length ?? 0}` },
        rows === null ? h('div', { className: 'ch-muted ch-pad' }, t('common.loading'))
          : rows.length === 0 ? h('div', { className: 'ch-muted ch-pad' }, t('up.desc'))
            : h('div', { className: 'ch-rows' }, rows.map(row => h(UpstreamRow, { key: row.id, row, gw, hubModels, onChanged: load, showToast }))))

      return h('div', { className: 'ch-stack' },
        h('div', { className: 'ch-muted' }, t('up.desc')),
        h('div', { className: 'ch-cards-grid' }, presets.map(preset => h(PresetCard, { key: preset.id, preset, onSaved: load }))),
        customCard,
        listCard,
        h(Toast, { toast }))
    }

