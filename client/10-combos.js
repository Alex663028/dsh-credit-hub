    // ── 降级链 ─────────────────────────────────────────────────────────────────
    /** 熔断器状态卡（优先级二）：状态/连续失败/冷却剩余/失败分类/探测次数 + 手动重置。 */
    function BreakerCard({ showToast }) {
      const [rows, setRows] = useState(null)
      const [confirming, setConfirming] = useState(false)
      const load = useCallback(() => { void api('/breaker').then(payload => setRows(payload.breaker ?? {})).catch(() => {}) }, [])
      usePoll(load, 10_000)

      const labels = {
        closed: { text: '正常', accent: '#31b573' },
        open: { text: '已熔断', accent: '#e05252' },
        'half-open': { text: '半开恢复中', accent: '#e0a13d' },
      }
      const resetAll = async () => {
        try { await api('/breaker/reset', { ids: [] }); showToast('熔断状态已重置'); load() } catch (error) { showToast(String(error.message), 'warn') }
      }
      const entries = Object.entries(rows ?? {})
      return h(Card, { title: `成员健康度 · ${entries.filter(([, r]) => r.state !== 'closed').length} 个非正常`, accent: '#e05252' },
        entries.length === 0 ? h('div', { className: 'ch-muted' }, '所有成员正常（无熔断记录）')
          : h('div', { className: 'ch-rows' }, entries.map(([id, row]) => {
            const meta = labels[row.state] ?? { text: row.state, accent: '#8a93a8' }
            return h('div', { className: 'ch-rowline', key: id },
              h('div', { className: 'ch-rowline-main' },
                h('span', { className: 'ch-accent', style: { background: meta.accent } }),
                h('b', null, id),
                h('span', { style: { color: meta.accent, fontWeight: 600 } }, meta.text),
                h(Muted, null, `连续失败 ${row.consecutiveFails ?? 0}`),
                row.cooldownRemainingMs ? h(Muted, null, `冷却剩 ${Math.ceil(row.cooldownRemainingMs / 1000)}s`) : null,
                row.probes ? h(Muted, null, `探测 ${row.probes} 次`) : null,
                row.lastCategory ? h('span', { className: 'ch-error' }, row.lastCategory) : null,
                row.lastError ? h('span', { className: 'ch-error', title: row.lastError }, '⚠') : null),
              h('div', { className: 'ch-rowline-actions' },
                row.state !== 'closed' ? h(Btn, { small: true, onClick: async () => {
                  try { await api('/breaker/reset', { ids: [id] }); showToast(`${id} 已重置`); load() } catch (error) { showToast(String(error.message), 'warn') }
                } }, '手动恢复') : null))
          })),
        entries.length > 0 ? h('div', { className: 'ch-row', style: { marginTop: '8px' } },
          confirming
            ? [h(Muted, { key: 'q' }, '确认重置全部熔断？冷却中的成员会立即回到轮转。'),
               h(Btn, { key: 'y', small: true, kind: 'danger', onClick: () => { setConfirming(false); resetAll() } }, '确认'),
               h(Btn, { key: 'n', small: true, onClick: () => setConfirming(false) }, '取消')]
            : h(Btn, { small: true, onClick: () => setConfirming(true) }, '重置全部')) : null)
    }

    function CombosPage() {
      const [rows, setRows] = useState(null)
      const [models, setModels] = useState([])
      const [draft, setDraft] = useState({ name: '', strategy: 'fallback', chain: [] })
      const [toast, showToast] = useToast()
      const load = useCallback(() => {
        void api('/combos').then(payload => setRows(payload.combos)).catch(() => {})
        void api('/models').then(payload => setModels(payload.models ?? [])).catch(() => {})
      }, [])
      usePoll(load, 15_000)

      const saveAll = async list => {
        try {
          const payload = await api('/combos/save', { combos: list })
          setRows(payload.combos)
          showToast(t('common.ok'))
        } catch (error) { showToast(`${t('common.failed')}: ${error.message}`, 'warn') }
      }

      const addModel = modelId => {
        if (!modelId || draft.chain.includes(modelId)) return
        setDraft({ ...draft, chain: [...draft.chain, modelId] })
      }
      const move = (index, delta) => {
        const chain = [...draft.chain]
        const target = index + delta
        if (target < 0 || target >= chain.length) return
        ;[chain[index], chain[target]] = [chain[target], chain[index]]
        setDraft({ ...draft, chain })
      }

      const builder = h(Card, { title: t('combo.add'), accent: '#9d5cff' },
        h('div', { className: 'ch-grid' },
          h(Field, { label: t('combo.name'), value: draft.name, onChange: value => setDraft({ ...draft, name: value }) }),
          h('label', { className: 'ch-field' },
            h('span', { className: 'ch-field-label' }, t('tab.combos')),
            h('select', { className: 'ch-input ch-select', value: draft.strategy, onChange: e => setDraft({ ...draft, strategy: e.target.value }) },
              h('option', { value: 'fallback' }, t('combo.strategy.fallback')),
              h('option', { value: 'round-robin' }, t('combo.strategy.round'))))),
        h('div', { className: 'ch-row', style: { marginBottom: '8px' } },
          h('select', {
            className: 'ch-input ch-select ch-grow', value: '',
            onChange: e => { addModel(e.target.value); e.target.value = '' },
          },
            h('option', { value: '' }, t('combo.pick')),
            models.filter(model => !draft.chain.includes(model.id)).map(model => h('option', { key: model.id, value: model.id }, model.id)))),
        draft.chain.length > 0 ? h('div', { className: 'ch-chainlist' }, draft.chain.map((modelId, index) => h('div', { className: 'ch-rowline', key: modelId },
          h('div', { className: 'ch-rowline-main' }, h('span', { className: 'ch-onb-num' }, index + 1), h('code', null, modelId)),
          h('div', { className: 'ch-rowline-actions' },
            h(Btn, { small: true, onClick: () => move(index, -1), disabled: index === 0 }, '↑'),
            h(Btn, { small: true, onClick: () => move(index, 1), disabled: index === draft.chain.length - 1 }, '↓'),
            h(Btn, { small: true, kind: 'danger', onClick: () => setDraft({ ...draft, chain: draft.chain.filter((_, at) => at !== index) }) }, '×'))))) : null,
        h('div', { className: 'ch-row', style: { marginTop: '10px' } },
          h(Btn, { kind: 'primary', small: true, disabled: !draft.name.trim() || draft.chain.length < 2, onClick: () => {
            void saveAll([...(rows ?? []), { name: draft.name.trim(), strategy: draft.strategy, chain: draft.chain }])
            setDraft({ name: '', strategy: 'fallback', chain: [] })
          } }, t('combo.save'))))

      const listCard = h(Card, { title: t('tab.combos') },
        rows === null ? h('div', { className: 'ch-muted ch-pad' }, t('common.loading'))
          : rows.length === 0 ? h('div', { className: 'ch-muted ch-pad' }, t('combo.empty'))
            : h('div', { className: 'ch-rows' }, rows.map((row, index) => h('div', { className: 'ch-rowline', key: `${row.name}-${index}` },
              h('div', { className: 'ch-rowline-main' },
                h('b', null, `combo/${row.name}`),
                h(Muted, null, row.strategy),
                h('span', { className: 'ch-chain' }, (row.chain ?? []).join(' → '))),
              h('div', { className: 'ch-rowline-actions' },
                h(Btn, { small: true, kind: 'danger', onClick: () => { if (!window.confirm(t('common.confirmRemove'))) return; void saveAll(rows.filter((_, at) => at !== index)) } }, t('chan.remove')))))))

      return h('div', { className: 'ch-stack' },
        h('div', { className: 'ch-muted' }, t('combo.hint')),
        h(Notice, { text: t('combo.scope') }),
        builder,
        listCard,
        h(BreakerCard, { showToast }),
        h(Toast, { toast }))
    }

