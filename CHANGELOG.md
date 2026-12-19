# 更新日志

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)：`0.x` 阶段次版本号表示**能力批次**，
修订号表示修复与打磨。所有版本都保留在 [插件市场索引](market-index.json) 中，可回退到任意历史版本。

---

---

## [0.6.5] — 2026-12-19

### 修复
- **「刷新模型清单」按钮点了报 not found**：客户端 `api()` 按「是否传
  body」决定 HTTP 方法，未传 body 走 GET；而 Host 侧路由只注册了
  `POST /refresh-models`，于是 GET 匹配不到任何路由、返回 404。
  总览页与渠道页两处入口都改为显式传 `{}` 触发 POST。
  （0.6.4 发布的两个入口均有此问题。）

---

## [0.6.4] — 2026-12-19

### 新增
- **渠道页一键刷新模型清单**：「设置 → 积分汇通 → 渠道」页顶部新增
  「刷新模型清单」卡片按钮，调用已有的 `POST /refresh-models` 端点
  （清 WorkBuddy 缓存 → 逐上游重新 discover → 强制重算目录）。
  此前该入口只藏在总览页底部一个开关卡片里、标签只写「刷新」，极易被当成
  普通刷新而忽略——而实际管理渠道的是渠道页，那里没有入口。
  现在点一下即覆盖旧清单：新上架的模型立即出现，已下线的立即消失，
  单条上游失败不中断并在 toast 里逐条汇报。

---

## [0.6.3] — 2026-12-13

### 修复
- **适配 DSH 0.3.0-rc.1**：`package.json` 新增 `engines.dsh: ">=0.2.2-rc.5 <0.4.0"`。
  此前只声明了对 `@deepseek-ai/dsh-credentials` / `@deepseek-ai/dsh-llm` 的
  peer 范围（`^0.2.0-rc.1` 及更早），DSH 0.3 会把插件判为 `incompatible-version`
  并**整个 bundle 跳过**，表现为设置里没有「积分汇通」、Host 半身（模型车道、
  网关、REST 管理面）都不挂载。
- 两条 peer 范围各自追加 `|| ^0.3.0-rc.1`，与实际解析到的 0.3.0-rc.1 对齐
  （`engines.dsh` 存在时由它单独裁决，peer 仅作声明准确性）。
- 不改任何运行时代码：0.3.0 下 `ctx.llm.registerAdapter`、`ctx.commands`、
  `ctx.credentials`、`ctx.webServer`、`settings.section` /
  `plugins.bundle.config` 两个 Slot 及其注册选项均未变，
  `window.__ModuleLoader__` 客户端 bundle 格式仍在用。

---

## [0.6.2] — 2026-11-29

全仓库审计：**脱敏复查 + 版本一致性**，并修掉审计发现的真问题。

### 脱敏审计
- 用 `tools/audit-secrets.mjs`（全文件）与 `tools/audit-secrets-large.mjs`
  （vendor/pack.js 2.6MB + test/run.mjs）扫描 72 个跟踪文件：密钥形态（sk-*、
  Bearer 长串、私钥块、AK:SK）、邮箱、手机号、Windows 用户路径、凭据字面量赋值、
  内网 IP、长中文串（对话残留）。**零真实命中**——所有命中均为误报（wasm 绑定
  标识符、测试桩 `'sk-test-…'`、`apiKey: 'public'` 是文档化的 OpenCode 匿名车道）。
- 运行时数据未入库（accounts/settings/secrets/usage/logs/diag/instance.lock 均无）。

### 修掉的三个真问题
- 🔴 **`.gitignore` 的行内注释让条目全部失效**。git 的 `.gitignore` **不支持行内
  注释**——`/secrets.json          # 管理密钥` 整串被当成模式，永远匹配不到文件。
  实测（`git check-ignore`）确认：带行内注释时 `secrets.json` 未被忽略，去掉注释才
  生效。管理密钥若在仓库根被运行就会入库——这是真实泄露路径。改为注释独立成行。
- 🔴 **`.gitignore` 漏了新产生的运行时文件**：`secrets.json`（管理密钥）、
  `usage.json`、`logs.jsonl`、`logs.*.jsonl` / `usage.*.json`（多实例分片）、
  `diag/`、`instance.lock`、`backup/`。全部补上。
- README 发布示例里的版本号 `0.5.1` 已过时，改成 `0.6.2`。

### 防回归
- `test/release-check.mjs` 新增两道检查：
  - `.gitignore` 模式覆盖 11 类运行时/凭据文件（静态解析）；
  - **git 实测**：`git check-ignore` 验证每个真实文件名确实被忽略——
    纸上匹配不算数，git 行为才算数（本次真问题就是这么抓到的）。

---

## [0.6.1] — 2026-11-29

**宿主模型选择器里按渠道可区分**。反馈：积分汇通分组里混着十几个上游渠道
（DeepSeek / OpenAI / 商汤…），只显示模型名，根本分不清选哪个——选择器只渲染
`name`，`description` 里的渠道名看不到。

