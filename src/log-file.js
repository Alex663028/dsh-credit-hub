/**
 * 异步 JSONL 落盘日志。
 *
 * 旧实现用 `fs.appendFileSync` + `statSync` + `renameSync` 在**事件循环上**做
 * 磁盘 IO：每次日志都阻塞一次（网关热路径每请求数条），大文件 stat 与轮换
 * rename 更贵；流式 SSE 期间被日志拖住会表现为 TTFB 抖动。
 *
 * 这里改成：内存缓冲 + 异步批量 flush。
 *  - `push()` 只入队，绝不碰磁盘；队列超上限时丢弃**最旧**的行并只告警一次
 *    （宁可丢日志也不让 OOM / 拖慢请求）。
 *  - flush 用 `fs.promises.appendFile`，串行化（`writing` 锁）避免交错写。
 *  - 轮换在 flush 发生时按「已写字节数」判断，rename 由异步 API 完成；
 *    轮换期间的待写行不会丢（同一次 flush 内先 rename 再 append）。
 *  - 写失败只告警一次，并保留队列让下次重试（不超过上限）。
 *
 * @module src/log-file.js
 */

import fs from 'node:fs'
import path from 'node:path'

const DEFAULT_MAX_BYTES = 1024 * 1024
const DEFAULT_MAX_QUEUE = 2000

/**
 * @param {object} options
 * @param {string} options.file      目标 JSONL 路径
 * @param {number} [options.maxBytes] 单个文件上限，超过即轮换成 `.old`
 * @param {number} [options.maxQueue] 内存队列上限（条）
 * @param {(error: unknown) => void} [options.onError] 写失败回调（只会被调一次）
 * @param {(dropped: number) => void} [options.onDrop] 队列溢出回调（只会被调一次）
 */
export function createLogFile({ file, maxBytes = DEFAULT_MAX_BYTES, maxQueue = DEFAULT_MAX_QUEUE, onError, onDrop } = {}) {
  if (typeof file !== 'string' || file === '') throw new Error('createLogFile: file required')
  const oldFile = `${file}.old`
  /** 待写行（已序列化，带换行） */
  let queue = []
  /** 单次 flush 正在写的 promise（串行化） */
  let writing = null
  /** 是否已计划下一轮 flush */
  let scheduled = false
  /** 当前文件已知字节数（首次 flush 时 stat 一次） */
  let bytes = null
  let errorWarned = false
  let dropWarned = false
  let droppedTotal = 0
  let disposed = false
  let flushCount = 0
  let writtenTotal = 0
  let rotateCount = 0

  const report = error => {
    if (errorWarned) return
    errorWarned = true
    try { onError?.(error) } catch {}
  }

  async function currentSize() {
    if (bytes !== null) return bytes
    try {
      const stat = await fs.promises.stat(file)
      bytes = stat.size
    } catch { bytes = 0 }
    return bytes
  }

  async function rotateIfNeeded(incoming) {
    const size = await currentSize()
    if (size + incoming <= maxBytes) return false
    // 轮换前清掉上一份 .old，避免无限堆积
    try { await fs.promises.rm(oldFile, { force: true }) } catch {}
    try {
      await fs.promises.rename(file, oldFile)
      rotateCount += 1
      bytes = 0
      return true
    } catch {
      // rename 失败（文件不存在等）：直接重置计数继续写
      bytes = 0
      return false
    }
  }

  async function writeBatch(batch) {
    if (batch.length === 0) return
    const payload = batch.join('')
    const size = Buffer.byteLength(payload)
    await rotateIfNeeded(size)
    await fs.promises.appendFile(file, payload, { mode: 0o644 })
    // 轮换后 bytes 可能已被重置；这里基于实际写入增量更新
    bytes = (bytes === null ? 0 : bytes) + size
    writtenTotal += batch.length
    errorWarned = false
  }

  function schedule() {
    if (scheduled || disposed) return
    scheduled = true
    // setImmediate：让出当前 tick，聚合同一请求内的多条日志成一批
    const handle = typeof setImmediate === 'function' ? setImmediate : fn => setTimeout(fn, 0)
    handle(() => { scheduled = false; void flush() })
    handle.unref?.()
  }

  /** 把队列里的行一次性写出；并发调用会复用同一个 promise。 */
  function flush() {
    if (writing) return writing
    // 注意：disposed 只阻止「继续调度」，不阻止排空——close() 依赖 flush 写完残留
    if (queue.length === 0) return Promise.resolve(0)
    const batch = queue
    queue = []
    writing = writeBatch(batch)
      .catch(error => {
        // 写失败：把行放回队首（不超过上限），下次重试
        const room = Math.max(0, maxQueue - queue.length)
        queue = batch.slice(Math.max(0, batch.length - room)).concat(queue)
        report(error)
      })
      .then(() => { writing = null; flushCount += 1; if (queue.length > 0 && !disposed) schedule(); return batch.length })
    return writing
  }

  return {
    get path() { return file },
    get pending() { return queue.length },
    get droppedTotal() { return droppedTotal },
    get rotateCount() { return rotateCount },
    get writtenTotal() { return writtenTotal },
    get flushCount() { return flushCount },
    /** 入队一条日志（对象会被 JSON 序列化）。永不抛异常、永不阻塞事件循环。 */
    push(row) {
      if (disposed) return false
      let line
      try { line = `${JSON.stringify(row)}\n` } catch { return false }
      if (queue.length >= maxQueue) {
        // 丢最旧：保留最近的现场，避免队列无限增长
        const overflow = queue.length - maxQueue + 1
        queue.splice(0, overflow)
        droppedTotal += overflow
        if (!dropWarned) {
          dropWarned = true
          try { onDrop?.(droppedTotal) } catch {}
        }
      }
      queue.push(line)
      schedule()
      return true
    },
    /** 强制把当前队列写完（进程退出 / 测试用）。 */
    flush,
    /** 关闭：末尾 flush 一次并停止调度。 */
    async close() {
      disposed = true
      await flush().catch(() => {})
    },  }
}
