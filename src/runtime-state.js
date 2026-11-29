/**
 * 运行时状态 vs 持久化状态的边界。
 *
 * 本插件有大量**进程内**状态：熔断器、令牌桶、鉴权失败计数、模型目录缓存、
 * 11128 负缓存、用量聚合、渠道包挂载标记……它们的生命周期是「一个进程」，
 * 重启即复位。这是刻意的设计（不该把一次抖动永久写进配置），但必须**显式
 * 记录**，否则：
 *  - 运维会以为熔断/限流跨进程共享，排查方向跑偏；
 *  - 同一 `{DSH_HOME}` 起第二个 DSH 实例时，两份进程内状态各算各的，
 *    网关端口与渠道包 8326 会直接打架，而用户看到的是「随机报错」。
 *
 * 本模块做两件事：
 *  1. `RUNTIME_STATE`：进程内状态清单（名称 / 所在模块 / 复位语义 / 影响面），
 *     由 `/diagnostics` 原样暴露，让「哪些数字重启就没了」一眼可查。
 *  2. `createProcessLock()`：数据目录级**建议性**进程锁。同一目录被第二个进程
 *     打开时能检测出来并告警，而不是让两边静默互相覆盖 settings / logs。
 *
 * 锁是**建议性**的（best-effort），不阻断启动——误判（残留 pid、容器重建、
 * 只读挂载）时宁可双开也不要让插件起不来。真正的端口冲突由 listen 的
 * EADDRINUSE 兜住。
 *
 * @module src/runtime-state.js
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** 默认锁有效期：超过这个时间未心跳，视为上一个进程已死。 */
const DEFAULT_LOCK_TTL_MS = 90_000

/**
 * 进程内状态清单。`scope: 'process'` 表示「重启即复位、不跨实例共享」。
 * 新增进程内 Map/Set 时请在此登记，`/diagnostics.runtimeState` 会自动带出。
 */
export const RUNTIME_STATE = [
  {
    key: 'breaker',
    module: 'src/breaker.js',
    scope: 'process',
    what: '熔断器状态（closed/open/half-open、连续失败数、冷却截止）',
    resetsOn: 'process-restart',
    impact: '重启后全部闭合；多实例各算各的',
  },
  {
    key: 'rateLimit',
    module: 'src/rate-limit.js',
    scope: 'process',
    what: '网关令牌桶（120 突发 / 每 500ms 回填 1）',
    resetsOn: 'process-restart',
    impact: '重启后桶满；多实例各自独立限流（总速率 = 实例数 × 单实例速率）',
  },
  {
    key: 'authFailures',
    module: 'src/rate-limit.js',
    scope: 'process',
    what: '鉴权失败计数（10/50 次告警用）',
    resetsOn: 'process-restart',
    impact: '重启后清零',
  },
  {
    key: 'catalogCache',
    module: 'src/hub.js',
    scope: 'process',
    what: '模型目录缓存（默认 45s TTL）+ 来源降级标记',
    resetsOn: 'restart-or-invalidate',
    impact: '宿主看到的模型列表可能短暂滞后；多实例各自缓存',
  },
  {
    key: 'workbuddyModelCache',
    module: 'src/workbuddy.js',
    scope: 'process',
    what: 'WorkBuddy 模型清单缓存 + 11102 模型封禁（30min 负缓存）',
    resetsOn: 'restart-or-clearModelCache',
    impact: '被上游拒绝的模型在 30min 内不会重新出现在目录里',
  },
  {
    key: 'workbuddyLogin',
    module: 'src/workbuddy.js',
    scope: 'process',
    what: '设备授权登录会话 + refreshToken 单飞队列',
    resetsOn: 'process-restart',
    impact: '**单飞必须同进程**：多实例并发 refresh 会触发上游反重放（12153）整链作废',
  },
  {
    key: 'usageAggregate',
    module: 'index.js',
    scope: 'process+persisted',
    what: '逐模型用量聚合（内存累积，5s 节流落 usage.json）',
    resetsOn: 'restart-reloads-from-disk',
    impact: '多实例分片写（usage.satellite-<pid>.json），读时合并：计数相加、lastAt 取 max、样本只取主实例',
  },
  {
    key: 'refreshCrossProcess',
    module: 'src/cross-process-lock.js',
    scope: 'filesystem',
    what: '跨进程 refresh 互斥（文件锁 + owner token + 心跳）',
    resetsOn: 'lockfile-stale-after-ttl',
    impact: '同一账号的 refresh 在进程间串行；拿不到锁的实例跳过该轮（token 尚有 10min 余量）',
  },
  {
    key: 'packMountFlag',
    module: 'src/pack-mount.js',
    scope: 'process',
    what: '渠道包挂载标记（globalThis，防同进程重复挂载）',
    resetsOn: 'process-restart',
    impact: '**只防同进程双挂载**；两个进程各挂一份会抢 8326 端口',
  },
  {
    key: 'logQueue',
    module: 'src/log-file.js',
    scope: 'process',
    what: '待落盘日志队列（上限 2000 条）',
    resetsOn: 'process-exit',
    impact: '进程被强杀时最多丢队列里的这批行（正常卸载会 flush）',
  },
  {
    key: 'qianfanToken',
    module: 'src/aggregate.js',
    scope: 'process',
    what: '千帆 access token 缓存（到期前复用）',
    resetsOn: 'process-restart',
    impact: '重启后会多打一次 token 续期接口',
  },
]