### 修复
- 聚合目录的 `name` 直接带渠道前缀：`DeepSeek · DeepSeek Chat`、
  `OpenAI · GPT-4o`、`降级链 · fast`。同一渠道的模型自然排在一起，
  不用翻 description。
- `id` 不变：网关、降级链、`resolveModel` 解析完全不受影响。
- 客户端各页面本来就已按渠道分组（上游页每行一个渠道、`upstreamId` 过滤），
  无需改动。

---

## [0.6.0] — 2026-11-29

外审第二轮：渠道风险、隐私边界、迁移状态机、容错基础设施、可观测性导出。

### 渠道风险（最紧迫）
- 🔴 **渠道健康画像**（新增 `src/channel-health.js`）。每个来源的成功/失败时间、
  错误分类、连续失败、延迟、**恢复时间**（从连续失败回到成功的那一刻——运维要回答
  「熔断多久恢复」）。目录计算时逐来源记录，`GET /metrics/export` 一次拿走全部。
- 🔴 **陈旧目录兜底**。旧实现来源失败时直接把该来源模型从目录抹掉——用户看到的是
  「模型突然少了一半」，分不清是渠道坏了还是模型下架。现在保留上次成功清单并逐条
  打 `stale: true`，下次成功自动清除。上游 `discover()` 失败同样保留旧清单 +
  `entry.stale` 标记，`status()` 汇报陈旧来源数。**一个渠道失败不再影响其他渠道目录。**

### 隐私
- 🔴 **诊断数据模式**（`settings.diagnosticMode`）。三档：
  - `metrics`（默认）：只收结构化指标，`message` 一律替换成 `[metrics-only]`——
    诊断/堆栈/上游错误不再间接泄露对话或环境；
  - `detailed`：允许文本与上游错误原文（仍做 `body=` 脱敏），排查具体问题时显式开启；
  - `off`：完全静默。
  落盘、内存环、`/logs` API 三处同口径，任何一处漏掉边界就名存实亡。

### 数据迁移
- 🔴 **迁移状态机**（`store.migrate()` 重写）。旧实现是一段硬编码逻辑：迁移写好就
  改不动、没有备份，失败会把用户数据写坏且无法回退。现在迁移按版本声明、顺序执行、
  已应用的记进 `settings.migrations`；执行前把 settings/accounts/routes **整体备份**
  到 `backup/<stamp>/`；每个迁移应用后立即落盘（中途崩溃不丢进度）；任一抛错即中止
  并带出 `failed` 信息，绝不把失败当成功。旧版只有 schemaVersion 的安装把该版本当
  已应用下界，避免升级后重跑。

### 容错基础设施
- 🔴 **统一异步边界**（新增 `src/async-boundary.js`）。代码里散落十几处「异步必须可
  取消/必须超时/卸载必须清理」的修补，现在收口成三件：`withTimeout`（超时以标准化
  `AsyncBoundaryError(TIMEOUT)` 拒绝，不再各处 `new Error('timeout')`）、
  `runScoped`（signal + 超时，取消时把原因传给工作）、`createTaskRegistry`
  （在飞任务登记，`snapshot()` 给当前并发，`dispose()` 统一取消）。周期任务已
  登记，卸载时统一清理。

### 可观测性
- 🔴 **`GET /api/credit-hub/metrics/export`**：一次拿走渠道健康、熔断（含条目）、
  目录状态、网关（running/bind/stats/blockedReason）、用量、运行时状态与在飞任务。
  没有导出接口时只能人肉翻日志，无法发现趋势性恶化；有了它才能接外部监控。

### 测试
- 渠道健康：成功/失败/延迟/恢复时间、快照排序、陈旧目录合并（保留+标记/不用旧的/从没有过）；
- 诊断模式：metrics 丢弃文本（任何字段不得泄漏）、detailed 保留、off 静默；
- 迁移状态机：版本顺序、备份目录、幂等、旧 schema 安装不重跑；
- 异步边界：标准化超时错误、signal 取消、超时取消、注册表快照/取消/清理；
- metrics 导出：五类数据一次到位；
- 上游 discover 失败：旧清单保留 + stale 标记 + 目录条目带标记 + status 计数。

---

## [0.5.3] — 2026-11-29

CI 修复（0.5.2 的 bisect 测试在 windows-latest 上 `spawnSync ETIMEDOUT`）。

### 修复
- `tools/bisect-11128.mjs` 的探测请求**加 8s 超时**（`AbortController`）。
  旧版无超时：网关没起或挂死时 fetch 永久 pending，工具卡死——CI 上表现为
  `spawnSync ETIMEDOUT`，本地表现为「跑 bisect 没反应」。超时按「探测失败」处理，
  二分继续；网络错误（ECONNREFUSED 等）也归一成结构化结果而非抛栈。
- 测试侧 spawn 超时 15s → 30s（探测本身现在最多 8s，留余量）。

---

## [0.5.2] — 2026-11-29

把上一轮标记为「后续工作」的两项做完：**多实例不再只是告警，而是真互斥**；
**bisect 定位不再需要手工找载荷**。

