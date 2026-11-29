/**
 * dsh-credit-hub — 积分汇通。
 *
 * Host 半身入口。装配：存储 → WorkBuddy 原生渠道 → 自填上游 → hub 适配器
 * （route `credit-hub`）→ 本地网关（OpenAI + Anthropic 兼容）→ 管理面 REST
 * （/api/credit-hub）→ vendored account-pack（可选，auto 跳过 ofm 共存场景）。
 * 除 `llm` 外全部依赖机会式读取（ctx.inject / ctx.get），缺什么降什么。
 *
 * @module index.js
 */

import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { createStores } from './src/store.js'
import { createWorkbuddyRuntime } from './src/workbuddy.js'
import { createUpstreamRuntime } from './src/aggregate.js'
import { createHubRuntime, ROUTE_MAIN } from './src/hub.js'
import { startGateway } from './src/forward.js'
import { createApiRoutes } from './src/api.js'
import { mountAccountPack } from './src/pack-mount.js'
import { createPackBridge } from './src/pack-bridge.js'
import { createWorkbuddyAdapter } from './src/workbuddy-adapter.js'
import { createRing, now } from './src/util.js'
import { createLogFile } from './src/log-file.js'
import { createProcessLock, runtimeStateReport } from './src/runtime-state.js'
import { createTaskRegistry } from './src/async-boundary.js'

const require = createRequire(import.meta.url)
// 版本号每次启动时从磁盘重读：`set_bundle` 开关重挂只重配 Loader entry，不清
// Node 的 CJS 模块缓存——缓存的 package.json 会让 /summary 显示旧版本串，
// 用户会误以为升级没生效（实际功能代码已是最新）。绕过缓存读盘即可。
const pkgPath = require.resolve('./package.json')
delete require.cache[pkgPath]
const { version } = require(pkgPath)

/**
 * 解析 schemastery：`link:` 安装时插件真实路径在工作区，Node 从真实路径回溯
 * 找不到 profile 里的 peerDeps（pnpm 明确警告过 link 不解析 peer）。这里退化为
 * 从 profile 目录显式 createRequire，让配置面板在 link 安装下也能出现。
 */
function resolveSchemastery() {
  try { return require('@deepseek-ai/schemastery') } catch {}
  const bases = [process.env.DSH_PROFILE_DIR, process.env.DSH_HOME && path.join(process.env.DSH_HOME, 'profiles')]
  for (const base of bases) {
    if (typeof base !== 'string' || base === '') continue
    try { return createRequire(path.join(base, 'noop.js'))('@deepseek-ai/schemastery') } catch {}
  }
  return undefined
}

/** schemastery 配置面（可选宿主依赖）：缺席时 Config 为 undefined，只影响
 * 宿主配置 UI 的呈现；运行态真身始终是 settings.json（config 仅作默认值层）。 */
export let Config
try {
  const SchemaMod = resolveSchemastery()
  if (!SchemaMod) throw new Error('MODULE_NOT_FOUND: @deepseek-ai/schemastery')
  const Schema = SchemaMod.default ?? SchemaMod
  Config = Schema.object({
    enabled: Schema.boolean().default(true).description('启用积分汇通模型车道'),
    gatewayEnabled: Schema.boolean().default(true).description('启用本地网关（仅回环）'),
    gatewayPort: Schema.number().default(8330).description('本地网关端口'),
    accountPack: Schema.union(['auto', 'on', 'off']).default('auto').description('渠道包模式：auto 避让 ofm / on 独立反代 / off'),
    autoCheckin: Schema.boolean().default(false).description('WorkBuddy 每日自动签到'),
    thinkingOffByDefault: Schema.boolean().default(false).description('调用方未指定思考强度时默认关思考（提升简单客户端兼容性）'),
    opencode: Schema.boolean().default(true).description('启用 OpenCode 匿名免费车道（关闭时跳过其适配器注册）'),
    packGateway: Schema.boolean().default(false).description('渠道包自带 8326 网关（单网关策略下保持关闭）'),
    diagnosticMode: Schema.union(['off', 'metrics', 'detailed']).default('metrics')
      .description('诊断数据模式：metrics 只收结构化指标（默认）；detailed 允许详细内容与上游错误原文；off 完全静默'),
  }).description('积分汇通')
} catch (error) {
  // 旧版静默吞掉：link: 协议下 peerDeps 不解析时完全无感，配置面板降级不明不白
  console.warn?.(`credit-hub: @deepseek-ai/schemastery 不可用，宿主配置面板降级（运行态不受影响）：${error?.message ?? error}`)
}

