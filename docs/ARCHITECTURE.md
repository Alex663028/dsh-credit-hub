# 架构

本文描述 dsh-credit-hub 的进程结构与请求流转路径。面向维护者与想理解内部机制的贡献者。

## 总览图

```
┌─────────────────────────── DeepSeek Harness Host (Node) ───────────────────────────┐
│                                                                                     │
│  index.js — 插件装配层                                                              │
│  ├─ createStores()            settings/routes/accounts/usage 持久化 (0600+ACL)      │
│  ├─ createWorkbuddyRuntime()  WorkBuddy/CodeBuddy 原生渠道（登录/刷新/签到）        │
│  ├─ createUpstreamRuntime()   自填上游 + 13 预设（千帆 AK:SK 自动换 token）         │
│  ├─ createPackBridge()        pk/<provider>/<model> 桥接 channel-pack 渠道          │
│  ├─ mountAccountPack()        vendored channel-pack（raccoon/qoder/trae/…）         │
│  ├─ createHubRuntime()        ★ 统一目录 + 降级链 + 熔断器 + trace-id               │
│  ├─ startGateway()            127.0.0.1:8330 OpenAI/Anthropic/Responses 三线兼容    │
│  └─ createApiRoutes()         /api/credit-hub 管理面（回环 + Origin 校验）          │
│                                                                                     │
│  ctx.llm.registerAdapter(['credit-hub']) → 宿主模型选择器出现「积分汇通」分组        │
└─────────────────────────────────────────────────────────────────────────────────────┘
                          │ /plugins/<pkg>/client.js
                          ▼
┌─────────────────────── 浏览器半身 client.js（单文件 bundle） ───────────────────────┐
│  IIFE + 幂等守卫 → ModuleLoader.load(descriptor) → settings/plugins.* Slot 注册    │
│  页面：总览 / 账号渠道 / API 中转 / 降级链 / 网关 / 日志                            │
│  「一键签到」按钮：credits.claimAll(全部在用渠道) ∥ workbuddy/checkin(cn 账号)      │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

## 请求流转（一次聊天请求）

```
外部 Agent / DSH 聊天框
    │ POST /v1/chat/completions（或 /v1/messages、/v1/responses）
    ▼
startGateway（src/forward.js）
    ├─ authorized()      Key 匹配（Bearer/x-api-key/api-key/?key= 白名单式兼容）
    ├─ traceOf()         x-credit-hub-trace 响应头（客户端 x-request-id 优先）
    └─ harnessOptions()  线格式 → 宿主统一 chunk 形状
    ▼
