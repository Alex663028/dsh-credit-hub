/**
 * 单飞（single-flight）：同一 key 的并发调用共享同一次执行。
 *
 * 这是本插件的**正确性要求**，不是性能优化：
 *  - WorkBuddy `refreshToken` 上游反重放——同账号并发第二发会让整条链作废
 *    （错误码 12153），用户表现为「突然要重新登录」。
 *  - 登录轮询、模型目录拉取、渠道包挂载同理：并发重入要么重复打上游，要么
 *    互相覆盖状态。
 *
 * 旧实现把这段逻辑内联在各处（`refreshing` Map + `if (inflight) return inflight`），
 * 三处各写一遍，且**失败清理**依赖 `finally` 写得对不对——漏一处就是永久卡死
 * （key 永远留在 Map 里，后续调用全部复用那个已结束的 promise）。
 *
 * @module src/single-flight.js
 */

/**
 * @param {object} [options]
 * @param {(key: string) => void} [options.onJoin]  命中在飞任务时回调（便于观测）
 */
export function createSingleFlight({ onJoin } = {}) {
  const inflight = new Map()

  return {
    get size() { return inflight.size },
    /** 当前在飞的 key 列表（诊断用）。 */
    keys: () => [...inflight.keys()],
    has: key => inflight.has(key),
    /**
     * 执行（或在飞则加入）。`fn` 必须返回 promise；同步抛错也归一成 rejection。
     * 无论成功/失败/被拒，结束后必定清理 key —— 不会卡死后续调用。
     */
    run(key, fn) {
      const existing = inflight.get(key)
      if (existing !== undefined) {
        try { onJoin?.(key) } catch {}
        return existing
      }
      let job
      try {
        job = Promise.resolve(fn())
      } catch (error) {
        // 同步抛错：不要留下半截状态
        return Promise.reject(error)
      }
      // 用 finally 而不是只包 fn 的 try/catch：调用方 `await` 之外还要能拿到
      // 「已清理」状态，同时清理动作本身不能把原始结果吞掉。
      const settled = job.finally(() => {
        // 只在仍是自己时才删：避免把后来者的任务删掉（理论上不会发生，
        // 但 Map key 复用 + 极快 settle 时有竞态风险）
        if (inflight.get(key) === settled) inflight.delete(key)
      })
      inflight.set(key, settled)
      return settled
    },
  }
}
