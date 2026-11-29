/**
 * 渠道健康画像 + 陈旧目录兜底。
 *
 * 两个互补的职责：
 *
 * 1. **健康画像**：每个来源（workbuddy / upstream / pack / 各上游 id）最近一次
 *    成功与失败的时间、错误分类、连续失败次数、延迟。运维要回答的问题是
 *    「哪个渠道在恶化、恶化多久了」，而不是「此刻哪个渠道红了」。
 *
 * 2. **陈旧目录兜底**：来源失败时，旧实现直接把该来源的模型从目录里抹掉——
 *    用户看到的是「模型突然少了一半」，而且不知道是渠道坏了还是模型下架了。
 *    现在保留上次成功拿到的清单，给每条打 `stale: true`，前端可显示「陈旧」
 *    标记；下次成功自动清除。**绝不因为一个渠道失败就让它从目录里消失。**
 *
 * @module src/channel-health.js
 */

/** 单渠道健康记录。 */
export function createChannelHealth() {
  /** channel -> health record */
  const records = new Map()

  const record = (channel, result) => {
    const key = String(channel ?? 'unknown')
    const prev = records.get(key) ?? {
      channel: key,
      ok: 0,
      failed: 0,
      consecutiveFails: 0,
      lastOkAt: 0,
      lastFailAt: 0,
      lastError: null,
      lastCategory: null,
      lastLatencyMs: null,
      recoveredAt: null,
    }
    const next = { ...prev }
    if (result?.ok === true) {
      next.ok += 1
      next.consecutiveFails = 0
      next.lastOkAt = result.at ?? Date.now()
      next.lastError = null
      next.lastCategory = null
      if (Number.isFinite(result.latencyMs)) next.lastLatencyMs = Math.round(result.latencyMs)
      // 恢复时间：从连续失败回到成功的那一刻（运维看「熔断多久恢复」）
      if (prev.consecutiveFails > 0) next.recoveredAt = next.lastOkAt
    } else {
      next.failed += 1
      next.consecutiveFails += 1
      next.lastFailAt = result?.at ?? Date.now()
      next.lastError = String(result?.error ?? 'unknown').slice(0, 200)
      next.lastCategory = typeof result?.category === 'string' ? result.category : null
    }
    records.set(key, next)
    return next
  }

  return {
    record,
    get(channel) { return records.get(String(channel ?? 'unknown')) ?? null },
    /** 全部渠道的健康表（诊断导出用）。 */
    snapshot: () => [...records.values()].sort((a, b) => (b.failed - a.failed) || (b.ok - a.ok)),
    clear: channel => { if (channel === undefined) records.clear(); else records.delete(String(channel)) },
  }
}

/**
 * 陈旧目录合并：来源本轮失败时，用上次成功拿到的清单顶上，并逐条打 `stale`。
 *
 * @param {Array} previous   上次成功拿到的该来源模型清单
 * @param {Array} current    本轮实际拿到的（失败时为空）
 * @returns {{rows: Array, staleCount: number, reused: boolean}}
 */
export function mergeStaleCatalog(previous, current) {
  const prev = Array.isArray(previous) ? previous : []
  const cur = Array.isArray(current) ? current : []
  if (prev.length === 0) return { rows: cur, staleCount: 0, reused: false }
  if (cur.length > 0) return { rows: cur, staleCount: 0, reused: false }
  // 本轮该来源没拿到任何模型：用上次的顶上，逐条标记陈旧
  const rows = prev.map(row => ({ ...row, stale: true, staleSince: Date.now() }))
  return { rows, staleCount: rows.length, reused: true }
}
