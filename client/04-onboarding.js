    // ── onboarding ─────────────────────────────────────────────────────────────
    const Onboarding = ({ settings, onSettings, goTab }) => {
      if (settings?.onboardingSeen === true) return null
      const step = (n, text) => h('div', { className: 'ch-onb-step' },
        h('span', { className: 'ch-onb-num' }, n), h('span', null, text))
      return h('div', { className: 'ch-onb' },
        h('div', { className: 'ch-onb-title' }, `✦ ${t('onb.title')}`),
        step(1, t('onb.s1')),
        step(2, t('onb.s2')),
        step(3, t('onb.s3')),
        h('div', { className: 'ch-onb-actions' },
          h(Btn, { kind: 'primary', onClick: () => goTab('channels') }, t('onb.go')),
          h(Btn, { small: true, onClick: () => onSettings({ onboardingSeen: true }) }, t('onb.done'))))
    }

