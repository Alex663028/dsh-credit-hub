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
.ch-root{font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary,#1a2332);max-width:1020px}
.ch-nav{display:flex;gap:4px;margin-bottom:14px;flex-wrap:wrap;position:sticky;top:0;z-index:5;background:inherit;padding:4px 0}
.ch-navbtn{border:0;background:transparent;color:var(--dsw-alias-label-secondary,#5a6472);opacity:.85;padding:7px 15px;border-radius:9px;cursor:pointer;font-size:13px;transition:all .15s}
.ch-navbtn:hover{color:var(--dsw-alias-label-primary,#1a2332);background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.08))}
.ch-navbtn.active{background:var(--dsw-alias-button-info-fill,#4b7bff);color:var(--dsw-alias-label-primary-inverted,#fff);opacity:1;box-shadow:0 1px 4px rgba(30,64,175,.35)}
.ch-stack{display:flex;flex-direction:column;gap:12px}
.ch-card{background:var(--dsw-alias-card-fill,#f6f8fb);border:1px solid var(--dsw-alias-border-l3,rgba(60,80,120,.18));border-radius:14px;padding:14px 16px;box-shadow:0 1px 2px rgba(15,17,21,.04)}
.ch-card-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:10px;flex-wrap:wrap}
.ch-card-title{font-weight:600;font-size:13px;color:var(--dsw-alias-label-primary,#1a2332);display:flex;align-items:center;gap:8px}
.ch-accent{display:inline-block;width:8px;height:8px;border-radius:50%;flex:none}
.ch-org{color:var(--dsw-alias-label-tertiary,#7a8494);font-size:12px}
.ch-pad{padding:6px 0}
.ch-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.ch-stat{background:var(--dsw-alias-card-fill,#f6f8fb);border:1px solid var(--dsw-alias-border-l3,rgba(60,80,120,.18));border-radius:12px;padding:11px 13px}
.ch-stat-value{font-size:16px;font-weight:600;color:var(--dsw-alias-label-primary,#1a2332);word-break:break-all}
.ch-stat-label{color:var(--dsw-alias-label-secondary,#5a6472);font-size:12px;margin-top:3px}
.ch-stat-sub{color:var(--dsw-alias-label-tertiary,#7a8494);font-size:11px;margin-top:1px}
.ch-grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:10px}
.ch-toggles{display:flex;gap:18px;align-items:center;flex-wrap:wrap}
.ch-toggle{display:inline-flex;gap:7px;align-items:center;cursor:pointer;user-select:none}
.ch-switch{width:32px;height:18px;border-radius:9px;background:color-mix(in srgb,var(--dsw-alias-label-tertiary,#7a8494) 45%,transparent);position:relative;transition:background .15s;flex:none}
.ch-switch.on{background:var(--dsw-alias-button-info-fill,#4b7bff)}
.ch-knob{position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-label-on-color,#fff);transition:left .15s}
.ch-switch.on .ch-knob{left:16px}
.ch-toggle-label{font-size:12.5px;color:var(--dsw-alias-label-primary,#1a2332)}
.ch-btn{border:1px solid var(--dsw-alias-border-l4,rgba(60,80,120,.24));background:color-mix(in srgb,var(--dsw-static-deepseek-500,#4b7bff) 9%,transparent);color:var(--dsw-alias-label-primary,#1a2332);border-radius:9px;padding:7px 14px;cursor:pointer;font-size:13px;transition:background .15s,border-color .15s}
.ch-btn:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-static-deepseek-500,#4b7bff) 18%,transparent);border-color:var(--dsw-static-deepseek-500,#4b7bff)}
.ch-btn:disabled{opacity:.45;cursor:default}
.ch-btn-sm{padding:3px 10px;font-size:12px}
.ch-btn-primary{background:var(--dsw-alias-button-info-fill,#4b7bff);color:var(--dsw-alias-label-primary-inverted,#fff);border-color:transparent;box-shadow:0 1px 4px rgba(30,64,175,.3)}
.ch-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-info-hover,#3a66e0)}
.ch-btn-danger{background:color-mix(in srgb,var(--dsw-alias-state-error-secondary,#e5484d) 13%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-error-secondary,#e5484d) 40%,transparent);color:var(--dsw-alias-state-error-secondary,#e5484d)}
.ch-btn-danger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-secondary,#e5484d) 24%,transparent)}
.ch-input{background:var(--dsw-specific-input-major,var(--dsw-alias-bg-base,#fff));border:1px solid var(--dsw-alias-border-l3,rgba(60,80,120,.2));color:var(--dsw-alias-label-primary,#1a2332);border-radius:9px;padding:7px 11px;font-size:13px;width:100%;box-sizing:border-box}
.ch-input:focus{outline:none;border-color:var(--dsw-static-deepseek-500,#4b7bff);box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-static-deepseek-500,#4b7bff) 22%,transparent)}
.ch-select{width:auto;min-width:130px}
.ch-grow{flex:1;min-width:120px;width:auto}
.ch-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-bottom:10px}
.ch-field{display:flex;flex-direction:column;gap:4px}
.ch-field-label{color:var(--dsw-alias-label-secondary,#5a6472);font-size:12px}
.ch-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.ch-rows{display:flex;flex-direction:column;gap:6px}
.ch-uprow{display:flex;flex-direction:column;gap:6px}
.ch-uppanel{background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base,#fff));border:1px dashed var(--dsw-alias-border-l4,rgba(60,80,120,.28));border-radius:10px;padding:10px 12px}
.ch-rowline{display:flex;justify-content:space-between;gap:10px;align-items:center;background:var(--dsw-alias-bg-module-platform,#eef1f6);border-radius:10px;padding:8px 12px;flex-wrap:wrap}
.ch-rowline-main{display:flex;gap:8px;align-items:center;flex-wrap:wrap;min-width:0}
.ch-rowline-actions{display:flex;gap:5px;flex-wrap:wrap}
.ch-chain{word-break:break-all;font-family:ui-monospace,monospace;font-size:12px;color:var(--dsw-alias-label-tertiary,#7a8494)}
.ch-chainlist{display:flex;flex-direction:column;gap:6px;margin-top:4px}
.ch-dot{width:8px;height:8px;border-radius:50%;background:var(--dsw-static-neutral-bluish-400,#7a8494);flex:none}
.ch-dot-ok{background:var(--dsw-alias-state-success-primary,#22c55e);box-shadow:0 0 6px color-mix(in srgb,var(--dsw-alias-state-success-primary,#22c55e) 60%,transparent)}
.ch-dot-dead{background:var(--dsw-alias-state-error-secondary,#f24a4a)}
.ch-dot-cooling,.ch-dot-warn{background:var(--dsw-alias-state-warn-secondary,#f7ad31)}
.ch-badge{font-size:11px;border-radius:7px;padding:2px 8px;background:var(--dsw-alias-bg-module-platform,#eef1f6);color:var(--dsw-alias-label-secondary,#5a6472);font-family:ui-monospace,monospace}
.ch-badge-ok{background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#22c55e) 16%,transparent);color:var(--dsw-alias-state-success-primary,#22c55e)}
.ch-badge-dead,.ch-badge-off{background:color-mix(in srgb,var(--dsw-alias-state-error-secondary,#f24a4a) 14%,transparent);color:var(--dsw-alias-state-error-secondary,#f24a4a)}
.ch-chips{display:flex;flex-wrap:wrap;gap:6px}
.ch-chip{background:var(--dsw-alias-bg-module-platform,#eef1f6);border:1px solid var(--dsw-alias-border-l1,rgba(60,80,120,.1));border-radius:7px;padding:3px 9px;font-size:12px;color:var(--dsw-alias-label-secondary,#5a6472);font-family:ui-monospace,monospace;transition:background .15s}
.ch-chip-btn{cursor:pointer}
.ch-chip-btn:hover{background:color-mix(in srgb,var(--dsw-static-deepseek-500,#4b7bff) 18%,transparent);color:var(--dsw-alias-label-primary,#1a2332)}
.ch-chip-off{opacity:.45;text-decoration:line-through}
.ch-notice{border-radius:10px;padding:9px 12px;font-size:12.5px;background:color-mix(in srgb,var(--dsw-static-deepseek-500,#4b7bff) 9%,transparent);border:1px solid color-mix(in srgb,var(--dsw-static-deepseek-500,#4b7bff) 26%,transparent);color:var(--dsw-alias-label-primary,#1a2332);margin-bottom:8px}
.ch-notice-ok{background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#22c55e) 12%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#22c55e) 32%,transparent)}
.ch-notice-warn{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#f59e0b) 12%,transparent);border:1px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary,#f59e0b) 38%,transparent)}
.ch-risk{margin-top:10px;font-size:11.5px;color:var(--dsw-alias-label-tertiary,#7a8494);line-height:1.5}
.ch-cards-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px}
.ch-onb{background:linear-gradient(135deg,color-mix(in srgb,var(--dsw-static-deepseek-450,#4b7bff) 12%,transparent),color-mix(in srgb,var(--dsw-static-violet-600,#7c3aed) 10%,transparent));border:1px solid color-mix(in srgb,var(--dsw-static-deepseek-450,#4b7bff) 34%,transparent);border-radius:14px;padding:14px 16px}
.ch-onb-title{font-weight:600;color:var(--dsw-alias-label-primary,#1a2332);margin-bottom:8px}
.ch-onb-step{display:flex;gap:8px;align-items:baseline;margin:5px 0;font-size:12.5px}
.ch-onb-num{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;border-radius:50%;background:var(--dsw-alias-button-info-fill,#4b7bff);color:var(--dsw-alias-label-primary-inverted,#fff);font-size:11px;flex:none;text-align:center;padding:0 4px;box-sizing:border-box}
.ch-onb-actions{display:flex;gap:8px;margin-top:10px}
.ch-recipe{background:var(--dsw-alias-markdown-code-block,#eef2f7);border:1px solid var(--dsw-alias-border-l3,rgba(60,80,120,.16));color:var(--dsw-alias-label-primary,#1a2332);border-radius:10px;padding:10px 12px;font-family:ui-monospace,monospace;font-size:12px;overflow:auto;white-space:pre-wrap;word-break:break-all;margin:0 0 8px}
.ch-kv{display:flex;gap:10px;align-items:center;margin-top:8px;flex-wrap:wrap}
.ch-kv-label{color:var(--dsw-alias-label-secondary,#5a6472);font-size:12px;min-width:60px}
.ch-muted{color:var(--dsw-alias-label-tertiary,#7a8494);font-size:12px}
.ch-error{color:var(--dsw-alias-state-error-secondary,#f24a4a)}
.ch-credit{font-family:ui-monospace,monospace;font-size:12px;color:var(--dsw-alias-state-success-primary,#1aab5c)}
.ch-link{border:0;background:transparent;color:var(--dsw-alias-link,#4b7bff);cursor:pointer;font-size:12px;padding:0}
.ch-link:hover{text-decoration:underline}
.ch-import{margin:10px 0;border-top:1px dashed var(--dsw-alias-border-l4,rgba(60,80,120,.26));padding-top:10px}
.ch-waiting{font-size:12px;opacity:.8;animation:ch-pulse 1.4s ease-in-out infinite}
@keyframes ch-pulse{50%{opacity:.35}}
.ch-toast{position:fixed;right:18px;bottom:18px;background:var(--dsw-alias-toast-bg,#33373f);border:1px solid color-mix(in srgb,var(--dsw-static-deepseek-400,#7aaaff) 40%,transparent);color:var(--dsw-alias-toast-label,#fff);border-radius:10px;padding:9px 15px;font-size:12.5px;z-index:99;max-width:380px;box-shadow:0 4px 16px rgba(0,0,0,.25)}
.ch-toast-warn{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-secondary,#f7ad31) 60%,transparent)}
.ch-logs{max-height:340px;overflow:auto;display:flex;flex-direction:column;gap:2px;font-family:ui-monospace,monospace;font-size:12px;background:var(--dsw-alias-markdown-code-block,#eef2f7);border:1px solid var(--dsw-alias-border-l3,rgba(60,80,120,.16));border-radius:10px;padding:6px 8px}
.ch-log{padding:3px 2px;display:flex;gap:10px}
.ch-log-warn{color:var(--dsw-alias-state-warn-secondary,#f7ad31)}
.ch-log-error{color:var(--dsw-alias-state-error-secondary,#f24a4a)}
.ch-log-time{color:var(--dsw-alias-label-tertiary,#7a8494);flex:none}
@media (prefers-reduced-motion: reduce){.ch-waiting{animation:none}}
`

