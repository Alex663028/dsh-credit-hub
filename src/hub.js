/**
 * 积分汇通 — hub 适配器与统一运行时。
 *
 * 一条宿主车道（route `credit-hub`）承载全部来源：WorkBuddy 原生渠道、
 * 自填上游（官方 API / 中转）、以及虚拟降级链（combo）。适配器结构化满足
 * 宿主 adapter 契约（registerAdapter 按方法校验，不做 instanceof）。
 *
 * 降级链的提交规则沿用 ours-free-model 的设计：候选在交出第一个"答案"块
 * 之前失败则整段丢弃，切换对调用方不可见；推理增量不算答案——
 * "想了很久才撞墙"正是降级最有价值的场景。
 *
 * @module src/hub.js
 */

import { UpstreamError, CODE } from './http.js'
import { now, sanitizeEfforts, finiteOr, mintId } from './util.js'
import { createBreaker } from './breaker.js'
import { createChannelHealth, mergeStaleCatalog } from './channel-health.js'

export const ROUTE_MAIN = 'credit-hub'

/** settings 数值消毒：非有限/越界一律取默认。 */
const positiveInt = (value, fallback, min, max) => {
  const n = Number(value)
  return Number.isFinite(n) && n >= min && n <= max ? Math.floor(n) : fallback
}

const ROUTE_LABELS = { [ROUTE_MAIN]: '积分汇通' }

const SILENT = Symbol('credit-hub-silent-candidate')

const FALLBACK_IMAGE_PRICING = Object.freeze({
  priceImages(images) {
    return images.map(image => image?.offloaded === true
      ? { visualTokens: 0, text: '[image omitted]' }
      : { visualTokens: 1024, text: '[image]' })
  },
})

/** Minimal push/pull bridge between a callback-style turn and a generator. */
function createChannel() {
  const queue = []
  let notify
  let closed = false
  return {
    push(value) {
      if (closed) return
      queue.push(value)
      notify?.()
    },
    close() {
      closed = true
      notify?.()
    },
    async * read() {
      while (true) {
        if (queue.length > 0) {
          yield queue.shift()
          continue
        }
        if (closed) return
        await new Promise(resolve => { notify = resolve })
        notify = undefined
      }
    },
  }
}

const commitsAnswer = chunk => {
  if (chunk === null || typeof chunk !== 'object') return false
  if (chunk.type === 'text-delta') return typeof chunk.text === 'string' && chunk.text.trim() !== ''
  if (chunk.type === 'tool-call-delta') return true
  if (chunk.type !== 'block-end') return false
  if (chunk.block?.type === 'reasoning') return false
  if (chunk.block?.type === 'text') return typeof chunk.block.text === 'string' && chunk.block.text.trim() !== ''
  return true
}

async function nextOrSilence(iterator, ms) {
  let timer
  try {
    const silence = new Promise(resolve => { timer = setTimeout(() => resolve(SILENT), ms) })
    const row = await Promise.race([iterator.next(), silence])
    if (row !== SILENT) return row
    try { iterator.return?.(undefined) } catch {}
    return { done: true, value: { advance: true } }
  } finally {
    clearTimeout(timer)
  }
}