export const name = 'credit-hub'

const SETTINGS_DEFAULTS = {
  enabled: true,
  gatewayEnabled: true,
  gatewayPort: 8330,
  accountPack: 'auto',
  autoCheckin: false,
  thinkingOffByDefault: false,
  // 单网关策略：8330 已通过 pack 桥接汇总全部模型，渠道包自带的 8326
  // 本地网关默认停用（进程级 env 硬开关，pack 的 RPC 也打不开）。
  // OpenCode 匿名免费车道（apiKey 字面量 public，无需账号登录）：默认开启，
  // 模型以 pk/opencode/<model> 汇入 8330 网关；与 ofm 共存时它会自行避让。
  opencode: true,
  packGateway: false,
  // 诊断数据模式（隐私）：默认 metrics——只收结构化指标（模型/状态/字节/分类），
  // 不收任何可能含对话内容的文本。排查具体问题时再显式切 detailed。
  diagnosticMode: 'metrics',
}

/** llm 是唯一硬依赖：没有它本插件无事可做，其余服务缺席只降级单个功能。 */
export const inject = ['llm']

const SETTINGS_KEYS = ['enabled', 'gatewayEnabled', 'gatewayPort', 'accountPack', 'defaultMaxTokens', 'autoCheckin', 'onboardingSeen', 'modelDisabled', 'chainSilenceMs', 'singleSilenceMs', 'singleTurnMaxMs', 'packGateway', 'thinkingOffByDefault', 'schemaVersion', 'allowQueryKey', 'adminKey', 'diagnosticMode']

