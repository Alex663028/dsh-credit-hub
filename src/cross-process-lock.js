/**
 * 跨进程互斥（文件锁 + owner token）。
 *
 * 进程内单飞（src/single-flight.js）只覆盖**同一进程**；同一 `{DSH_HOME}` 起第二个
 * 实例时，WorkBuddy 的 refresh 反重放（12153）依然会跨进程触发——两个进程同时
 * refresh 同一账号，上游把整条链作废，用户表现为「突然要重新登录」。
 *
 * 本模块提供一把**文件锁**：
 *  - 锁文件内容 `{token, pid, host, acquiredAt, heartbeatAt}`；
 *  - 判定占用：文件存在 + token 有效 + 心跳未过期 + pid 存活；
 *  - 过期 / 死进程的锁可被接管（不会因为崩溃残留而永久卡死）；
 *  - `withLock(key, fn)`：拿不到时**有界等待**（默认 5s），仍拿不到则调用方决定
 *    跳过（refresh 的语义是「拿不到就跳过这一轮，token 还有 10min 余量」）。
 *
 * 与 `src/runtime-state.js` 的 `instance.lock`（数据目录级一把大锁）不同：
 * 那是「我是不是唯一实例」的检测，这是「同一资源要不要串行」的互斥，粒度不同。
 *
 * @module src/cross-process-lock.js
 */

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'

const DEFAULT_TTL_MS = 30_000
const DEFAULT_WAIT_MS = 5_000
const HEARTBEAT_MS = 5_000

const token = () => crypto.randomBytes(8).toString('hex')

const readLock = file => {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (parsed && typeof parsed === 'object' && typeof parsed.token === 'string') return parsed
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
    return error?.code === 'EPERM' // 存在但无权限发信号
  }
}

/**
 * @param {object} options
 * @param {string} options.dir     锁文件所在目录（通常是数据目录）
 * @param {string} [options.prefix] 锁文件名前缀
 * @param {number} [options.ttlMs]     锁有效期（心跳过期即可接管）
 * @param {() => number} [options.clock]
 */
export function createCrossProcessLock({ dir, prefix = 'xproc-', ttlMs = DEFAULT_TTL_MS, clock = () => Date.now() } = {}) {
  if (typeof dir !== 'string' || dir === '') throw new Error('createCrossProcessLock: dir required')
  const fileFor = key => path.join(dir, `${prefix}${String(key).replace(/[^\w.-]+/g, '_')}.lock`)

  const write = (file, owner) => {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const temp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(temp, JSON.stringify(owner, null, 2))
    fs.renameSync(temp, file)
  }

  /** 当前占用者；无有效锁返回 null。 */
  const holder = file => {
    const lock = readLock(file)
    if (lock === null) return null
    if (lock.token === myToken) return lock
    const age = clock() - Number(lock.heartbeatAt ?? 0)
    if (age > ttlMs) return null
    if (!pidAlive(Number(lock.pid))) return null
    return lock
  }

  let myToken = null
  // 心跳定时器按 key 记录，release 时必须清掉（否则定时器泄漏）
  const ticks = new Map()
  const acquire = (key, { waitMs = DEFAULT_WAIT_MS } = {}) => new Promise(resolve => {
    const file = fileFor(key)
    // **先探测再写**：直接写文件等于无条件抢锁 contention 永远检测不到。
    // 只有「无人持有 / 自己已持有」时才写入；他人持有则有界等待。
    const deadline = clock() + waitMs
    const probe = () => {
      const current = holder(file)
      if (current === null || current.token === myToken) {
        if (current === null) {
          myToken = myToken ?? token()
          let owner
          try {
            owner = { token: myToken, pid: process.pid, host: os.hostname(), acquiredAt: clock(), heartbeatAt: clock() }
            write(file, owner)
          } catch {
            resolve({ acquired: false, reason: 'write-failed', owner: null })
            return
          }
          const tick = setInterval(() => { try { write(file, owner) } catch {} },
            Math.min(HEARTBEAT_MS, Math.max(1000, Math.floor(ttlMs / 3))))
          tick.unref?.()
          ticks.set(key, tick)
          resolve({ acquired: true, owner, stolen: false })
          return
        }
        // 自己已持有：返回同一个 owner（不重复写）
        resolve({ acquired: true, owner: current, stolen: false })
        return
      }
      if (clock() >= deadline) {
        resolve({ acquired: false, reason: 'held-by-other', owner: current })
        return
      }
      setTimeout(probe, 250).unref?.()
    }
    probe()
  })

  const release = key => {
    const tick = ticks.get(key)
    if (tick) { clearInterval(tick); ticks.delete(key) }
    const file = fileFor(key)
    try {
      const lock = readLock(file)
      // 只删自己的：绝不误删新占用者的锁
      if (lock !== null && lock.token === myToken) fs.rmSync(file, { force: true })
    } catch {}
  }

  return {
    acquire,
    release,
    fileFor,
    /** 诊断用：某个 key 当前被谁占用。 */
    holder: key => holder(fileFor(key)),
  }
}

/**
 * 带锁执行。拿不到锁（超时）返回 `{ skipped: true, holder }` 而不是抛——
 * 调用方的语义决定跳过是否安全。
 *
 * @param {string} key        锁 key（如账号 id）
 * @param {() => Promise<T>} fn   要串行化的工作
 * @param {object} [options]  透传 acquire 的 waitMs 等
 */
export async function withLock(lock, key, fn, options = {}) {
  const result = await lock.acquire(key, options)
  if (!result.acquired) return { skipped: true, holder: result.owner, reason: result.reason }
  try {
    const value = await fn()
    return { skipped: false, value }
  } finally {
    lock.release(key)
  }
}
