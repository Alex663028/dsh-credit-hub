    // ── 桥接渠道模型开关（宿主注册 provider：deepseek-account/tokenrhythm/…） ──
    function BridgeModelsCard({ hubModels }) {
      const [toast, showToast] = useToast()
      const grouped = {}
      for (const model of (hubModels ?? []).filter(row => row.id.startsWith('pk/'))) {
        ;(grouped[model.provider] ??= []).push(model)
      }
      const providers = Object.keys(grouped).sort()
      if (providers.length === 0) return null
      const toggle = async model => {
        try {
          await api('/models/toggle', { id: model.id, disabled: model.disabled !== true })
          showToast(model.disabled !== true ? `${model.id} 已隐藏` : `${model.id} 已恢复`)
        } catch (error) { showToast(String(error.message), 'warn') }
      }
      return h(Card, { title: t('bridge.title'), accent: '#7a6cf0', badge: h('span', { className: 'ch-org' }, t('bridge.hint')) },
        h('div', { className: 'ch-rows' }, providers.map(provider => h('div', { className: 'ch-uppanel', key: provider },
          h('div', { className: 'ch-row', style: { marginBottom: '8px' } }, h('b', null, provider)),
          // grouped[provider] 本身就是模型数组（上面按 provider 分桶），不是 {models: [...]}
          h('div', { className: 'ch-rows' }, grouped[provider].map(model => h('div', { className: 'ch-rowline', key: model.id },
            h('div', { className: 'ch-rowline-main' },
              h('code', null, model.modelId ?? model.id),
              model.disabled === true ? h(StateBadge, { text: t('chan.model.hidden') }) : null),
            h('div', { className: 'ch-rowline-actions' },
              h(Btn, { small: true, kind: model.disabled === true ? 'primary' : undefined, onClick: () => toggle(model) },
                model.disabled === true ? t('chan.model.on') : t('chan.model.off'))))))))),
        h(Toast, { toast }))
    }

