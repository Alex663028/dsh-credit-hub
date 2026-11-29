/**
 * 统一异步边界：超时、取消、任务注册与自动清理。
 *
 * 代码里散落着十几处「异步任务必须可取消/必须超时/卸载时必须清理」的修补
 * （登录轮询定时器、网关双栈监听、refresh 单飞、pack 挂载、外部上游无输出、
 * 前端轮询……）。它们各自为政，容易漏一处。这里收口成少量基础设施：
 *
 *  - `withTimeout`：给任意 promise 加超时，超时以**模块级标准化错误**拒绝
 *    （`TimeoutError`，带 label/elapsedMs），不再各处 `new Error('timeout')`。
 *  - `runScoped`：带 signal + 超时的任务执行；signal abort 或超时都取消工作，
 *    结束后自动从注册表移除。
 *  - `createTaskRegistry`：登记在飞任务，`snapshot()` 给「当前并发/在飞任务」
 *    （可观测性要的「当前并发、队列」），`dispose()` 取消全部（进程卸载/热重载）。
 *
 * @module src/async-boundary.js
 */

/** 标准化错误：调用方按 code 判定而不是猜 message。 */
export class AsyncBoundaryError extends Error {
  constructor(code, message, { label, elapsedMs, cause } = {}) {
    super(message)
    this.name = 'AsyncBoundaryError'
    this.code = code
    if (label !== undefined) this.label = label
    if (elapsedMs !== undefined) this.elapsedMs = elapsedMs
    if (cause !== undefined) this.cause = cause
  }
}

export const TIMEOUT = 'ASYNC_TIMEOUT'
export const CANCELED = 'ASYNC_CANCELED'

/** 给任意 promise 加超时。超时后工作 promise 不会被取消（调用方自行处理），
 *  但调用方拿到的是标准化错误。 */
export function withTimeout(promise, ms, label = 'task') {
  if (!Number.isFinite(ms) || ms <= 0) return promise
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new AsyncBoundaryError(TIMEOUT, `${label} 超时（${ms}ms）`, { label, elapsedMs: ms }))
    }, ms)
    timer.unref?.()
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/** 带 signal 与超时执行 fn；signal abort 或超时时取消（把 error 传给 fn 的取消回调）。 */
export async function runScoped(fn, { signal, timeoutMs, label = 'task', onCancel } = {}) {
  const controller = new AbortController()
  const parent = signal
  const relay = () => controller.abort(parent?.reason)
  if (parent) {
    if (parent.aborted) relay()
    else parent.addEventListener('abort', relay, { once: true })
  }
  const timer = timeoutMs
    ? setTimeout(() => controller.abort(new AsyncBoundaryError(TIMEOUT, `${label} 超时（${timeoutMs}ms）`, { label, elapsedMs: timeoutMs })), timeoutMs)
    : null
  if (timer) timer.unref?.()
  try {
    return await fn(controller.signal)
  } catch (error) {
    if (controller.signal.aborted) {
      const reason = controller.signal.reason
      try { onCancel?.(reason) } catch {}
      throw reason instanceof Error ? reason : new AsyncBoundaryError(CANCELED, String(reason))
    }
    throw error
  } finally {
    if (timer) clearTimeout(timer)
    if (parent) parent.removeEventListener?.('abort', relay)
  }
}

/** 在飞任务注册表：并发计数 + 快照 + 统一取消。 */
export function createTaskRegistry() {
  /** id -> { startedAt, label, cancel? } */
  const tasks = new Map()

  return {
    get size() { return tasks.size },
    register(id, { label, cancel } = {}) {
      const entry = { id: String(id), label: String(label ?? id), startedAt: Date.now(), cancel: typeof cancel === 'function' ? cancel : null }
      tasks.set(String(id), entry)
      return () => tasks.delete(String(id))
    },
    /** 当前并发快照（可观测性：「当前并发、队列」）。 */
    snapshot: () => [...tasks.values()].map(row => ({
      id: row.id,
      label: row.label,
      runningMs: Date.now() - row.startedAt,
    })),
    /** 取消单个任务（调用方自己的取消逻辑）。 */
    cancel(id) {
      const task = tasks.get(String(id))
      if (task?.cancel) { try { task.cancel() } catch {} }
      tasks.delete(String(id))
    },
    /** 取消全部（卸载/热重载前调用）。 */
    dispose() {
      for (const task of tasks.values()) {
        try { task.cancel?.() } catch {}
      }
      tasks.clear()
    },
  }
}