export function createHubRuntime({ stores, workbuddy, upstreams, packBridge, packModels, logger, warn, recordTurn, settings: settingsFn }) {
  const settings = settingsFn ?? (() => stores.settings.load())
  const combos = () => {
    const data = stores.routes.load()
    return Array.isArray(data.combos) ? data.combos : []
  }
  // 链路静默看门狗：可在 settings.chainSilenceMs 覆盖（≥500ms），测试用
  const chainSilenceMs = () => {
    const value = Number(settings().chainSilenceMs)
    return Number.isFinite(value) && value >= 500 ? value : 25_000
  }
  // 单模型回合看门狗：combo 有 chainSilenceMs，但 runSingle 以前是裸 await，
  // 上游（实测 iamhc）建立连接后一个字都不吐就能把网关请求挂到客户端超时。
  const singleSilenceMs = () => {
    const value = Number(settings().singleSilenceMs)
    return Number.isFinite(value) && value >= 500 ? value : 120_000
  }
  const singleTotalMs = () => {
    const value = Number(settings().singleTurnMaxMs)
    return Number.isFinite(value) && value >= 5000 ? value : 600_000
  }

  // 成员健康度熔断器（清单 #6）：阈值与冷却时长可在 settings 覆盖——
  //   breaker.threshold（默认 3）连续失败熔断
  //   breaker.baseCooldownMs（默认 30000）首次冷却
  //   breaker.maxCooldownMs（默认 600000）指数退避封顶
  const breaker = createBreaker({
    threshold: positiveInt(settings().breaker?.threshold, 3, 1, 20),
    baseCooldownMs: positiveInt(settings().breaker?.baseCooldownMs, 30_000, 1_000, 600_000),
    maxCooldownMs: positiveInt(settings().breaker?.maxCooldownMs, 600_000, 10_000, 3_600_000),
  })

  let catalogCache
  let catalogAt = 0
  let lastDegraded = -1
  // 目录来源状态（诊断闭环）：最近一轮 catalog 各来源的降级原因；成功轮清除。
  const sourceDegrades = new Map()
  // 并发共享的同一次目录计算。宿主一次 catalog 要几秒（WorkBuddy /v3/config +
  // 逐 provider listModels），期间模型选择器、8330 的 /v1/models、设置页 API
  // 都会并发进来；旧写法直接返回空清单，宿主把空结果缓存进选择器，45s 内不
  // 重算——表现为「对话框里根本没有积分汇通的模型」。
  let catalogInflight = null
  // 最近一轮目录里「沿用上次清单」的陈旧条目数（来源失败但保留了旧模型）
  let lastStaleCount = 0
  // 各来源上次**成功**拿到的模型清单：来源本轮失败时用它顶上（打 stale 标记），
  // 绝不因为一个渠道失败就让它从目录里整段消失。
  const lastGoodBySource = new Map()
  // 渠道健康画像（成功率/延迟/失败分类/恢复时间）
  const channelHealth = createChannelHealth()
  // 目录计算期间的重入闸门：catalog() 会经 packBridge 枚举宿主 llm 注册表。
  // 一旦宿主把本 adapter 也挂到那些 provider 名上，就会形成
  // catalog → packBridge → llm.listModels → catalog 的自激递归；45s 缓存
  // 是在计算结束后才写入的，挡不住重入（2026-11-10 OOM，exit 134）。
  // 自激与正常并发在这一层无法区分，故对 in-flight 的等待设 2s 上限：
  // 正常并发等得到结果，真递归拿空清单返回，既不死锁也不指数展开。
  const catalogPending = () => catalogInflight

  async function catalog(force = false) {
    if (!force && catalogCache && now() - catalogAt < 45_000) return catalogCache
    const pending = catalogPending()
    if (pending !== null) {
      const settled = await Promise.race([
        pending.then(rows => rows).catch(() => null),
        new Promise(resolve => { const timer = setTimeout(() => resolve(null), 2000); timer.unref?.() }),
      ])
      return settled ?? catalogCache ?? []
    }
    const job = (async () => {
      const entries = []
      let degraded = 0
      const degrades = new Map()
      // 逐来源收集：成功记健康画像；失败时用上次好清单顶上（stale）而不是抹掉
      const collect = async (source, load) => {
        const started = now()
        try {
          const rows = await load()
          channelHealth.record(source, { ok: true, at: now(), latencyMs: now() - started })
          lastGoodBySource.set(source, rows)
          for (const [k, v] of degrades.entries()) if (k === source) degrades.delete(source)
          return rows
        } catch (error) {
          degraded += 1
          degrades.set(source, error?.message ?? String(error))
          channelHealth.record(source, {
            ok: false, at: now(), error: error?.message ?? String(error),
            category: error?.category ?? (error?.code === 'TIMEOUT' ? 'timeout' : 'unknown'),
          })
          warn?.(`credit-hub: [来源 ${source}] 模型清单失败${lastGoodBySource.has(source) ? '，沿用上次清单（标记陈旧）' : ''}（${error?.message ?? error}）`)
          // 陈旧兜底：上次的清单顶上，逐条打 stale——模型不会凭空消失
          const { rows } = mergeStaleCatalog(lastGoodBySource.get(source), [])
          return rows
        }
      }
      entries.push(...await collect('workbuddy', () => workbuddy.listModels()))
      entries.push(...await collect('upstream', () => upstreams.listModels()))
      if (packBridge) entries.push(...await collect('pack', () => packBridge.listModels()))
      else if (packModels) entries.push(...await collect('pack', () => packModels()))
      // 目录来源状态（诊断闭环）：成功时清除该来源的降级记录
      for (const okSource of ['workbuddy', 'upstream', 'pack']) {
        if (!degrades.has(okSource)) sourceDegrades.delete(okSource)
      }
      for (const [k, v] of degrades.entries()) sourceDegrades.set(k, v)
      // 陈旧条目计数：目录里有多少条是「沿用上次清单」的（诊断/前端标记用）
      lastStaleCount = entries.filter(row => row.stale === true).length
      // 降级数变化时汇总一条：目录少了一半模型时不再只靠用户自己发现
      if (degraded !== lastDegraded) {
        lastDegraded = degraded
        if (degraded > 0) warn?.(`credit-hub: 本轮模型目录 ${degraded} 个来源降级（共 3 个来源）`)
      }
      const rows = [...entries]
      for (const combo of combos()) {
        if (!Array.isArray(combo.chain) || combo.chain.length === 0) continue
        const members = combo.chain.map(id => entries.find(row => row.id === id)).filter(Boolean)
        rows.push({
          id: `combo/${combo.name}`,
          source: 'combo',
          name: combo.name,
          combo: combo.chain,
          strategy: combo.strategy === 'round-robin' ? 'round-robin' : 'fallback',
          // 链路容量取成员实测元数据：上下文取最短板，输出取最大可分期值
          contextWindow: members.length > 0 ? Math.min(...members.map(row => finiteOr(row.contextWindow, 128000))) : 128000,
          maxOutput: members.length > 0 ? Math.max(...members.map(row => finiteOr(row.maxOutput, 8192))) : 16384,
          description: `${combo.chain.length} 模型链：${combo.chain.join(' → ')}`,
        })
      }
      // 用户级模型开关：disabled 模型仍保留在目录里（降级链成员不受影响），
      // 只是从选择器与网关清单里隐藏。
      const disabledMap = settings().modelDisabled ?? {}
      for (const row of rows) row.disabled = disabledMap[row.id] === true
      catalogCache = rows
      catalogAt = now()
      return rows
    })().finally(() => { catalogInflight = null })
    catalogInflight = job
    return job
  }

  function invalidate() {
    catalogAt = 0
  }

  function comboChain(entry, rows) {
    const chain = []
    for (const modelId of entry.combo ?? []) {
      const target = rows.find(row => row.id === modelId)
      if (target && target.source !== 'combo') chain.push(target)
    }
    return chain
  }

  /** One physical turn into a channel; resolves to the turn outcome. */
  function dispatch(entry, options, onChunk, signal) {
    if (entry.source === 'workbuddy') {
      return workbuddy.streamTurn({ modelId: entry.id, options, signal, onChunk })
    }
    if (entry.source === 'upstream') {
      return upstreams.streamTurn({ modelId: entry.id, options, signal, onChunk })
    }
    if (entry.source === 'pack' && packBridge) {
      return packBridge.streamTurn({ modelId: entry.id, options, signal, onChunk })
    }
    return Promise.reject(new UpstreamError(`credit-hub 不认识来源 "${entry.source}"`, CODE.client))
  }

  function runInto(entry, options, onChunk, signal) {
    const channel = createChannel()
    const request = dispatch(entry, options, value => channel.push(value), signal)
      .then(outcome => { channel.push({ __outcome: outcome }); channel.close() })
      .catch(error => {
        channel.push({ __error: error instanceof Error ? error : new Error(String(error)) })
        channel.close()
      })
    return { channel, request }
  }

  const adapter = {
    providerInfo(provider) {
      return { id: provider, name: ROUTE_LABELS[provider] ?? provider }
    },

    providerRetryPolicy() {
      return Object.freeze({
        mode: 'normal',
        maxRetries: 1,
        retryableCodes: Object.freeze(['EMPTY_RESPONSE', 'SERVER', 'TIMEOUT', 'TRANSPORT']),
        initialDelayMs: 800,
        maxDelayMs: 8000,
        jitterRatio: 0.2,
      })
    },

    imageRequestPricing() {
      return FALLBACK_IMAGE_PRICING
    },

    /**
     * 永不抛错（与 workbuddy 适配器同理）：宿主把抛错记成「credit-hub 加载失败」
     * 并缓存。catalog() 内部已按来源降级，这里再兜一层 combos()/settings() 的
     * 意外异常，保证宿主目录 RPC 永远拿到一个数组。
     */
    async listModels(provider) {
      let rows
      try {
        rows = await catalog()
      } catch (error) {
        warn?.((`credit-hub: 聚合目录读取失败（宿主将显示空分组）：${String(error?.message ?? error).slice(0, 120)}`))
        rows = []
      }
      // 聚合路由只保留"没有独立 provider 可达"的模型，避免与各渠道分组重复：
      // - workbuddy：已注册独立车道，选择器里有「WorkBuddy」分组
      // - pack：模型来自渠道包/宿主各自注册的 provider（qoder/zcode/…），
      //   选择器里已有对应分组
      // 保留自填上游（up/*）与降级链（combo/*）——这两类在外部没有等价入口。
      // resolveModel 不受此过滤影响：网关、降级链、/api/models 仍按完整目录。
      //
      // **名字带渠道**：聚合分组里可能混着十几个上游渠道（DeepSeek / OpenAI /
      // 商汤…），只给模型名的话用户根本分不清选哪个——选择器只渲染 name，
      // description 看不到。这里把渠道名并进 name（「DeepSeek · chat-pro」），
      // 同渠道的模型自然排在一起。
      return rows
        .filter(entry => entry.disabled !== true)
        .filter(entry => entry.source === 'upstream' || entry.source === 'combo')
        // 按渠道排序：宿主选择器一般按返回顺序渲染，渠道相邻才看得见「分组」。
        // 用 en locale 比较：中文渠道名（降级链）排在 ASCII 渠道名之后，
        // 否则 localeCompare 默认排序会把 CJK 排到最前。
        .sort((a, b) => {
          const channelOf = entry => entry.source === 'combo'
            ? '降级链'
            : (typeof entry.upstreamName === 'string' && entry.upstreamName !== '' ? entry.upstreamName : '上游')
          return String(channelOf(a)).localeCompare(String(channelOf(b)), 'en')
            || String(a.id).localeCompare(String(b.id), 'en')
        })
        .map(entry => {
          const channel = entry.source === 'combo'
            ? '降级链'
            : (typeof entry.upstreamName === 'string' && entry.upstreamName !== '' ? entry.upstreamName : '上游')
          const label = typeof entry.name === 'string' && entry.name.length > 0 ? entry.name : entry.id
          return {
            provider,
            id: entry.id,
            // 宿主校验 name 非空 → 用 id 兜底（否则整个分组记 INVALID_CATALOG）
            name: `${channel} · ${label}`,
            ...(typeof entry.description === 'string' && entry.description.length > 0 ? { description: entry.description } : {}),
            inputModalities: entry.vision === true ? ['text', 'image'] : ['text'],
          }
        })
    },

    async resolveModel(provider, model) {
      const rows = await catalog()
      const entry = rows.find(row => row.id === model)
      // 未知模型 fail-fast：装作解析成功只会把错误推迟到上游请求之后
      if (!entry) throw new UpstreamError(`credit-hub 没有模型 "${model}"`, CODE.notFound)
      // 宿主校验一票否决整条 provider——所有来源的档位/数值都在出口再消毒一次。
      // 注意形状：LlmModelReasoningInfo.efforts 是 [{id, name}, ...] 对象数组，
      // 不是字符串数组；返回字符串数组会被宿主判为 INVALID_MODEL_REASONING，
      // 整个分组从模型选择器消失（2026-11-10 实测报错）。
      const reasoning = sanitizeEfforts(entry.efforts, entry.defaultEffort)
      return {
        provider,
        id: entry.id,
        name: entry.name,
        inputModalities: entry.vision === true ? ['text', 'image'] : ['text'],
        context: { contextWindow: finiteOr(entry.contextWindow, 128000) },
        defaultMaxTokens: Math.min(finiteOr(entry.maxOutput, 16384), 32768),
        ...(reasoning !== undefined ? {
          reasoning: {
            efforts: reasoning.efforts.map(effort => ({ id: effort, name: effort })),
            defaultEffort: reasoning.defaultEffort,
          },
        } : {}),
      }
    },

    async prepareCall(provider, model) {
      const rows = await catalog()
      const entry = rows.find(row => row.id === model) ?? null
      return {
        model: await this.resolveModel(provider, model),
        stream: options => this.stream(options, entry, rows),
      }
    },

    stream(options, pinned, rows) {
      const controller = new AbortController()
      const onAbort = () => controller.abort(options.signal?.reason)
      if (options.signal?.aborted === true) onAbort()
      else options.signal?.addEventListener('abort', onAbort, { once: true })
      const iterator = this.runStream({ ...options, signal: controller.signal }, pinned, rows ?? null)
      const cleanup = () => options.signal?.removeEventListener('abort', onAbort)
      const step = async (method, value) => {
        try {
          const row = await iterator[method](value)
          if (row.done) cleanup()
          return row
        } catch (error) {
          cleanup()
          throw error
        }
      }
      return {
        [Symbol.asyncIterator]() { return this },
        next: value => step('next', value),
        return: value => { controller.abort(); cleanup(); return step('return', value) },
        throw: error => { controller.abort(error); cleanup(); return step('throw', error) },
      }
    },

    async * runStream(options, pinned, rows) {
      const currentRows = rows ?? await catalog()
      const entry = pinned ?? currentRows.find(row => row.id === options.model) ?? null
      // 简单客户端兼容：调用方未指定思考强度且设置开启时，思考模型默认关思考——
      // 否则思考阶段没有可见输出，只会渲染 content 的客户端表现为"没响应"
      if (entry !== null && entry.reasoning === true
        && settings().thinkingOffByDefault === true && options.reasoningEffort === undefined) {
        options = { ...options, reasoningEffort: 'off' }
      }
      if (entry !== null && entry.source === 'combo') {
        yield * this.runCombo(options, entry, currentRows)
        return
      }
      yield * this.runSingle(options, entry, {})
    },

    async * runCombo(options, entry, rows) {
      if (settings().enabled === false) {
        yield { type: 'finish', reason: { kind: 'error', failure: { message: '积分汇通已在设置页关闭', code: 'CONFIG_DISABLED' } } }
        return
      }
      const chain = comboChain(entry, rows)
      if (chain.length === 0) {
        yield { type: 'finish', reason: { kind: 'error', failure: { message: `链路 "${entry.name}" 没有可用成员`, code: CODE.server, category: 'request', retryable: false } } }
        return
      }
      const startIndex = entry.strategy === 'round-robin'
        ? (entry.cursor = ((entry.cursor ?? 0) + 1) % chain.length)
        : 0
      const tried = []
      // 可观测性（清单 #11）：链路级 trace-id（网关层已生成则复用）+ 逐成员首字节耗时
      const traceId = options.traceId ?? mintId('trc')
      const startedWall = now()
      const switches = []
      let advancedCount = 0
      for (let index = 0; index < chain.length; index += 1) {
        const candidate = chain[(startIndex + index) % chain.length]
        // 熔断键（清单：防状态分裂）：provider + upstreamId 维度共享——
        // 同一上游（账号）的不同模型共享健康度，pack 桥接与独立车道无法
        // 各持一份互相矛盾的熔断状态。取消类失败不该算服务故障。
        const breakerKey = candidate.upstreamId ?? candidate.id
        // 熔断冷却中的成员直接跳过；canTry 返回 null = 放行（含半开探测那一次）
        const cooldown = breaker.canTry(breakerKey)
        if (cooldown !== null) {
          const note = cooldown > 0 ? `冷却中，剩 ${Math.ceil(cooldown / 1000)}s` : '半开探测在途'
          tried.push(`${candidate.id} (${note})`)
          advancedCount += 1
          continue
        }
        if (index > 0 || advancedCount > 0) switches.push(candidate.id)
        // 每个候选独立的 AbortController：静默超时/换跳时真正中止它的上游
        // 请求——否则 nextOrSilence 只关了读端，挂死的请求会在下方 request
        // 等待里堵死整条链，CHAIN_SILENCE_MS 形同虚设。
        const controller = new AbortController()
        const onOuterAbort = () => controller.abort(options.signal?.reason)
        if (options.signal?.aborted === true) onOuterAbort()
        else options.signal?.addEventListener('abort', onOuterAbort, { once: true })
        const candidateStartedAt = now()
        let candidateFirstByteMs = 0
        const { channel, request } = runInto(candidate, { ...options, signal: controller.signal, traceId }, () => {}, controller.signal)
        let committed = false
        let held = []
        let endValue
        const reader = channel.read()
        try {
          while (true) {
            const row = committed ? await reader.next() : await nextOrSilence(reader, chainSilenceMs())
            if (row.done === true) { endValue = row.value; break }
            const chunk = row.value
            if (candidateFirstByteMs === 0 && chunk?.type !== undefined) candidateFirstByteMs = now() - candidateStartedAt
            if (chunk?.__outcome !== undefined) { endValue = { value: chunk.__outcome }; break }
            // A candidate fault before commit is advanceable — walk to the next
            // link instead of surfacing the error to the caller.
            if (chunk?.__error !== undefined) { endValue = { value: { advance: true, error: chunk.__error } }; break }
            if (committed) { yield chunk; continue }
            held.push(chunk)
            if (commitsAnswer(chunk)) {
              committed = true
              for (const item of held) yield item
              held = []
            }
          }
        } finally {
          // 无条件中止：候选结算后请求本就该停（成功时是空操作），
          // 换跳/静默超时/失败时则是真正切断挂死传输的唯一手段。
          controller.abort()
          options.signal?.removeEventListener('abort', onOuterAbort)
          try { reader?.return?.() } catch {}
          await Promise.race([
            request.catch(() => {}),
            new Promise(resolve => { const timer = setTimeout(resolve, 2000); timer.unref?.() }),
          ])
        }
        if (committed) {
          // The chain owns the ending: emit the winner's usage + finish so the
          // caller sees a complete turn, exactly like a single-model one.
          const outcome = endValue?.value ?? {}
          yield { type: 'usage', usage: outcome.usage ?? { inputTokens: 0, outputTokens: 0 } }
          const kind = outcome.finish === 'max_tokens' || outcome.finish === 'length' ? 'max-tokens' : 'stop'
          yield { type: 'finish', reason: { kind } }
          breaker.recordSuccess(breakerKey)
          recordTurn?.({
            at: Date.now(), model: candidate.id, ok: true, usage: outcome.usage,
            traceId, ttfbMs: candidateFirstByteMs, totalMs: now() - candidateStartedAt,
            switchedFrom: switches.length > 0 ? switches : undefined,
            fallbackCount: switches.length,
            breakerState: 'closed',
          })
          return
        }
        const failure = endValue?.value?.error
        // 取消/外部 abort 不是服务故障：不进熔断，也不留痕为失败（用户主动停）。
        if (failure?.code === CODE.aborted || options.signal?.aborted === true) {
          tried.push(`${candidate.id} (取消)`)
          continue
        }
        // 非重试类失败（auth/配置错）不熔断——换跳也救不了凭据问题；
        // 熔断只记可重试类失败，429 的 Retry-After 覆盖冷却时长。
        const breakerStateBefore = breaker.snapshot()[breakerKey]?.state ?? 'closed'
        if (failure?.retryable !== false) {
          breaker.recordFailure(breakerKey, failure?.message, {
            category: failure?.category,
            retryAfterMs: failure?.retryAfterMs,
          })
        }
        tried.push(`${candidate.id}${failure ? ` (${String(failure?.message ?? 'failed').slice(0, 80)})` : ''}`)
        warn?.(`credit-hub: [${traceId}] 链路 "${entry.name}" 跳过 ${candidate.id}${failure ? ` — ${failure.message ?? ''}` : ''}`)
        // 被跳过的成员失败也留痕，用量统计才完整
        recordTurn?.({
          at: Date.now(), model: candidate.id, ok: false, skipped: true, error: failure?.message,
          traceId, ttfbMs: candidateFirstByteMs, totalMs: now() - candidateStartedAt,
          fallbackCount: switches.length,
          breakerState: breakerStateBefore,
          errorCategory: failure?.category,
        })
      }
      const failureSummary = {
        message: `链路 "${entry.name}" 全部候选失败：${tried.join('; ')}`,
        code: CODE.server, category: 'upstream', retryable: true,
        traceId,
        advanced: advancedCount,
        totalMs: now() - startedWall,
      }
      yield { type: 'finish', reason: { kind: 'error', failure: failureSummary } }
    },

    async * runSingle(options, entry) {
      if (settings().enabled === false) {
        yield { type: 'finish', reason: { kind: 'error', failure: { message: '积分汇通已在设置页关闭', code: 'CONFIG_DISABLED' } } }
        return
      }
      if (entry === null) {
        yield { type: 'finish', reason: { kind: 'error', failure: { message: `积分汇通没有模型 "${options.model}"`, code: CODE.server, category: 'request', retryable: false } } }
        return
      }
      const startedAt = now()
      const traceId = options.traceId ?? mintId('trc')
      let firstByteMs = 0
      // 自有 controller：静默/总时长到期时不仅要停止读取，还要 abort 上游请求；
      // 外层 signal（客户端断开）仍照常透传。
      const controller = new AbortController()
      const onOuterAbort = () => controller.abort(options.signal?.reason)
      if (options.signal?.aborted === true) controller.abort(options.signal?.reason)
      else options.signal?.addEventListener('abort', onOuterAbort, { once: true })
      const innerSignal = controller.signal
      const { channel, request } = runInto(entry, { ...options, signal: innerSignal, traceId }, () => {}, innerSignal)
      let outcome
      let streamError
      let timedOut = false
      const silenceMs = singleSilenceMs()
      const totalMs = singleTotalMs()
      try {
        const reader = channel.read()
        while (true) {
          const remaining = totalMs - (now() - startedAt)
          const totalLimited = remaining <= silenceMs
          const waitMs = Math.max(1, Math.min(silenceMs, remaining))
          const row = await Promise.race([
            reader.next(),
            new Promise(resolve => { const timer = setTimeout(() => resolve(SILENT), waitMs); timer.unref?.() }),
          ])
          if (row === SILENT) {
            timedOut = true
            controller.abort()
            const message = totalLimited
              ? `单模型回合超过 ${Math.round(totalMs / 1000)}s 上限，已中止`
              : `上游 ${Math.round(silenceMs / 1000)}s 无任何输出，已中止`
            streamError = Object.assign(new Error(message), { code: CODE.timeout })
            break
          }
          if (row.done === true) break
          const chunk = row.value
          if (firstByteMs === 0 && chunk?.type !== undefined) firstByteMs = now() - startedAt
          if (chunk?.__outcome !== undefined) { outcome = chunk.__outcome; break }
          if (chunk?.__error !== undefined) { streamError = chunk.__error; break }
          yield chunk
        }
        if (timedOut) {
          // 挂死的渠道可能不响应 abort：给 request 2s 上界，绝不无限等
          try { reader.return?.() } catch {}
          await Promise.race([
            request.catch(() => {}),
            new Promise(resolve => { const timer = setTimeout(resolve, 2000); timer.unref?.() }),
          ])
        } else await request
      } catch (error) {
        streamError = error
      } finally {
        options.signal?.removeEventListener('abort', onOuterAbort)
      }
      const failure = streamError ?? outcome?.__error
      if (failure !== undefined || outcome === undefined) {
        // 崩溃堆栈落日志（warn → logs.jsonl）：只有 message 的错误无法定位
        if (failure?.stack) {
          warn?.(`turn ${entry?.id ?? options.model} 崩溃堆栈: ${String(failure.stack).split('\n').slice(0, 10).join(' ⏎ ')}`)
        }
        const aborted = options.signal?.aborted === true || failure?.code === CODE.aborted
        // 排空 channel 里剩余的块收尾帧（flushTails 在错误前推入的 block-end），
        // 有 2s 上界——渠道实现若没关闭也不无限等。
        try {
          const drain = channel.read()
          while (true) {
            const row = await Promise.race([
              drain.next(),
              new Promise(resolve => { const timer = setTimeout(() => resolve({ done: true }), 2000); timer.unref?.() }),
            ])
            if (row.done === true) break
            if (row.value?.type !== undefined) yield row.value
          }
        } catch {}
        yield {
          type: 'finish',
          reason: {
            kind: aborted ? 'aborted' : 'error',
            failure: {
              message: String(failure?.message ?? 'credit-hub turn failed').slice(0, 500),
              code: typeof failure?.code === 'string' ? failure.code : CODE.transport,
              // 统一错误模型（清单 #7）：category / retryable 随帧下发，
              // 前端与降级链不再各自推断。
              ...(failure?.category !== undefined ? { category: failure.category }
                : { category: aborted ? 'aborted' : 'network' }),
              retryable: failure?.retryable === true,
              traceId,
              ...(Number.isInteger(failure?.status) ? { status: failure.status } : {}),
            },
          },
        }
        recordTurn?.({ at: startedAt, model: entry.id, ok: false, error: failure?.message, traceId, ttfbMs: firstByteMs, totalMs: now() - startedAt, errorCategory: failure?.category, breakerState: breaker.snapshot()[entry.id]?.state ?? 'closed' })
        return
      }
      yield { type: 'usage', ...(outcome.usage !== undefined ? { usage: outcome.usage } : { usage: { inputTokens: 0, outputTokens: 0 } }) }
      const finishToken = outcome.finish
      const kind = finishToken === 'max_tokens' || finishToken === 'length' ? 'max-tokens' : 'stop'
      yield { type: 'finish', reason: { kind }, ...(kind === 'stop' && !['stop', 'end_turn', 'stop_sequence'].includes(finishToken) ? { upstreamFinish: finishToken } : {}) }
      recordTurn?.({ at: startedAt, model: entry.id, ok: true, usage: outcome.usage, traceId, ttfbMs: firstByteMs, totalMs: now() - startedAt })
    },
  }

  return {
    route: ROUTE_MAIN,
    adapter,
    catalog,
    invalidate,
    combos,
    /** 成员熔断快照（管理面/调试用）。 */
    breaker: () => breaker.snapshot(),
    /** 手动重置熔断（管理面单独暴露，POST + 前端二次确认）。 */
    resetBreaker: ids => breaker.reset(ids),
    /**
     * 目录缓存状态（统一诊断快照的一部分）。
     * cacheAgeMs 超 TTL 说明下一次调用会重算；inflight 为 true 说明正在重算。
     */
    catalogStatus() {
      const age = catalogCache ? now() - catalogAt : null
      return {
        modelCount: catalogCache?.length ?? 0,
        cached: catalogCache !== undefined,
        cacheAgeMs: age,
        ttlMs: 45_000,
        stale: catalogCache === undefined || age === null || age >= 45_000,
        inflight: catalogInflight !== null,
        // 沿用上次清单的陈旧条目数（来源失败但保留了旧模型）
        staleCount: lastStaleCount,
      }
    },
    /** 渠道健康画像（成功率/延迟/失败分类/恢复时间）——诊断导出与趋势用。 */
    channelHealth: () => channelHealth.snapshot(),
    /** 熔断聚合计数（统一诊断快照用）。 */
    breakerSummary() {
      const rows = Object.values(breaker.snapshot())
      const count = state => rows.filter(row => row.state === state).length
      const cooldowns = rows.map(row => row.cooldownRemainingMs ?? 0).filter(ms => ms > 0)
      return {
        total: rows.length,
        open: count('open'),
        halfOpen: count('half-open'),
        closed: count('closed'),
        cooldownRemainingMs: cooldowns.length > 0 ? Math.max(...cooldowns) : 0,
      }
    },
    /** 目录来源状态（清单：诊断闭环）——总览页按来源显示异常而非笼统零模型。 */
    sourceStatus() {
      const rows = catalogCache ?? []
      const staleOf = source => rows.filter(row => row.source === source && row.stale === true).length
      const out = {}
      const degrade = sourceDegrades.get('workbuddy') ?? null
      out.workbuddy = {
        ok: degrade === null,
        count: rows.filter(row => row.source === 'workbuddy').length,
        stale: staleOf('workbuddy'),
        ...(degrade ? { error: String(degrade).slice(0, 200) } : {}),
      }
      const up = sourceDegrades.get('upstream') ?? null
      out.upstreams = {
        ok: up === null,
        count: rows.filter(row => row.source === 'upstream').length,
        stale: staleOf('upstream'),
        ...(up ? { error: String(up).slice(0, 200) } : {}),
      }
      const pk = sourceDegrades.get('pack') ?? null
      out.pack = {
        ok: pk === null,
        count: rows.filter(row => row.source === 'pack').length,
        stale: staleOf('pack'),
        ...(pk ? { error: String(pk).slice(0, 200) } : {}),
      }
      return out
    },
    async setCombos(list) {
      stores.routes.update(data => ({ ...data, combos: list }))
      invalidate()
    },
  }
}