export function apply(ctx, config = {}) {
  const logger = ctx.logger ?? console
  const stores = createStores()
  // 数据目录级建议性进程锁：同一 {DSH_HOME} 起第二个实例时能检测到并告警。
  // 很多状态是进程内的（熔断/限流/refresh 单飞/渠道包挂载），双开会静默互相
  // 覆盖 settings/logs/usage，且抢 8326 端口。拿不到锁也继续启动——双开比
  // 起不来好，真正的端口冲突由 listen 的 EADDRINUSE 兜住。
  const processLock = createProcessLock({ file: path.join(stores.dir, 'instance.lock') })
  const lockResult = processLock.acquire()
  const otherInstance = lockResult.acquired === false ? lockResult.occupant : null
  // 数据格式迁移只跑一次：老版本的 checkinMarks 布尔键、缺失的 schemaVersion
  stores.migrate?.()
  // 清理旧版遗留的完整请求体诊断（v0.5.0 起只落结构指纹）：这些文件含用户对话
  // 正文，留着没有诊断价值、只有泄露风险。只在启动时删一次，不依赖「再来一次 11128」。
  try {
    const diagDir = path.join(stores.dir, 'diag')
    if (fs.existsSync(diagDir)) {
      const leftovers = fs.readdirSync(diagDir).filter(name => /^11128-body-.*\.json$/.test(name))
      for (const name of leftovers) {
        try { fs.rmSync(path.join(diagDir, name), { force: true }) } catch {}
      }
      if (leftovers.length > 0) {
        logger?.info?.(`credit-hub: 已清理 ${leftovers.length} 份旧版完整请求体诊断（含对话正文，不再产生）`)
      }
    }
  } catch {}
  // 分层配置：DEFAULTS < 宿主 config（profile patch）< settings.json。
  // settings.json 是设置页写入的**稀疏覆盖层**——首次启动不预写全量键，
  // 用户没在设置页改过的键，宿主配置面板的改动就真实生效。
  const patchConfig = config && typeof config === 'object' ? config : {}
  const settings = () => ({ ...SETTINGS_DEFAULTS, ...patchConfig, ...stores.settings.load() })
  const logRing = createRing(400)
  // 落盘日志：JSONL 追加写。旧版用 appendFileSync + statSync + renameSync 在
  // 事件循环上做磁盘 IO（网关热路径每请求数条），会拖慢 SSE 首字节；这里换成
  // 内存缓冲 + 异步批量 flush（队列有上限，溢出丢最旧并只告警一次）。
  // 第二实例（satellite）写自己的分片文件，不与主实例互相覆盖。
  const instanceId = otherInstance === null ? 'primary' : `satellite-${process.pid}`
  // 在飞任务注册表（统一异步边界）：周期任务等长驻任务登记于此，
  // /metrics/export 可看到「当前并发/在飞任务」，dispose 时统一取消。
  const taskRegistry = createTaskRegistry()
  const logFile = otherInstance === null
    ? path.join(stores.dir, 'logs.jsonl')
    : path.join(stores.dir, `logs.${instanceId}.jsonl`)
  const logSink = createLogFile({
    file: logFile,
    onError: error => logger.warn?.(`credit-hub: 运行日志写入失败（后续不再重复告警）：${error?.message ?? error}`),
    onDrop: dropped => logger.warn?.(`credit-hub: 运行日志积压过多，已丢弃最旧的 ${dropped} 条（磁盘写入跟不上）`),
  })
  const appendLog = row => { logSink.push(row) }
  // 诊断数据模式（隐私）：metrics 只留结构化字段，detailed 才允许文本内容。
  // 落盘与内存环、/logs API 三处都必须过这一道——任何一处漏掉，隐私边界就名存实亡。
  const diagnosticMode = () => {
    const value = settings().diagnosticMode
    return value === 'detailed' || value === 'off' ? value : 'metrics'
  }
  const redactForMode = (row, mode) => {
    if (mode === 'detailed') return row
    // metrics：保留结构化字段（scope/at/level/模型/状态/字节），丢弃可能含对话的 message
    const { message, ...rest } = row
    return { ...rest, message: message === undefined ? undefined : '[metrics-only]' }
  }
  if (otherInstance !== null) {
    logger.warn?.(`credit-hub: 同一数据目录已有另一个实例` +
      `（pid=${otherInstance.pid} host=${otherInstance.host ?? '?'}），本实例继续启动但**不持有**数据目录锁。` +
      '进程内状态（熔断/限流/refresh 单飞/渠道包挂载）不跨实例共享，两边会互相覆盖 settings/logs/usage；建议只保留一个实例。')
  }
  const log = row => {
    // 兼容历史调用方误传字符串（旧版会把字符串展开成逐字符畸形日志）
    const input = typeof row === 'string' ? { message: row }
      : (row && typeof row === 'object' ? row : { message: String(row) })
    const full = { at: now(), level: 'info', ...input }
    // 兜底脱敏：任何调用方再把请求体拼进 message 都在这里截掉
    if (typeof full.message === 'string') {
      full.message = full.message.replace(/body=[^\n]{0,2000}/g, 'body=[redacted]').slice(0, 2000)
    }
    const mode = diagnosticMode()
    const stored = mode === 'off' ? null : redactForMode(full, mode)
    if (stored !== null) {
      logRing.push(stored)
      appendLog(stored)
    }
  }
  const warn = message => {
    logger.warn?.(`credit-hub: ${message}`)
    const mode = diagnosticMode()
    if (mode === 'off') return
    const full = { at: now(), level: 'warn', message: String(message).slice(0, 500) }
    const stored = redactForMode(full, mode)
    logRing.push(stored)
    appendLog(stored)
  }
  let packStatus = { mounted: false, reason: 'pending' }

  // 目录变更广播：模型开关/上游/链路改动后通知宿主刷新选择器缓存。
  // 宿主把各 provider 的模型目录缓存在本地——不广播的话，WB 等汇通模型的
  // 开关在选择器里永远不生效（渠道包自己的 setDisabled 会广播，无需代劳）。
  // ⚠️ 必须在所有引用它的 runtime 创建之前定义（const 无提升）。
  //
  // 两级事件缺一不可（2026-11-27 修「WorkBuddy 一直显示加载失败」）：
  //   - `llm/adapters-updated`：provider 拓扑变化，宿主重建路由表；
  //   - `llm/models-updated(provider)`：宿主的模型选择器**明确监听它来重载
  //     listModels()**。只发前者时，宿主若在插件启动早期（账号未就绪/网络抖动）
  //     拉过一次失败的清单，就会把失败状态缓存住、之后永不重试。
  // llm 服务用 ctx.root 回退查找（channel-pack 同款）：子 ctx 上不一定挂 llm。
  const broadcastCatalogChanged = () => {
    const resolveLlm = target => {
      try { return target?.llm ?? null } catch { return null }
    }
    const llm = resolveLlm(ctx) ?? (ctx.root && ctx.root !== ctx ? resolveLlm(ctx.root) : null)
    try { llm?.emitAdaptersUpdated?.() } catch {}
    for (const event of ['llm/adapters-updated']) {
      try { ctx.emit?.(event) } catch {}
    }
    for (const provider of ['workbuddy', 'credit-hub']) {
      try { ctx.emit?.('llm/models-updated', provider) } catch {}
    }
  }

  // 渠道包 8326 网关的进程级硬开关：必须在 pack 挂载前设置。pack 挂载是
  // 异步的（ctx.inject 回调），这里同步先设，保证竞态安全。
  // 默认必须显式关掉 8326：旧版只在 `=== false` 时设置，配置层一旦被覆盖
  // 就变成隐式默认开启，两个网关抢端口会把 host 带崩。
  if (settings().packGateway !== true) {
    process.env.DSH_OPENAI_GATEWAY_ENABLED = '0'
    logger.info?.('credit-hub: 渠道包 8326 本地网关已按单网关策略停用（settings.packGateway）')
  } else {
    delete process.env.DSH_OPENAI_GATEWAY_ENABLED
  }

  const workbuddy = createWorkbuddyRuntime({ stores, log, warn, onAccountsChanged: broadcastCatalogChanged })
  const upstreams = createUpstreamRuntime({ stores, log })
  // 渠道包模型桥接：把宿主 llm 注册表里的渠道包 provider（raccoon/qoder/…）
  // 以 `pk/<provider>/<model>` 并入目录；请求走 ctx.llm.stream 进程内转发。
  const packBridge = createPackBridge({ logger, warn })
  packBridge.setLlm(ctx.llm)
  // 逐模型用量：内存聚合 + 节流落盘（旧版进程重启即清零）。
  // 第二实例写自己的分片（usage.satellite-<pid>.json），读时与主实例合并——
  // 计数相加、lastAt 取 max，避免双开互相覆盖（后写者胜会丢一半统计）。
  let disposed = false
  const usageFile = otherInstance === null
    ? path.join(stores.dir, 'usage.json')
    : path.join(stores.dir, `usage.${instanceId}.json`)
  const usageStats = new Map()
  const mergeRow = (into, row) => {
  if (row && typeof row === 'object') {
    const base = into ?? { ok: 0, failed: 0, skipped: 0, inputTokens: 0, outputTokens: 0, lastAt: 0 }
    const merged = { ...base }
    for (const key of ['ok', 'failed', 'skipped', 'inputTokens', 'outputTokens']) {
      merged[key] = (Number(base[key]) || 0) + (Number(row[key]) || 0)
    }
    merged.lastAt = Math.max(Number(base.lastAt) || 0, Number(row.lastAt) || 0)
    // 样本只保留主实例的（避免两个实例的样本混在一起污染分位数）
    if (Array.isArray(base.ttfbSamples)) merged.ttfbSamples = base.ttfbSamples
    if (Array.isArray(base.totalSamples)) merged.totalSamples = base.totalSamples
    return merged
  }
  return into
}
  try {
    const usageFiles = otherInstance === null
      ? [usageFile]
      : [usageFile, ...fs.readdirSync(stores.dir).filter(name => /^usage\..*\.json$/.test(name)).map(name => path.join(stores.dir, name))]
    for (const file of usageFiles) {
      try {
        const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
        for (const [model, row] of Object.entries(saved?.models ?? {})) {
          usageStats.set(model, mergeRow(usageStats.get(model), row))
        }
      } catch {}
    }
  } catch {}
  let usageFlushTimer = null
  const flushUsage = () => {
    if (usageFlushTimer) { clearTimeout(usageFlushTimer); usageFlushTimer = null }
    try {
      const temp = `${usageFile}.${process.pid}.tmp`
      fs.writeFileSync(temp, JSON.stringify({ at: now(), models: Object.fromEntries(usageStats) }, null, 2))
      fs.renameSync(temp, usageFile)
    } catch {}
  }
  const scheduleUsageFlush = () => {
    if (usageFlushTimer || disposed) return
    usageFlushTimer = setTimeout(() => { usageFlushTimer = null; flushUsage() }, 5000)
    usageFlushTimer.unref?.()
  }
  const recordTurn = ({ model, ok, skipped, usage, traceId, ttfbMs, totalMs, error, fallbackCount, breakerState, errorCategory }) => {
    const row = usageStats.get(model) ?? { ok: 0, failed: 0, skipped: 0, inputTokens: 0, outputTokens: 0, lastAt: 0 }
    if (ok === true) row.ok += 1
    else if (skipped === true) row.skipped += 1
    else row.failed += 1
    row.inputTokens += usage?.inputTokens ?? 0
    row.outputTokens += usage?.outputTokens ?? 0
    row.lastAt = now()
    // 可观测性（清单 #11）：首字节/总耗时做滚动统计（P50/avg 简表）
    if (Number.isFinite(ttfbMs) && ttfbMs > 0) {
      row.ttfbSamples = row.ttfbSamples ?? []
      row.ttfbSamples.push(Math.round(ttfbMs))
      if (row.ttfbSamples.length > 20) row.ttfbSamples.shift()
    }
    if (Number.isFinite(totalMs) && totalMs > 0) {
      row.totalSamples = row.totalSamples ?? []
      row.totalSamples.push(Math.round(totalMs))
      if (row.totalSamples.length > 20) row.totalSamples.shift()
    }
    usageStats.set(model, row)
    scheduleUsageFlush()
    const latency = Number.isFinite(ttfbMs) && ttfbMs > 0 ? ` ttfb=${Math.round(ttfbMs)}ms` : ''
    const trace = traceId ? ` [${traceId}]` : ''
    // 结构化排查字段（优先级三）：候选切换数/熔断态/错误分类随日志一行带出
    const parts = [`${model}${trace}: ${ok === true ? 'ok' : skipped === true ? 'skipped' : 'failed'}`]
    if (latency) parts.push(latency.trim())
    if (Number.isFinite(fallbackCount) && fallbackCount > 0) parts.push(`fallback=${fallbackCount}`)
    if (typeof breakerState === 'string' && breakerState !== 'closed') parts.push(`breaker=${breakerState}`)
    if (typeof errorCategory === 'string') parts.push(`category=${errorCategory}`)
    if (error) parts.push(`— ${String(error).slice(0, 120)}`)
    log({ scope: 'turn', message: parts.join(' ') })
  }
  const hub = createHubRuntime({ stores, workbuddy, upstreams, packBridge, logger, warn, recordTurn, settings })
  const gateway = startGateway({ stores, hub, logger, settings, log })

  // ── 模型车道注册 ───────────────────────────────────────────────────────────
  // 聚合路由 credit-hub 供管理面/网关/降级链使用。
  let registration
  try {
    registration = ctx.llm.registerAdapter([ROUTE_MAIN], hub.adapter)
    logger.info?.(`credit-hub: 模型车道已注册（${ROUTE_MAIN}）`)
  } catch (error) {
    warn(`llm.registerAdapter 失败：${error?.message ?? error}`)
  }
  ctx.effect(() => () => { registration?.() }, 'credit-hub: adapter routes')

  // WorkBuddy 独立 provider：DSH 模型选择器按 provider 分组展示（channel-pack
  // 的 qoder/raccoon 都是独立 provider 才能进选择器），credit-hub 聚合路由
  // 不保证出现在聊天框选择器里。单独注册 workbuddy 让「WorkBuddy」分组直接
  // 可选；请求映射回 credit-hub 完整目录 id，复用统一流转。
  // 安全：本 adapter 的 listModels 直接调 workbuddy.listModels()，不经过
  // hub.catalog；packBridge 排除表已加 'workbuddy'，不会桥接成 pk/workbuddy/*。
  let wbRegistration
  try {
    wbRegistration = ctx.llm.registerAdapter(['workbuddy'], createWorkbuddyAdapter({ workbuddy, hub, settings, warn }))
    logger.info?.('credit-hub: WorkBuddy 独立车道已注册（workbuddy）')
  } catch (error) {
    warn(`credit-hub: workbuddy 车道注册失败：${error?.message ?? error}`)
  }
  ctx.effect(() => () => { wbRegistration?.() }, 'credit-hub: workbuddy adapter route')

  // 两条车道都注册完，立即广播一次：宿主的模型目录缓存可能在注册瞬间就拉取，
  // 早于账号数据就绪而缓存了失败结果。同步这一发 + 启动后 3s/15s 两次兜底，
  // 三者共同保证「WorkBuddy 一直显示加载失败」不会粘住。
  broadcastCatalogChanged()

  // ── 管理面 REST ────────────────────────────────────────────────────────────
  ctx.inject(['webServer'], scoped => {
    const api = createApiRoutes({
      stores, hub, workbuddy, upstreams, gateway, version,
      settingsKeys: SETTINGS_KEYS,
      packStatus: () => packStatus,
      broadcast: broadcastCatalogChanged,
      // 运行时/持久化状态边界 + 多实例检测，供 /diagnostics 直接暴露
      runtimeState: () => ({
        ...runtimeStateReport(),
        instance: {
          pid: process.pid,
          lockHeld: processLock.held,
          otherInstance: otherInstance === null ? null : {
            pid: otherInstance.pid,
            host: otherInstance.host,
            startedAt: otherInstance.startedAt,
            heartbeatAt: otherInstance.heartbeatAt,
          },
        },
        // 在飞任务（统一异步边界的可观测面）
        tasks: taskRegistry.snapshot(),
      }),
      usage: () => [...usageStats.entries()].map(([model, row]) => {
        // 可观测性（清单 #11）：TTFB/总耗时样本 → P50/P95 分位（最近 20 个样本）
        const quantile = samples => {
          if (!Array.isArray(samples) || samples.length === 0) return undefined
          const sorted = [...samples].sort((a, b) => a - b)
          const pick = q => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
          return { p50: pick(0.5), p95: pick(0.95) }
        }
        return { model, ...row, ttfb: quantile(row.ttfbSamples), latency: quantile(row.totalSamples) }
      }).sort((a, b) => (b.ok + b.failed) - (a.ok + a.failed)).slice(0, 12),
      logs: () => {
        const mode = diagnosticMode()
        return mode === 'off' ? [] : logRing.list().map(row => redactForMode(row, mode))
      },
      clearLogs: () => logRing.clear(),
      log, warn,
      /** 诊断数据模式（metrics/detailed/off）——/logs 与诊断端点据此决定是否回文本。 */
      diagnosticMode,
    })
    scoped.effect(() => scoped.webServer.register({ kind: 'prefix', path: '/api/credit-hub', handler: api }), 'credit-hub: api routes')
    logger.info?.('credit-hub: 管理面已挂载 /api/credit-hub')
  })

  // ── 本地网关（按设置启停） ─────────────────────────────────────────────────
  ctx.effect(() => {
    const settings = stores.settings.load()
    if (settings.enabled === false || settings.gatewayEnabled === false) return
    gateway.start().catch(error => warn(`网关启动失败：${error?.message ?? error}`))
  }, 'credit-hub: gateway boot')

  // ── vendored account-pack（Raccoon/Qoder/ZCode/MiniMax/…） ────────────────
  // 挂载链必须有 catch + dispose：未处理的 rejection 会带崩 host；卸载时不清理
  // 会在下一轮 apply 里重复注册 RPC/路由/8326 端口。
  let packDispose = null
  ctx.inject(['credentials', 'commands', 'llm'], scoped => {
    void mountAccountPack(scoped, { settings, stores, logger, warn })
      .then(status => {
        packStatus = status
        const dispose = typeof status?.dispose === 'function' ? status.dispose : null
        if (disposed) { try { dispose?.() } catch {} } else packDispose = dispose
      })
      .catch(error => warn(`credit-hub: account pack 挂载链异常：${error?.message ?? error}`))
  })

  // ── 周期任务：token 刷新 + 可选每日签到 + 模型目录广播 ────────────────────
  const tick = async () => {
    if (disposed) return
    try {
      await workbuddy.tick()
      const current = settings()
      if (current.enabled === false || current.autoCheckin !== true) return
      // 本地日期（UTC 的 toISOString 会让北京时间的"每日"晚 8 小时才轮转）
      const localDay = ts => {
        const date = new Date(ts)
        const pad = value => String(value).padStart(2, '0')
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
      }
      const today = localDay(Date.now())
      const marks = { ...(stores.settings.load().checkinMarks ?? {}) }
      // 裁剪 30 天前的标记（key 前缀即本地日期；旧版无账号后缀的全局 key 一并老化）
      const cutoff = localDay(Date.now() - 30 * 86400_000)
      for (const key of Object.keys(marks)) if (key.slice(0, 10) < cutoff) delete marks[key]
      let pending = false
      for (const account of workbuddy.listAccounts()) {
        if (account.enabled === false || account.realm !== 'cn') continue
        const key = `${today}:${account.id}`
        if (marks[key] === 'ok') continue
        pending = true
        try {
          const result = await workbuddy.checkin(account.id)
          marks[key] = 'ok'
          log({ scope: 'checkin', message: `${account.label}: ${result.message}` })
        } catch (error) {
          // 失败不打勾——下个 tick（30 分钟后）自动重试
          marks[key] = 'fail'
          log({ scope: 'checkin', level: 'warn', message: `${account.label}: ${error?.message ?? error}` })
        }
      }
      if (pending) {
        stores.settings.update(current => ({ ...current, checkinMarks: marks }))
      }
      // 每 5 分钟广播一次模型目录变化，确保 DSH UI 能刷到新的 hub catalog
      // （统一走 broadcastCatalogChanged：含 llm/models-updated，见上方说明）
      broadcastCatalogChanged()
    } catch (error) {
      warn(`周期任务失败：${error?.message ?? error}`)
    }
  }
  const tickTask = taskRegistry.register('periodic-tick', {
    label: '周期任务（签到/广播/目录刷新）',
    cancel: () => { clearInterval(timer); clearTimeout(startTimer) },
  })
  const timer = setInterval(() => { void tick() }, 30 * 60_000)
  timer.unref?.()
  // 句柄必须保存并在 dispose 清理：旧版卸载后 20s 仍会跑一次 tick
  const startTimer = setTimeout(() => { void tick() }, 20_000)
  startTimer.unref?.()
  // 启动后主动广播两次，纠正宿主在插件加载早期（账号尚未就绪 / 首次拉取失败）
  // 缓存下来的失败模型清单——这正是「WorkBuddy 一直显示加载失败」的成因。
  // 3s：账号数据通常已就绪；15s：渠道包异步挂载完成后的兜底。
  const bootBroadcasts = [3_000, 15_000].map(delay => setTimeout(broadcastCatalogChanged, delay))
  for (const handle of bootBroadcasts) handle.unref?.()

  // ── 清理 ──────────────────────────────────────────────────────────────────
  ctx.effect(() => () => {
    disposed = true
    clearInterval(timer)
    clearTimeout(startTimer)
    tickTask?.()
    for (const handle of bootBroadcasts) clearTimeout(handle)
    flushUsage()
    // 日志队列末尾落盘（异步；close 内部已吞异常，不阻塞卸载）
    void logSink.close()
    // 释放进程锁（只删自己的锁，避免误删新占用者）
    processLock.release()
    // 取消全部在飞任务（统一异步边界的清理面）
    taskRegistry.dispose()
    try { packDispose?.() } catch (error) { warn(`credit-hub: account pack 卸载失败：${error?.message ?? error}`) }
    packDispose = null
    void gateway.stop().catch(error => warn(`credit-hub: 网关关闭失败：${error?.message ?? error}`))
    stores.dispose()
  }, 'credit-hub: dispose')
}