### 多实例真支持（文件锁 + 分片写）
- 🔴 **跨进程 refresh 互斥**（新增 `src/cross-process-lock.js`）。上一轮只做了进程内
  单飞 + 数据目录锁告警；同一 `{DSH_HOME}` 起第二个实例时，两个进程仍会同时 refresh
  同一账号 → 上游反重放（12153）整链作废。现在：
  - 文件锁（`xproc-<key>.lock`）含 owner token + pid + 心跳（TTL 30s）；
  - **先探测再写**：他人持有时有界等待（refresh 2s），仍拿不到就**跳过这一轮**
    （token 尚有 10min 余量，下轮 tick 再试）——绝不并发发第二发；
  - 过期 / 死进程的锁可被接管；`release` 只删自己的锁（绝不误删新占用者）；
  - 心跳定时器按 key 登记，`release` 必须清掉（否则定时器泄漏）。
- 🔴 **网关端口归属明确化**。第二实例抢 8330 不再表现为含糊的启动失败/崩溃告警，
  而是 `gateway.blockedReason()` 给出「端口 8330 已被另一个实例占用」，经
  `/diagnostics.gateway.blockedReason` 与设置页可见；主实例不受影响。
- 🔴 **日志与用量分片写 + 读时合并**。第二实例（satellite）写自己的
  `logs.satellite-<pid>.jsonl` 与 `usage.satellite-<pid>.json`，不再与主实例
  互相覆盖；读 usage 时合并所有分片：**计数相加、lastAt 取 max、样本只取主实例**
  （避免两个实例的 TTFB 样本混在一起污染分位数）。
- `runtime-state.js` 登记新增的 `refreshCrossProcess`（filesystem 作用域）。

### bisect 定位
- `tools/bisect-11128.mjs` 现在支持三种载荷来源：直接给文件、给目录（**按 mtime**
  取最新，不是文件名字典序——`old.json` 会排在 `newest.json` 之后）、或约定环境变量
  `CREDIT_HUB_BISECT_PAYLOAD_DIR=<dir>`（不带参数自动取最新）。
- Key 改为懒读：载荷解析与用法指引不再因为「网关还没起」就崩。
- 路径不存在时给用法指引而不是 ENOENT 堆栈。
- 插件**启动时**清理旧版遗留的 `11128-body-*.json`（含对话正文）——上一轮只在
  落新指纹时删，若不再发生 11128，旧文件会一直留着。

### 测试
- 跨进程锁：获取/同进程重取/他人持有拒绝/死进程接管/只删自己的锁/`withLock` 跳过语义；
- 网关 `blockedReason`：第二实例端口冲突必须给出明确原因且主实例不受影响；
- bisect 载荷解析：目录参数取 mtime 最新、env 约定目录、不存在给指引、空目录给指引。

---

## [0.5.1] — 2026-11-29

发布流程验证版本：**无功能变更**，仅用于端到端验证 `tools/release.mjs`（0.5.0 引入的
原子发布命令）在真实仓库上工作正常。

### 内部
- 用 `node tools/release.mjs 0.5.1` 完成版本号 / CHANGELOG / market-index / 测试的
  原子化发布，验证「基线测试 → 写版本号 → 再跑测试 → 提交 → 钉索引 → 终检」全链路。
- 修复 POSIX 权限测试在 Linux 上的 ENOENT：`createStores` 不会主动落盘 `settings.json`，
  测试必须先触发一次真实写入再断言 0600/0644（Windows 上该分支跳过，所以本地没暴露）。

---

## [0.5.0] — 2026-11-29

外审代码问题的第一批修复。主题：**凭据隔离、诊断不落正文、日志不阻塞事件循环、SSE 语义统一**。

### 安全
- 🔴 **11128 诊断落盘不再写用户正文**。旧实现首次被渠道校验拦截时会把**完整请求体**
  （含全部对话、system 提示词、工具参数）写到 `{DSH_HOME}/credit-hub/diag/11128-body-*.json`。
  现在改为只写**结构指纹**：键名、JS 类型、数组长度、字符串长度，深度封顶 6 层；
  字符串除白名单枚举（`user` / `assistant` / `tool` / `text` …）外一律只记 `len`；
  键名命中 `key|token|secret|password|credential|authorization|cookie|session|signature`
  的只记 `<redacted>`。写入时会顺手删除历史遗留的 `11128-body-*` 文件。
- 🔴 **管理密钥与普通设置分库**。`adminKey` 从 `settings.json`（0644、且被 `GET /settings`
  原样回显）迁到 `secrets.json`（0600 原子写 + fsync + Windows ACL 收紧）。
  - `GET /settings` 与 `POST /settings` 的响应**永不包含 `adminKey`**，只回 `adminKeySet: boolean`。
  - 校验改为 `crypto.timingSafeEqual` 常量时间比较，长度不等直接拒绝（不再用 `!==`）。
  - 旧版残留自动迁移：先写 `secrets.json` 再删 `settings.json` 旧键，中途崩溃不丢凭据；
    旧位置若还有副本，每次写入都会一并清掉。
  - 传 `adminKey: ""` 即关闭强鉴权，`secrets.json` 里整键删除（不留空串）。

