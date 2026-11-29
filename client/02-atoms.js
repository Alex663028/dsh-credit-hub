    // ── atoms ──────────────────────────────────────────────────────────────────
    const Card = props => h('div', { className: `ch-card${props.className ? ` ${props.className}` : ''}` },
      props.title ? h('div', { className: 'ch-card-head' },
        h('div', { className: 'ch-card-title' },
          props.accent ? h('span', { className: 'ch-accent', style: { background: props.accent } }) : null,
          props.title,
          props.badge),
        props.actions) : null,
      props.children)

    const Btn = props => h('button', {
      className: `ch-btn${props.small ? ' ch-btn-sm' : ''}${props.kind ? ` ch-btn-${props.kind}` : ''}${props.active ? ' ch-btn-active' : ''}`,
      onClick: props.onClick, disabled: props.disabled === true || props.busy === true,
      title: props.title,
    }, props.busy === true ? '…' : props.children)

    const Toggle = props => h('label', { className: 'ch-toggle' },
      h('span', { className: `ch-switch${props.checked ? ' on' : ''}`, onClick: () => props.onChange(!props.checked) },
        h('span', { className: 'ch-knob' })),
      h('span', { className: 'ch-toggle-label', onClick: () => props.onChange(!props.checked) }, props.label))

    const Field = props => h('label', { className: 'ch-field' },
      props.label ? h('span', { className: 'ch-field-label' }, props.label) : null,
      props.area
        ? h('textarea', { className: 'ch-input', value: props.value, onChange: e => props.onChange(e.target.value), rows: props.rows ?? 2, placeholder: props.placeholder ?? '' })
        : h('input', { className: 'ch-input', type: props.type ?? 'text', value: props.value, onChange: e => props.onChange(e.target.value), placeholder: props.placeholder ?? '' }))

    const Dot = ({ state }) => h('span', { className: `ch-dot ch-dot-${state ?? 'off'}` })
    const StateBadge = ({ state, text }) => h('span', { className: `ch-badge ch-badge-${state ?? 'off'}` }, text ?? state)
    const Muted = props => h('span', { className: 'ch-muted' }, props.children)

    const useToast = () => {
      const [toast, setToast] = useState(null)
      const timer = useRef(null)
      const show = useCallback((text, kind = 'ok') => {
        setToast({ text: String(text), kind })
        clearTimeout(timer.current)
        timer.current = setTimeout(() => setToast(null), 3600)
      }, [])
      return [toast, show]
    }

    const Notice = props => props.text ? h('div', { className: `ch-notice ch-notice-${props.kind ?? 'info'}` }, props.text) : null

    const Toast = ({ toast }) => toast ? h('div', { className: `ch-toast ch-toast-${toast.kind}` }, toast.text) : null

    const CopyBtn = ({ text, small = true }) => {
      const [done, setDone] = useState(false)
      return h(Btn, {
        small, onClick: async () => {
          try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500) } catch {}
        },
      }, done ? `✔ ${t('ov.copied')}` : t('ov.copy'))
    }

    /** 每 interval 自动轮询；tab 不可见时暂停；offset 错峰（多卡不同相位）。
     * 在途保护：上一次 fn 还没返回时不再次发起，避免慢请求堆积与乱序覆盖。 */
    const usePoll = (fn, ms, offset = 0) => {
      const saved = useRef(fn)
      saved.current = fn
      const inFlight = useRef(false)
      useEffect(() => {
        let alive = true
        let timer = null
        const tick = () => {
          if (!alive || document.visibilityState === 'hidden') return
          if (inFlight.current) return // 上一次还没回来：本轮跳过
          inFlight.current = true
          try {
            const result = saved.current?.()
            Promise.resolve(result).catch(() => {}).then(() => { inFlight.current = false })
          } catch { inFlight.current = false }
        }
        const kickoff = setTimeout(() => { tick(); timer = setInterval(tick, ms) }, offset)
        return () => { alive = false; clearTimeout(kickoff); if (timer) clearInterval(timer) }
      }, [ms, offset])
    }

