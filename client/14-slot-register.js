    // ── slot 注册 ──────────────────────────────────────────────────────────────
    //
    // 每个挂载点独立 try：任一槽位在当前 Harness 版本里不存在或选项不被接受，
    // 都只损失那一个入口，绝不能连累设置页本身（宿主对槽位注册是严格校验的，
    // 未知选项会抛错；此前 plugins.item 抛错把后面的 settings.section 一起带走，
    // 表现就是「设置里找不到积分汇通」）。
    //
    // 只传各槽位声明过的选项（id/key、order、label）；locale 走 t() 已经本地化，
    // 不需要额外选项。
    const mount = (ctx, slot, options, component) => {
      try {
        ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, ...options }, component))
        return true
      } catch (error) {
        try { console.warn(`[credit-hub] 槽位 ${slot} 挂载失败：`, error) } catch {}
        return false
      }
    }

    let applied = false
    const apply = ctx => {
      if (applied) return          // 幂等：重复 apply 不重复注册槽位
      applied = true
      // ① 设置页主入口：「设置 → 积分汇通」（settings.section，list 槽）
      mount(ctx, 'settings.section', {
        id: 'credit-hub',
        order: 36,
        label: () => t('nav'),
      }, () => h(SettingsPage, { ctx }))

      // ② 插件详情页：本 bundle 的配置区（plugins.bundle.config，keyed 槽，
      //    key 必须是包名）。只认 view: 'page'，其余视图不渲染自己那一份。
      mount(ctx, 'plugins.bundle.config', {
        key: 'dsh-credit-hub',
        label: () => t('nav'),
      }, function CreditHubBundleConfig(props) {
        if (props?.view !== undefined && props.view !== 'page') return null
        return h(SettingsPage, { ctx })
      })
    }

    /** 测试钩子：渲染冒烟直接渲染各 tab 页面（不影响产品路径）。 */
    const testSettings = { enabled: true, gatewayEnabled: true, accountPack: 'on', autoCheckin: false, onboardingSeen: true, gatewayPort: 8330 }
    const __renderTest = {
      createElement: () => h(SettingsPage, {}),
      pages: {
        overview: () => h(Overview, { settings: testSettings, onSettings: () => {}, goTab: () => {} }),
        channels: () => h(ChannelsPage, {}),
        upstreams: () => h(UpstreamsPage),
        combos: () => h(CombosPage),
        gateway: () => h(GatewayPage, { settings: testSettings, onSettings: () => {} }),
        logs: () => h(LogsPage),
      },
      // 子组件直测：页面在「数据已加载」的第二次渲染才暴露的崩溃（首帧空态
      // 走 early-return 不执行那条路径），必须用带数据的 props 单独覆盖。
      components: {
        BridgeModelsCard,
        PackChannelCard,
        WorkBuddyCard,
      },
    }

    return { apply, inject: ['slots', 'locale'], name: 'credit-hub', __renderTest }
  },
  }

  let retries = 0
  const attempt = () => {
    const loader = window.__ModuleLoader__
    if (loader && typeof loader.load === 'function') {
      try {
        loader.load(descriptor)
      } catch (error) {
        console.error(`[credit-hub] ModuleLoader.load 抛错，撤销幂等标记以便后续注入重试：${error?.message ?? error}`)
        delete window[FLAG]
      }
      return
    }
    retries += 1
    if (retries === 1) console.error('[credit-hub] window.__ModuleLoader__ 不可用，将在有限次数内重试注册')
    if (retries > MAX_RETRY) {
      console.error(`[credit-hub] __ModuleLoader__ 在 ${MAX_RETRY} 次重试（每次 ${RETRY_MS}ms）后仍不可用，放弃本轮注册：factory 未执行、设置页入口不会出现`)
      // 撤销标记：宿主可能在更晚才把 ModuleLoader 挂上，后续注入要能重新排队重试
      delete window[FLAG]
      return
    }
    setTimeout(attempt, RETRY_MS)
  }
  attempt()
})()