hub.adapter.prepareCall('credit-hub', modelId)   （src/hub.js）
    ├─ catalog()         45s 缓存 + 并发单飞 + 重入闸门（防自激递归 OOM）
    ├─ resolveModel()    未知模型 fail-fast；reasoning efforts 消毒
    └─ 按来源分发：
        ├─ wb/*   → workbuddy.streamTurn（refresh 单飞，账号池轮转）
        ├─ up/*   → upstreams.streamTurn（openai-chat / anthropic-messages 双线；
        │           qianfan 预设先 AK:SK → IAM token，缓存到期自动续）
        ├─ pk/*   → packBridge.streamTurn（宿主 llm 进程内转发）
        └─ combo/*→ runCombo（降级链）
    ▼
runCombo（降级链核心）
    ├─ breaker.canTry()      冷却成员直接跳过（半开例外放行一次试探）
    ├─ runInto(candidate)    每候选独立 AbortController + 静默看门狗
    ├─ commitsAnswer()       首个「答案」块前失败 → advance 换下一跳（对调用方不可见）
    ├─ recordFailure/Success 连续 3 败 → 熔断（30s 起指数退避，封顶 10min）
    └─ recordTurn            traceId + TTFB + 总耗时 → usage.json + 日志
    ▼
流式帧（统一 chunk 形状）→ 网关按请求线格式重新编码 → SSE 给调用方
```

## 模块清单

| 文件 | 职责 | 备注 |
| --- | --- | --- |
| `index.js` | 装配 + 生命周期 + 定时任务 + usage 统计 | 宿主半身入口 |
| `client.js` | 浏览器半身（单文件 bundle，宿主只认单入口） | IIFE 幂等守卫 |
| `src/hub.js` | 统一目录 / 降级链 / 熔断接入 / 失败帧 | 核心 |
| `src/breaker.js` | 成员健康度：熔断/冷却/半开（内存态） | 批次五 |
| `src/forward.js` | 8330 网关 + 三线协议转换 + trace-id + 限流 | |
| `src/routes.js` | 网关路由表（声明式）；新增协议线只需加一行 | 优先级一 |
| `src/aggregate.js` | 自填上游 + 预设 + 千帆 token 续期 | |
| `src/workbuddy.js` | WorkBuddy 渠道运行时（协议对齐 workbuddy2api） | |
| `src/workbuddy-adapter.js` | WorkBuddy 独立 provider 车道 | |
| `src/pack-bridge.js` | pk/* 桥接宿主 llm | |
| `src/pack-mount.js` | channel-pack 挂载/卸载/状态 | |
| `src/normalize.js` | 上游 SSE → 统一 chunk | openai-chat / anthropic |
| `src/wire.js` | 宿主 chunk → 上游请求体 + WorkBuddy 出站修正 | |
| `src/http.js` | postJson/getJson/postSse + UpstreamError（category/retryable） | 统一错误模型 |
| `src/validate.js` | 管理面输入校验（400 + 逐字段原因） | |
| `src/rate-limit.js` | 令牌桶限流 + 鉴权失败计数器 | 优先级六 |
| `src/sse.js` | 统一 SSE 写出器（三线共用：64MB 上限 / 断开 / 背压 / 幂等收尾） | 优先级四 |
| `src/log-file.js` | 异步 JSONL 日志（内存队列 + 批量 flush + 无丢行轮换） | 优先级六 |
| `src/runtime-state.js` | 进程内/持久化状态边界清单 + 数据目录进程锁（多实例检测） | 优先级五 |
| `src/single-flight.js` | 单飞（并发共享同一次执行，失败必释放 key） | 正确性 |
| `src/cross-process-lock.js` | 跨进程文件锁（owner token + 心跳）+ `withLock` | 多实例 |
| `src/channel-health.js` | 渠道健康画像 + 陈旧目录兜底（来源失败保留旧清单） | 渠道风险 |
| `src/async-boundary.js` | 统一异步边界：标准化超时/取消、任务注册表 | 容错 |
| `src/store.js` | JSON 持久化（原子写 + fsync + 迁移） | |
| `src/api.js` | 管理面 REST 路由 | |
| `src/util.js` | mintId / clamp / createRing | |

## 关键设计决策

- **client.js 是构建产物，源码在 `client/`**：宿主 `dsh-client-modules` 只认每插件一个单文件 bundle（懒加载/combo/HMR/revision 全围绕单入口设计），所以发布产物必须是 `client.js`。但单文件维护成本高，故源码按页面拆成 `client/NN-*.js` 片段，由 `tools/build-client.mjs` **原样拼接**（不做任何转换，产物与手写单文件完全等价）。一致性由 `test/client-apply.mjs` 与 `test/release-check.mjs` 双重守护：拼接结果必须与磁盘上的 `client.js` 逐字节相同。新增页面 = 加一个片段 + 在壳里挂一行，不碰其它页面。
- **降级链的 commit 语义**：候选在吐出第一个答案块之前失败，客户端完全无感（held 缓冲丢弃）；推理增量不算答案——"想了很久才撞墙"正是降级最值钱的场景。
- **熔断是内存态**：不落盘。重启复位是特性不是缺陷——避免把一次抖动永久写进配置。
- **catalog 重入闸门**：宿主 llm 注册表枚举可能经 packBridge 反向调 catalog（自激递归曾致 OOM exit 134）。in-flight 等待 2s 上限：正常并发等得到，真递归拿空清单，不死锁也不指数展开。
- **refresh 单飞**：WorkBuddy refreshToken 上游反重放（并发第二发整条链作废 12153），按账号严格串行化。
- **管理密钥分库**：`adminKey` 存 `secrets.json`（0600），不进 `settings.json`——后者是 0644 的普通配置且会被 `GET /settings` 原样回显，同库保存等于把密钥交给任何能读页面的人。对外只回 `adminKeySet` 布尔，校验走 `timingSafeEqual`。
- **SSE 三线同源**：三条协议线共用 `createSSEWriter`，上限/断开/背压/收尾语义只有一处实现。旧版只有 OpenAI 线有 64MB 上限，Anthropic 与 Responses 无上限是可写入 OOM 的真实缺口。
- **日志不阻塞事件循环**：落盘走内存队列 + 异步批量 flush；队列有上限（溢出丢最旧并告警一次），轮换按已写字节数判断且不丢行。同步 `appendFileSync` + `statSync` + `renameSync` 在网关热路径上会拖慢 SSE 首字节。
- **诊断数据模式（隐私边界）**：`settings.diagnosticMode` 三档——`metrics`（默认，
  只收结构化指标：模型/状态/字节/分类，message 一律替换成 `[metrics-only]`）、
  `detailed`（允许文本与上游错误原文，仍做 `body=` 脱敏）、`off`（完全静默）。
  落盘、内存环、`/logs` API 三处都必须过这一道——任何一处漏掉边界就名存实亡。
- **渠道健康画像**：每个来源的成功/失败时间、错误分类、连续失败、延迟、**恢复时间**
  （从连续失败回到成功的那一刻）。`GET /metrics/export` 一次拿走全部渠道健康 +
  熔断 + 目录 + 网关 + 用量——没有导出接口时这些只能人肉翻日志，无法发现趋势恶化。
- **陈旧目录兜底**：来源失败时保留上次成功清单并逐条打 `stale: true`，绝不因为一个
  渠道失败就让它从目录里整段消失；上游 discover 失败同样保留旧清单并标记陈旧。
- **迁移状态机**：迁移按版本声明、顺序执行、已应用的记进 `settings.migrations`；
  执行前整体备份到 `backup/<stamp>/`；每个迁移应用后立即落盘；任一抛错即中止并带出
  错误（绝不把失败当成功），数据可从备份恢复。旧版只有 schemaVersion 的安装把该版本
  当作已应用下界，避免升级后重跑。
- **统一异步边界**（`src/async-boundary.js`）：`withTimeout` 超时以标准化
  `AsyncBoundaryError(TIMEOUT)` 拒绝（不再各处 `new Error('timeout')`）、
  `runScoped` 带 signal+超时并取消工作、`createTaskRegistry` 登记在飞任务
  （`/metrics` 可见当前并发，dispose 统一取消）。
- **诊断只落结构指纹**：11128 诊断文件只含键名/类型/长度（深度封顶，敏感键名打码），除白名单枚举外不写任何字符串内容——诊断价值在形状比对，不在正文。
- **聚合目录名字带渠道**：宿主选择器只渲染 `name`（`description` 看不到）。积分汇通分组里混着十几个上游渠道，只给模型名根本分不清选哪个——`name` 直接带渠道前缀（`DeepSeek · DeepSeek Chat`），并按渠道排序（`localeCompare('en')`，避免中文渠道名被排到最前）。`id` 不变，网关/降级链/`resolveModel` 解析不受影响。
- **运行时 vs 持久化状态是显式边界**：熔断器、令牌桶、鉴权失败计数、模型目录缓存、11128 负缓存、refresh 单飞队列、渠道包挂载标记、日志队列、千帆 token 缓存全部是**进程内**状态——重启即复位、**不跨实例共享**。持久化的只有 settings / secrets / accounts / routes / usage / gateway key / logs / pack state。这条边界登记在 `src/runtime-state.js`，由 `GET /api/credit-hub/diagnostics` 的 `runtimeState` 字段原样暴露，避免运维把进程内数字当成跨进程事实。
- **多实例：能安全双开，但网关只有一份**。同一 `{DSH_HOME}` 起第二个实例时：
  - refresh 走 `src/cross-process-lock.js` 文件锁串行（先探测再写、owner token + 心跳、
    过期可接管、只删自己的锁），拿不到锁的实例**跳过该轮**而不是并发发第二发（反重放 12153）；
  - 日志与用量**分片写**（`logs.satellite-<pid>.jsonl` / `usage.satellite-<pid>.json`），
    读 usage 时合并：计数相加、lastAt 取 max、样本只取主实例；
  - 网关端口只有主实例监听，第二实例 `blockedReason()` 明确报「端口已被另一实例占用」，
    不当崩溃处理；
  - `instance.lock` 仍用于「我是不是唯一实例」的检测与告警。
  仍未做：跨实例 catalog 共享与 IPC 广播（两边各自缓存目录，短暂不一致可接受）。

## 测试与 CI

```
node test/run.mjs        # 41+ 单元/集成/网关 e2e（进程级看门狗 10min + 显式退出）
node test/render-smoke.mjs  # UI 渲染冒烟
```

GitHub Actions：Node 22/24 × Ubuntu/Windows 四矩阵，语法检查 → Host tests → UI 冒烟 → package files 完整性 → npm audit（非阻断）。