### 性能
- 🔴 **异步落盘日志**（新增 `src/log-file.js`）。旧版每条日志都走
  `appendFileSync` + `existsSync` + `statSync`，轮换时还 `renameSync`——网关热路径每请求
  数条日志，全部同步阻塞事件循环，SSE 首字节会因此抖动。现在：
  - `push()` 只入内存队列，绝不碰磁盘；`setImmediate` 批量 flush，同一请求的多条日志合一次写。
  - 队列上限 2000 条：溢出丢**最旧**的行并只告警一次（宁可丢日志也不 OOM）。
  - 异步 `appendFile` + 串行化写锁；按已写字节数判断轮换，轮换不丢行，`.old` 只保留一份。
  - 写失败只告警一次并把行放回队列重试；`close()` 保证残留写完。

### 协议一致性
- 🔴 **统一 SSE 写出器**（新增 `src/sse.js`，三条协议线共用）。旧版只有 OpenAI 线有
  64MB 响应上限，Anthropic `/v1/messages` 与 Responses `/v1/responses` **完全没有上限**——
  失控上游可以一路写到 OOM。现在：
  - 三条线共用 64MB `capBytes`、同一套超限/断开/收尾语义。
  - 超限即停止消费上游（不再把剩余 token 拉进来），并发一条协议内的截断错误帧
    （OpenAI: 带 `code: RESPONSE_CAP` 的 error 帧 + `[DONE]`；Anthropic: `error` 事件；
    Responses: `response.failed`），已交付内容仍正常收尾。
  - 客户端断开（`close` 且未 `writableEnded`）自动置 `aborted`，后续写入静默丢弃，
    结果标记 `CLIENT_GONE` 而非伪造成功收尾。
  - `end()` 幂等：重复调用不会二次 `res.end()`（旧版 catch 分支常重复 end）。
  - 背压可观测：`res.write() === false` 通过 `backpressure` 暴露。
  - 截断收尾帧有 64KB 预留额度，不会刚放开 cap 又被挡住。

### 运行形态
- 🔴 **进程内状态与持久化状态划为显式边界**（新增 `src/runtime-state.js`）。插件有大量
  只在**一个进程**里成立的状态：熔断器、令牌桶、鉴权失败计数、模型目录缓存、11128 负缓存、
  WorkBuddy refresh 单飞队列、渠道包挂载标记、日志队列、千帆 token 缓存。旧版没有任何地方
  记录这条边界，导致两个后果：运维以为熔断/限流跨进程共享（排查方向跑偏），以及同一
  `{DSH_HOME}` 起第二个实例时两边各算各的、静默互相覆盖 settings/logs/usage。
  - `RUNTIME_STATE` 逐条登记「是什么 / 复位语义 / 多实例影响」，`PERSISTED_STATE` 对照
    列出持久化文件；两者都由 `GET /api/credit-hub/diagnostics` 的 `runtimeState` 字段暴露。
  - 新增 `instance.lock`（pid + host + 心跳，TTL 90s）：检测到另一实例时**告警但不阻断启动**
    （双开比起不来好，端口冲突由 listen 的 EADDRINUSE 兜住）；死进程/过期心跳的锁可接管，
    未持锁的实例不会误删他人锁文件。
  - 为什么不能多实例：refresh 必须单飞（上游反重放 12153 整链作废）、渠道包 8326 只允许一份、
    settings/logs/usage 后写者胜。要真正支持需要文件锁 + IPC，列为后续工作。

### 工具
- **原子发布命令 `tools/release.mjs`**（`pnpm release <version>`）。旧流程手工五步
  （bump → 写 CHANGELOG → 跑测试 → 手算 commit 写 market-index → push），漏任一步
  都会导致「升级了但版本号不对」或 CI 红。现在一条命令完成，且任一环节失败**整体还原**：
  - 先校验后写盘：版本号递增、CHANGELOG 有 `## [x.y.z]` 小节、工作区无未提交的
    非发布文件、market-index 未占用该版本——全部通过才开始改文件。
  - 基线测试 → 写版本号 → 再跑一遍测试 → 提交 → 回填 market-index → 终检 release-check。
  - `--dry-run` 只校验；`--push` 额外推送。
  - market-index 钉前一次提交（自指 hash 无解），与仓库既有 `chore(release): … 同步（钉 …）`
    历史约定一致。
- `tools/bisect-11128.mjs` 改为读**显式传入**的完整请求体文件（诊断落盘已不含正文），
  并会列出已有结构指纹帮助比对维度。

### 可维护性
- 🔴 **`client.js` 拆分为源码片段 + 构建产物**。宿主 `dsh-client-modules` 要求每插件
  只有一个 `exports["./client"]` 入口（懒加载/combo/HMR/revision 全围绕单入口设计），
  所以产物必须是单文件；但 1730 行单文件改一个页面要满文件找位置、diff 噪声大、
  多人改不同页面必冲突。现在：
  - 源码按页面拆成 `client/00-register-header.js` … `client/14-slot-register.js`
    共 15 个片段（i18n / atoms / RPC / 各页面 / 页面壳 / 槽位注册）；
  - `tools/build-client.mjs` **原样拼接**（不做任何转换，产物与手写单文件完全等价，
    不引入打包器/作用域包装/sourcemap 的新故障面）；
  - `node tools/build-client.mjs --check` 校验一致性；`test/client-apply.mjs` 与
    `test/release-check.mjs` 双重断言「拼接结果 == 磁盘上的 client.js」，
    直接手改产物会在 CI 红（下次构建也会被覆盖）；
  - `client/README.md` 记录片段顺序与「加一个新页面」的五步。

