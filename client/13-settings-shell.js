    // ── 页面壳 ─────────────────────────────────────────────────────────────────
    function SettingsPage(props) {
      const [tab, setTab] = useState('overview')
      const [settings, setSettings] = useState(null)
      const [toast, showToast] = useToast()
      const load = useCallback(() => { void api('/settings').then(payload => setSettings(payload.settings ?? {})).catch(() => {}) }, [])
      useEffect(load, [load])
      const patch = async change => {
        setSettings(current => ({ ...current, ...change }))
        try { const payload = await api('/settings', change); setSettings(payload.settings ?? {}) } catch (error) {
          showToast(`${t('common.failed')}: ${error.message}`, 'warn')
          load()
        }
      }
      const tabs = [
        ['overview', t('tab.overview')],
        ['channels', t('tab.channels')],
        ['upstreams', t('tab.upstreams')],
        ['combos', t('tab.combos')],
        ['gateway', t('tab.gateway')],
        ['logs', t('tab.logs')],
      ]
      const goTab = id => setTab(id)
      const page = settings === null ? h('div', { className: 'ch-muted ch-pad' }, t('common.loading'))
        : tab === 'overview' ? h(Overview, { settings, onSettings: patch, goTab, ctx: props?.ctx })
          : tab === 'channels' ? h(ChannelsPage, { ctx: props?.ctx })
            : tab === 'upstreams' ? h(UpstreamsPage)
              : tab === 'combos' ? h(CombosPage)
                : tab === 'gateway' ? h(GatewayPage, { settings, onSettings: patch })
                  : h(LogsPage)
      return h('div', { className: 'ch-root' },
        h('style', null, STYLES),
        h('div', { className: 'ch-nav' }, tabs.map(([id, label]) => h('button', {
          key: id, className: `ch-navbtn${tab === id ? ' active' : ''}`, onClick: () => setTab(id),
        }, label))),
        page,
        h(Toast, { toast }))
    }

    const STYLES = `
.ch-root{font-size:13px;color:var(--ch-fg,#d8dee9);max-width:1020px}
.ch-nav{display:flex;gap:4px;margin-bottom:14px;flex-wrap:wrap;position:sticky;top:0;z-index:5;background:inherit;padding:4px 0}
.ch-navbtn{border:0;background:transparent;color:inherit;opacity:.6;padding:7px 15px;border-radius:9px;cursor:pointer;font-size:13px;transition:all .15s}
.ch-navbtn:hover{opacity:.9;background:rgba(120,140,255,.1)}
.ch-navbtn.active{background:linear-gradient(135deg,rgba(75,123,255,.25),rgba(157,92,255,.2));opacity:1}
.ch-stack{display:flex;flex-direction:column;gap:12px}
.ch-card{background:rgba(128,140,170,.07);border:1px solid rgba(128,140,170,.14);border-radius:14px;padding:14px 16px}
.ch-card-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:10px;flex-wrap:wrap}
.ch-card-title{font-weight:600;font-size:13px;display:flex;align-items:center;gap:8px}
.ch-accent{display:inline-block;width:8px;height:8px;border-radius:50%;flex:none}
.ch-org{opacity:.55;font-size:12px}
.ch-pad{padding:6px 0}
.ch-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.ch-stat{background:rgba(128,140,170,.07);border:1px solid rgba(128,140,170,.1);border-radius:12px;padding:11px 13px}
.ch-stat-value{font-size:16px;font-weight:600;word-break:break-all}
.ch-stat-label{opacity:.55;font-size:12px;margin-top:3px}
.ch-stat-sub{opacity:.4;font-size:11px;margin-top:1px}
.ch-grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:10px}
.ch-toggles{display:flex;gap:18px;align-items:center;flex-wrap:wrap}
.ch-toggle{display:inline-flex;gap:7px;align-items:center;cursor:pointer;user-select:none}
.ch-switch{width:32px;height:18px;border-radius:9px;background:rgba(128,140,170,.3);position:relative;transition:background .15s;flex:none}
.ch-switch.on{background:#4b7bff}
.ch-knob{position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;transition:left .15s}
.ch-switch.on .ch-knob{left:16px}
.ch-toggle-label{font-size:12.5px}
.ch-btn{border:1px solid rgba(128,140,170,.25);background:rgba(120,140,255,.1);color:inherit;border-radius:9px;padding:7px 14px;cursor:pointer;font-size:13px;transition:background .15s}
.ch-btn:hover:not(:disabled){background:rgba(120,140,255,.2)}
.ch-btn:disabled{opacity:.45;cursor:default}
.ch-btn-sm{padding:3px 10px;font-size:12px}
.ch-btn-primary{background:linear-gradient(135deg,rgba(75,123,255,.35),rgba(157,92,255,.3));border-color:rgba(120,140,255,.4)}
.ch-btn-danger{background:rgba(255,100,100,.12);border-color:rgba(255,100,100,.25)}
.ch-btn-danger:hover:not(:disabled){background:rgba(255,100,100,.22)}
.ch-input{background:rgba(0,0,0,.25);border:1px solid rgba(128,140,170,.22);color:inherit;border-radius:9px;padding:7px 11px;font-size:13px;width:100%;box-sizing:border-box}
.ch-input:focus{outline:none;border-color:rgba(120,140,255,.5)}
.ch-select{width:auto;min-width:130px}
.ch-grow{flex:1;min-width:120px;width:auto}
.ch-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-bottom:10px}
.ch-field{display:flex;flex-direction:column;gap:4px}
.ch-field-label{opacity:.55;font-size:12px}
.ch-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.ch-rows{display:flex;flex-direction:column;gap:6px}
.ch-uprow{display:flex;flex-direction:column;gap:6px}
.ch-uppanel{background:rgba(0,0,0,.14);border:1px dashed rgba(128,140,170,.25);border-radius:10px;padding:10px 12px}
.ch-rowline{display:flex;justify-content:space-between;gap:10px;align-items:center;background:rgba(0,0,0,.16);border-radius:10px;padding:8px 12px;flex-wrap:wrap}
.ch-rowline-main{display:flex;gap:8px;align-items:center;flex-wrap:wrap;min-width:0}
.ch-rowline-actions{display:flex;gap:5px;flex-wrap:wrap}
.ch-chain{word-break:break-all;font-family:ui-monospace,monospace;font-size:12px;opacity:.7}
.ch-chainlist{display:flex;flex-direction:column;gap:6px;margin-top:4px}
.ch-dot{width:8px;height:8px;border-radius:50%;background:#8a93a8;flex:none}
.ch-dot-ok{background:#31b573;box-shadow:0 0 6px rgba(49,181,115,.6)}
.ch-dot-dead{background:#ff6b6b}
.ch-dot-cooling,.ch-dot-warn{background:#ffb347}
.ch-badge{font-size:11px;border-radius:7px;padding:2px 8px;background:rgba(128,140,170,.18);font-family:ui-monospace,monospace}
.ch-badge-ok{background:rgba(49,181,115,.18)}
.ch-badge-dead,.ch-badge-off{background:rgba(255,107,107,.15)}
.ch-chips{display:flex;flex-wrap:wrap;gap:6px}
.ch-chip{background:rgba(128,140,170,.14);border-radius:7px;padding:3px 9px;font-size:12px;font-family:ui-monospace,monospace;transition:background .15s}
.ch-chip-btn{cursor:pointer}
.ch-chip-btn:hover{background:rgba(120,140,255,.3)}
.ch-chip-off{opacity:.38;text-decoration:line-through}
.ch-notice{border-radius:10px;padding:9px 12px;font-size:12.5px;background:rgba(120,140,255,.09);margin-bottom:8px}
.ch-notice-ok{background:rgba(49,181,115,.12)}
.ch-notice-warn{background:rgba(255,180,80,.12);border:1px solid rgba(255,180,80,.25)}
.ch-risk{margin-top:10px;font-size:11.5px;opacity:.5;line-height:1.5}
.ch-cards-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px}
.ch-onb{background:linear-gradient(135deg,rgba(75,123,255,.14),rgba(157,92,255,.1));border:1px solid rgba(120,140,255,.3);border-radius:14px;padding:14px 16px}
.ch-onb-title{font-weight:600;margin-bottom:8px}
.ch-onb-step{display:flex;gap:8px;align-items:baseline;margin:5px 0;font-size:12.5px}
.ch-onb-num{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;border-radius:50%;background:rgba(120,140,255,.3);font-size:11px;flex:none;text-align:center;padding:0 4px;box-sizing:border-box}
.ch-onb-actions{display:flex;gap:8px;margin-top:10px}
.ch-recipe{background:rgba(0,0,0,.3);border-radius:10px;padding:10px 12px;font-family:ui-monospace,monospace;font-size:12px;overflow:auto;white-space:pre-wrap;word-break:break-all;margin:0 0 8px}
.ch-kv{display:flex;gap:10px;align-items:center;margin-top:8px;flex-wrap:wrap}
.ch-kv-label{opacity:.55;font-size:12px;min-width:60px}
.ch-muted{opacity:.55;font-size:12px}
.ch-error{color:#ff8f8f}
.ch-credit{font-family:ui-monospace,monospace;font-size:12px;color:#7ee2a8}
.ch-link{border:0;background:transparent;color:#7aa3ff;cursor:pointer;font-size:12px;padding:0}
.ch-link:hover{text-decoration:underline}
.ch-import{margin:10px 0;border-top:1px dashed rgba(128,140,170,.2);padding-top:10px}
.ch-waiting{font-size:12px;opacity:.8;animation:ch-pulse 1.4s ease-in-out infinite}
@keyframes ch-pulse{50%{opacity:.35}}
.ch-toast{position:fixed;right:18px;bottom:18px;background:rgba(30,34,48,.95);border:1px solid rgba(120,140,255,.35);border-radius:10px;padding:9px 15px;font-size:12.5px;z-index:99;max-width:380px}
.ch-toast-warn{border-color:rgba(255,180,80,.4)}
.ch-logs{max-height:340px;overflow:auto;display:flex;flex-direction:column;gap:2px;font-family:ui-monospace,monospace;font-size:12px}
.ch-log{padding:3px 2px;display:flex;gap:10px}
.ch-log-warn{color:#ffcc80}
.ch-log-error{color:#ff8f8f}
.ch-log-time{opacity:.45;flex:none}
@media (prefers-reduced-motion: reduce){.ch-waiting{animation:none}}
`