/** 持久化状态清单（对照用）：重启不丢，多实例共享同一份文件。 */
export const PERSISTED_STATE = [
  { key: 'settings', file: 'settings.json', what: '设置（稀疏覆盖层）' },
  { key: 'secrets', file: 'secrets.json', what: '管理密钥（0600，永不回显）' },
  { key: 'accounts', file: 'accounts.json', what: 'WorkBuddy token / 上游 API Key（0600）' },
  { key: 'routes', file: 'routes.json', what: '降级链与路由' },
  { key: 'usage', file: 'usage.json', what: '逐模型用量聚合' },
  { key: 'gatewayKey', file: 'gateway/api-key', what: '网关 Key（0600）' },
  { key: 'logs', file: 'logs.jsonl', what: '运行日志（1MB 轮换成 .old）' },
  { key: 'packState', file: 'channel-pack/state.json', what: '渠道包账号/积分（兼容双层旧路径）' },
]

/** 供 `/diagnostics` 使用的静态描述（不含运行时值）。 */
export function runtimeStateReport() {
  return {
    process: RUNTIME_STATE.map(row => ({ ...row })),
    persisted: PERSISTED_STATE.map(row => ({ ...row })),
    singleProcessAssumed: true,
    note: 'process 作用域状态重启即复位、不跨实例共享；持久化文件被多实例共享时会互相覆盖。',
  }
}

/**
 * 数据目录级建议性进程锁。
 *
 * 锁文件内容：`{pid, host, startedAt, heartbeatAt}`。
 * 判定「被别人占用」的条件：文件存在、pid 存活、且 heartbeatAt 在 ttl 内。
 * 由于 Windows 上 `process.kill(pid, 0)` 行为与 POSIX 不同，这里只用它做
 * **加分判断**，不作为唯一依据——过期即视为可抢占。
 *
 * @param {object} options
 * @param {string} options.file      锁文件路径
 * @param {number} [options.ttlMs]   心跳有效期
 * @param {() => number} [options.clock]
 */
export function createProcessLock({ file, ttlMs = DEFAULT_LOCK_TTL_MS, clock = () => Date.now() } = {}) {
  if (typeof file !== 'string' || file === '') throw new Error('createProcessLock: file required')
  const readLock = () => {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (parsed && typeof parsed === 'object') return parsed
    } catch {}
    return null
  }
  const pidAlive = pid => {
    if (!Number.isInteger(pid) || pid <= 0) return false
    if (pid === process.pid) return true
    try {
      process.kill(pid, 0)
      return true
    } catch (error) {
      // EPERM = 进程存在但无权限发信号 → 视为存活
      return error?.code === 'EPERM'
    }
  }
  let heartbeat = null
  let held = false
  let ownerInfo = null

  const write = () => {
    const payload = {
      pid: process.pid,
      host: os.hostname(),
      startedAt: ownerInfo?.startedAt ?? clock(),
      heartbeatAt: clock(),
    }
    ownerInfo = payload
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const temp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(temp, JSON.stringify(payload, null, 2))
    fs.renameSync(temp, file)
  }

  return {
    get file() { return file },
    get held() { return held },
    /** 当前占用者（`null` 表示无锁或已被接管）。 */
    owner: () => ownerInfo,
    /** 别人持有的锁信息（`null` 表示没人在用）。 */
    occupant() {
      const lock = readLock()
      if (lock === null) return null
      if (lock.pid === process.pid) return null
      const age = clock() - Number(lock.heartbeatAt ?? 0)
      if (Number.isFinite(age) && age > ttlMs) return null // 过期：视为已死
      if (!pidAlive(Number(lock.pid))) return null // pid 不存在：视为已死
      return lock
    },
    /**
     * 尝试获取。返回 `{acquired, occupant}`。
     * 拿不到时不抛异常——调用方只需告警并继续（双开比起不来好）。
     */
    acquire() {
      const occupant = this.occupant()
      if (occupant !== null) return { acquired: false, occupant }
      try {
        write()
        held = true
        heartbeat = setInterval(() => {
          try { write() } catch {}
        }, Math.max(5000, Math.floor(ttlMs / 3)))
        heartbeat.unref?.()
        return { acquired: true, occupant: null }
      } catch (error) {
        return { acquired: false, occupant: null, error }
      }
    },
    /** 刷新心跳（长任务前可选调用）。 */
    touch() {
      if (!held) return false
      try { write(); return true } catch { return false }
    },
    /** 释放：只删自己的锁，避免误删新占用者的锁。 */
    release() {
      if (heartbeat) { clearInterval(heartbeat); heartbeat = null }
      const wasHeld = held
      held = false
      if (!wasHeld) return false
      try {
        const lock = readLock()
        if (lock === null || lock.pid === process.pid) fs.rmSync(file, { force: true })
      } catch {}
      ownerInfo = null
      return true
    },
  }
}