### 测试
- **单飞抽成独立模块**（新增 `src/single-flight.js`）。`refreshToken` 上游反重放
  （同账号并发第二发会让整条链作废 12153）是**正确性要求**而非优化，但旧实现把
  「Map + 命中复用 + `finally` 清理」内联在各处，漏一处清理就是账号永久卡在刷新中。
  现在统一收口：失败/同步抛错都必定释放 key，并发调用共享同一份结果。
- 新增 6 组「真实行为」回归：
  - 诊断落盘写入 canary 正文后断言文件里**不含**任何正文/提示词，且 `head` 截断字段已移除；
  - 管理密钥：写入后 `settings.json` 不含密钥、`secrets.json` 含密钥且 POSIX 下 0600、
    GET 不回显、错误/短前缀密钥一律 401、正确密钥放行、清空后整键删除、旧键自动迁移；
  - 日志：`push` 后文件不存在（证明未同步写盘）、0ms 定时器先于 flush 执行（证明未阻塞）、
    轮换前后行数守恒、队列上限生效且保留最新行、`close` 写出残留；
  - SSE：默认上限 64MB、幂等 end、超限拒绝写入、断开后静默、正常收尾后的 close 不算断开、
    背压可观测、三种帧格式正确；
  - 运行时状态：清单字段完整性、关键状态必须登记、管理密钥必须登记为独立文件、
    进程锁的首实例获取/第二实例拒绝/死进程接管/心跳过期接管/不误删他人锁；
  - **SSE 超限跨协议**：小额度（4KB）注入，三条线都必须截断、都必须 abort 上游
    （不只是停止读取）、都必须发协议内错误帧且**不得伪装正常收尾**
    （Anthropic 不得发 `message_stop`，Responses 不得发 `response.completed`）；
  - **单飞**：并发 5 路只执行一次且拿到同一结果、失败/同步抛错都释放 key、
    不同 key 不互相阻塞；
  - **并发 refresh**：`tick()` 三路并发不抛、失败不丢账号；
  - **POSIX 权限**：真实写入后 `accounts.json` / `secrets.json` 0600、
    `settings.json` 0644、数据目录不得组/其他可写、`gateway/api-key` 0600 且目录 0700
    （Windows 跳过并说明原因——隔离由 icacls ACL 保证）；
  - **非官方上游契约**：WorkBuddy `{code,msg,data}` 信封的 26 个已知码逐条钉住判定
    （`classifyUpstream` 已导出）、判定优先级（402 > 429 > 其它）、畸形输入不抛且落在合同内。

---

## [0.4.12] — 2026-11-28

### 修复
- 🔴 **「WorkBuddy 加载失败 + 没有模型列表」真正根因**：宿主 `dsh-llm` 的
  `llm.listModels()` 会校验每个模型的 id 唯一性，**一旦发现重复就抛
  `LlmError('INVALID_CATALOG')`**（`dsh-llm/src/index.ts:746`）。而 WorkBuddy 国内版与
  国际版存在同名模型（`wb-lite` / `deepseek-v4.1-flash` / `glm-5.3`），适配器用裸
  `modelId` 作 id 必然撞车 → 宿主把整个 `workbuddy` provider 记为 failure，并被
  `buildModelCatalog` 的 `.filter(group => group.models.length > 0)` 丢弃 → 界面上
  既是「加载失败」又完全没有模型列表。
  - 修法：适配器按「国内优先」去重（两区同名保留首个，国际版独有模型照常保留）。
  - 同时兜住 `name` 为空的情况（宿主同样校验 `name.length > 0`，空名用 id 兜底）；
    `description` 为空串也不再下发。
  - `credit-hub` 聚合适配器同步加上 `name` 兜底（其 id 为完整目录 id，天然唯一）。

### 排查记录（供后来者）
- 宿主机制：`buildModelCatalog()` 逐 provider 调 `llm.listModels()` **再对每个模型**
  调 `resolveModelInfo()`；任一抛错即整组变 failure。
- 此前的 0.4.10 / 0.4.11（事件广播 + adapter 永不抛错）是必要的防御，但**不是**这个
  症状的根因——真正的拦路虎是 id 重复。三者现在并存，任一层都能拦住同类问题。

---

## [0.4.11] — 2026-11-28

### 修复
- 🔴 **「WorkBuddy 一直显示加载失败」根治**：宿主（聊天模型选择器）对抛错的 provider
  显示「{name} 加载失败：{message}」并**缓存该失败**，只在 `llm/adapters-updated` /
  `llm/models-updated` 事件或手动「重试」时重拉。插件侧三处加固，让宿主**永远不可能**
  为 WorkBuddy 记失败：
  - `workbuddy` 适配器 `listModels()` 加 try/catch + 12s 超时竞速——出错返回空清单
    （宿主显示空分组，事件触发后自动恢复），不向宿主抛错；
  - `credit-hub` 聚合适配器 `listModels()` 同样兜底（catalog 内部已按来源降级，
    外层再兜 combos/settings 意外异常）；
  - WorkBuddy `v3/config` 目录拉取超时 30s → **8s 快速失败**回退静态清单——此前
    网络抖动时两个 realm 串行 30s×2 会把宿主目录 RPC 拖到 60s 触发超时失败。

### 排查结论（供后来者）
- 宿主文案定位：`dsh-client-ui-model-selection/src/client/locales.ts` 的
  `'warning.groupLoad': '{name} 加载失败：{message}'`；客户端在
  `service.ts` 监听 `llm/adapters-updated` + `llm/models-updated` 触发
  `catalog.refresh()`。
- 网关直调 `wb/cn/auto` 与 `workbuddy.listModels()` 实测均正常（27 模型 / 359ms），
  失败是**宿主早前的缓存**——所以除事件广播外，更要让 adapter 永不抛错。

---

## [0.4.10] — 2026-11-27

### 修复
- 🔴 **「WorkBuddy 一直显示加载失败」**：宿主把各 provider 的模型目录缓存在本地，
  并**明确监听 `llm/models-updated(provider)` 来重载 `listModels()`**（见宿主 Event 契约）。
  本插件此前只发 `llm/adapters-updated`（拓扑变化），且 `ctx.llm?.emitAdaptersUpdated?.()`
  未用 `ctx.root` 回退查找、在子 ctx 上是 no-op。结果：宿主若在插件启动早期（账号未就绪 /
  网络抖动）拉过一次失败清单，就把失败状态永久缓存、之后永不重试。
- 修法：`broadcastCatalogChanged()` 补齐两级事件（`adapters-updated` +
  `models-updated('workbuddy'/'credit-hub')`）、llm 服务用 `ctx.root` 回退；两条车道注册完
  **立即同步广播**，并在启动后 3s / 15s 两次兜底；周期任务与 `/refresh-models` 统一走它。
- 🔴 **CI 概率性失败（Node 22 windows 反复出现）**：各 e2e 用 `X + Math.random()*Y`
  分配端口，区间大量重叠，两个测试撞同一端口且前一个 server 尚在 TIME_WAIT 时即
  `EADDRINUSE`。改为进程内单调递增分配器 `nextTestPort()`，端口绝不重复。

---

## [0.4.9] — 2026-11-27

### 新增
- **`POST /api/credit-hub/refresh-models` 强制刷新模型清单**：旧版「刷新」按钮只重读 45s 缓存，
  上游新上架的模型永远看不到。新端点做三件事——清 WorkBuddy 模型缓存（含 11102 负缓存）、
  对**所有启用且有 Key 的上游**重新 `discover`、强制重算目录（跳过 TTL）。返回
  `{ before, after, added, details }`，单条上游失败不中断，逐条汇报。
- 总览页**「刷新」按钮改为直接执行完整刷新**（不再是只重读状态），完成后 toast 报
  「模型清单已更新：133 → 146（新增 13）」并按上游列出 `+N`。单按钮零学习成本，
  刷新期间显示「更新中…」并禁用防连点。

### 修复
- WorkBuddy 模型清单缓存（10 分钟）此前无法手动清除，新模型上架后要等自然过期或重挂插件。

---

## [0.4.8] — 2026-11-22

### 修复
- **`/summary` 版本号每次加载从磁盘重读**（绕过 CJS 模块缓存）。此前 `set_bundle` 开关重挂
  只重配 Loader entry、不清 `require.cache`，版本串会永久停在首次加载时的值，用户会误以为
  升级没生效（实际功能代码已是最新）。
- 🔴 诊断快照测试硬编码版本号 `'0.4.1'`，**每次发版必红一次**（本地因模块缓存未暴露，
  CI 全新安装会失败）。改为 mock 注入 `'test-version'`，测试不再依赖真实 package.json。

---

## [0.4.7] — 2026-11-22

### 文档
- 新增 `CHANGELOG.md`：0.4.0~0.4.6 逐版本变更（含 4 个已修关键 bug 的根因）、升级注意事项、
  回退版本对照表。加进 `package.json` 的 `files` 与 `release-check.mjs` 必需文件清单。

---

## [0.4.6] — 2026-11-22

### 重构
- **网关路由抽成声明式表**（`src/routes.js`）：三条 wire 线原本各写一遍「解析体 → 建
  AbortController → stream/complete → 日志 → 统计」，约 90 行重复代码；现在共用一套流程 +
  处理器注册表。**新增协议线只需 `routes.js` 加一行 + 注册三个处理器**，分发逻辑零改动。
- 顺带修复 `responses` 线**漏记结果日志**（openai/claude 都有，此前 responses 没有）。

### 测试
- 路由表结构自洽（8 组路径、方法敏感、无前缀/后缀泄漏、id 唯一）。
- 表驱动真实分发：6 个别名 + `healthz` 全 200，未知路径 404。

---

## [0.4.5] — 2026-11-22

### 安全
- **令牌桶限流**（`src/rate-limit.js`）：默认 120 突发容量、每 500ms 回填 1 个（≈2 req/s 持续）。
  按客户端 IP 计数，超限返回 `429 rate_limit_error` 并给出恢复时间。挂在鉴权**之前**，
  同时防 Key 暴力枚举。
- **鉴权失败告警**：连续失败第 10 / 50 次写警告日志，成功后清零。防"某个 agent 用错 Key
  无限重试"这类静默故障。
- **SSE 响应增长上限**：单请求累计 64MB 即截断，以 error 帧收尾。防失控上游吃光内存与带宽。
- `stats.rateLimited` 计数进网关统计视图。

### 修复
- 🔴 **令牌桶回填速率 bug**：参数 `refillPerMs` 命名是「每毫秒 token 数」，实现却当
  「每 token 毫秒数」用，导致回填放大 50 万倍、**限流完全失效**。已统一为 `msPerToken`
  （回填 1 个令牌所需毫秒数）。*这个 bug 是写测试时才暴露的——若无测试，功能会被认为
  「已实现」但实际不生效。*

### 测试
- 令牌桶：容量、回填、`retryAfter`、per-key 隔离（可注入时钟，零真实等待）。
- 失败计数器：累积、成功清零、超 256 key 逐出最旧。
- 网关级实测：连打 130 次 → 121 次 200（120 容量 + 1 回填）+ 9 次 429。

---

## [0.4.4] — 2026-11-22

### 测试
- **升级数据保留 e2e**：手工构造 0.2.x 时代的旧数据目录，验证新版本接管后每一样用户数据
  都不丢 —— `gatewayPort` / `thinkingOffByDefault` / `modelDisabled` / 旧 `checkinMarks`
  （旧键清理、新格式保留）/ WorkBuddy token / 上游 apiKey+baseURL / 降级链定义 / `usage.json`
  / **`gateway/api-key`（返回同一个 Key，已填进十几个 agent 的配置不会失效）**。
- `migrate()` 幂等：已是当前 schema 时零改动，连跑两次凭据与设置纹丝不动。
- `accounts.json` 在 POSIX 上是 `0600`。

### 修复
- 0600 断言原本在 fixture（`writeFileSync` 产物，0644）上执行，**验证的是测试自己而不是
  store**；改为断言前先触发一次真实 `stores.accounts.update()`（走 secret store 的
  `chmodSync`）。*这个问题只在 ubuntu 上暴露——Windows 走 else 分支，说明四平台 CI 矩阵
  不是冗余。*

---

## [0.4.3] — 2026-11-22

### 安全
- **非法 JSON 请求体回 `400 invalid_request_error`**（此前落进通用 catch 变 `500`）。
- **错误响应体不再回传内部堆栈**：堆栈只进日志（定位现场），响应只给消息。此前
  `error.stack` 数组会随 500 一起下发，暴露内部路径与代码结构。

### 可观测性
- `turn` 日志行补齐结构化字段：`traceId` / `ttfb` / `fallback`（候选切换数）/
  `breaker`（当时熔断态）/ `category`（统一错误分类）。

### 测试
- 网关 e2e：非法 JSON 400 无堆栈、空数组体不炸 500。
- **客户端断开 → 上游 abort 传播**：断开后 `streamTurn` 确实收到 abort signal。
- **IPv4 + IPv6 双栈**：`127.0.0.1` 与 `[::1]` 同端口都可达。
- **finish 三态跨线统一**：`stop`→`stop`/`end_turn`；`max_tokens`→`length`/`max_tokens`；
  错误→`error` 帧 + 已交付内容保留 + `[DONE]`。

### 修复
- 熔断冷却断言放宽至 `>=25s`：`cooldownRemainingMs` 从触发瞬间起算，断言执行时已流逝数 ms，
  严格 `>=30000` 会偶发失败（真实时钟竞态，不是划水）。

---

## [0.4.2] — 2026-11-22

### 新增
- **统一诊断快照 `GET /api/credit-hub/diagnostics`**：一次请求聚合
  `catalog`（含 `cacheAgeMs`/`stale`/`inflight`/三来源健康）/ `breakers`（汇总 + 明细）/
  `gateway` / `channels` / `recentFailures`。前端不再需要拼多个接口，降低轮询状态漂移。

### 修复
- 🔴 **测试框架静默通过缺陷**：`test()` 不 `await` 返回值，用
  `test('x', () => (async () => {...})())` 写的异步断言会在 `ok` 打印**之后**才执行，
  失败变成 unhandledRejection 而不计入 failures。已加防呆守卫（检测 thenable 直接报
  "必须用 testAsync"）+ 转换 8 处违规。*这个缺陷一度让转换器契约测试看起来是绿的。*

### 测试
- 熔断器集成：跨链共享同一成员状态、错误分类（TIMEOUT/TRANSPORT 熔断、
  REGION/AUTH 永不熔断）、并发半开只放行 1 个探测。

---

## [0.4.1] — 2026-11-22

### 测试
- **转换器契约测试 5 组**：OpenAI 全角色入站映射 + usage 线上字段 + finish 映射；
  OpenAI chunk 映射（工具参数跨 chunk 累积、未知 chunk 安全跳过）；Claude 混合内容
  拆两条（文本 + tool_result 不丢）；Responses 全 item 形态 + tools 过滤补 schema；
  **交叉协议一致性**（同一轮对话经三条线入站后 harness 侧等价）。
- **客户端注册契约测试**（`test/client-apply.mjs`）：验证 `apply()` 确实注册了
  `settings.section` 且无槽位挂载警告。补上了「设置里找不到积分汇通」这个长期盲区
  ——此前 `mount()` 的 try/catch 会静默吞掉注册失败。

### 文档与 CI
- `docs/PROTOCOL-MATRIX.md` 协议兼容矩阵（**以测试为准，非代码推断**，诚实标注 3 处差异）。
- 发布产物校验脚本 `test/release-check.mjs`：files 覆盖、transforms 打包、版本与索引同步、
  密钥泄露扫描、依赖声明一致性、`install.ps1` 备份 + DryRun、根目录无运行时数据。

---

## [0.4.0] — 2026-11-22

### 新增
- **成员熔断器**（`src/breaker.js`）：连续 N 次失败 → 熔断，冷却 30s 起指数退避封顶 10min，
  半开放行一次探测，成功即复位。降级链遍历时**直接跳过冷却成员**，不再白等它超时。
  - 阈值与冷却可通过 `settings.breaker.*` 配置（非法值自动回退默认）。
  - 熔断键用 `upstreamId ?? id`（同上游的多模型共享健康度，防状态分裂）。
  - 取消/外部 abort 不计失败；auth/配置错不熔断（换跳也救不了凭据问题）。
  - 429 的 `Retry-After` 覆盖冷却时长（只延长不缩短）。
- **可观测性**：每请求 `x-credit-hub-trace` 响应头（客户端 `x-request-id` 优先复用）；
  逐成员 TTFB + 总耗时采样，`usage` 视图给出 P50/P95 分位。
- `GET /breaker` 状态视图 + `POST /breaker/reset` 手动恢复（前端二次确认）。
- `/summary` 新增 `sources` 字段：按来源（workbuddy/upstreams/pack）报告健康与错误，
  不再笼统显示零模型。

### 重构
- **三协议转换器拆到 `src/transforms/{openai,claude,responses}.js`**（纯函数搬移）。
  `forward.js` 从 886 行降到 740 行，只剩生命周期/鉴权/分发/流控状态机。

### 修复
- 🔴 **熔断器半开语义写反**：旧实现「冷却期内第一次调用就放行」，等于熔断不挡人。
  正确语义：冷却期一律拒绝，期满才放行一个探测并立即加锁（并发安全）。
- 半开探测失败时档位未升级（`openUntil` 已过期被误判为"全新一轮"），冷却未翻倍。

---

## 0.3.0 及更早

| 版本 | 要点 |
|---|---|
| **0.3.0** | 新增火山方舟 / 百度千帆 / 魔搭 API-Inference 三个内置预设；千帆支持 `AK:SK` 自动换 IAM token 并续期；预设卡增加「获取 Key」直达官方页、保存后自动发现模型；一键签到（渠道包全部在用渠道 + WorkBuddy 国内账号）；撤销渠道卡与账号行的重复签到按钮 |
| **0.2.1** | channel-pack 读写兼容两层路径，既有账号/积分数据无需迁移 |
| **0.2.0** | 积分汇通车道注册、降级链（fallback / round-robin）、8330 网关三线兼容、账号池与积分查询 |
| **0.1.x** | 初版：WorkBuddy 渠道 + 自填上游 + 本地网关 |

---

## 升级注意

- **数据完全向前兼容**：`settings.json` / `accounts.json` / `routes.json` / `usage.json` /
  `gateway/api-key` 全部保留（有 e2e 测试保证，见 0.4.4）。
- **网关 Key 不变**：升级后已填进各 agent 的旧 Key 继续有效。
- **升级后建议刷新页面**（F5）：浏览器半身（`client.js`）按文件 mtime/size 重算 revision，
  刷新即可加载新 UI。
- **版本号显示可能滞后**：`/summary` 的 `version` 来自插件模块首次加载时缓存的
  `package.json`，用插件开关重挂不会清除 Node 的 CJS 模块缓存。完全重启 DSH 后更新。
  这只影响显示，功能代码始终是最新的。

## 如何验证

```bash
npm test          # host 测试 + 客户端注册契约 + UI 冒烟 + 发布产物校验，共 84 个用例
```

CI：GitHub Actions，Node 22/24 × Ubuntu/Windows 四矩阵，含语法检查、打包形状、
市场索引格式、文档链接、密钥泄露扫描。

## 如何回退

插件市场索引保留了全部历史版本，钉在各自的 commit 上：

```
0.4.6 → f07dbec    0.4.3 → 0277f3b    0.4.0 → 47dc6c9
0.4.5 → 1ee8bb1    0.4.2 → f91a7d3    0.3.0 → 6fd8a27
0.4.4 → afb6188    0.4.1 → 0a7b3b3
```