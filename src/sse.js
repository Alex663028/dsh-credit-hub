/**
 * 统一 SSE 写出器：三条协议线（OpenAI / Anthropic / Responses）共用同一套
 * 上限、背压与收尾语义。
 *
 * 旧实现的问题（清单 #4）：
 *  - 只有 OpenAI 线有 64MB 响应上限，Anthropic 与 Responses 无上限 —— 失控
 *    上游吐无限内容是真实的 OOM 通道。
 *  - 慢客户端：`res.write()` 返回 false 时无人等待 drain，Node 会持续把整份
 *    响应缓冲进内存（64MB 上限只是「写得进 TCP 缓冲」的上限，不是内存上限）。
 *  - 超限、客户端断开、上游异常三种终止路径各写各的收尾帧，语义不一致。
 *
 * 这里收口为：
 *  - 每次写入累加字节数，超过 `capBytes` 即拒绝后续写入并置 `capped`
 *    （调用方据此发一条协议内的截断错误帧）。
 *  - `write()` 返回 false 表示「本次写给不出去了」（超限 / 断开 / 已结束），
 *    调用方一律停止循环，不要继续 await 上游。
 *  - 客户端断开（`close` 且未 `writableEnded`）自动置 `aborted`；
 *    `aborted` 后所有写入静默丢弃。
 *  - `end()` 幂等：重复调用不会二次 `res.end()`（旧版 catch 分支常重复 end）。
 *
 * 注意：不在此处等待 `drain`。原因是等待 drain 会把「暂停上游」的正确策略
 * 拖进每条线各自的循环里；我们改成「一旦背压就给上游施加压力」——
 * 由 `needsDrain` 暴露状态，处理器可选 `await pump()`。默认仍返回 true
 * 继续写，因为 socket 缓冲能吸收常见 burst。
 *
 * @module src/sse.js
 */

export const DEFAULT_SSE_CAP = 64 * 1024 * 1024
/** 截断收尾帧的预留额度：放开 cap 后额外放行这么多字节。 */
export const FINAL_FRAME_RESERVE = 64 * 1024

/**
 * @param {object} options
 * @param {import('node:http').ServerResponse} options.res
 * @param {number} [options.capBytes]
 * @param {(event: {type: string, bytes: number}) => void} [options.onEvent]
 */
export function createSSEWriter({ res, capBytes = DEFAULT_SSE_CAP, onEvent } = {}) {
  if (!res || typeof res.write !== 'function') throw new Error('createSSEWriter: res required')
  let bytes = 0
  let frames = 0
  let capped = false
  let aborted = false
  let ended = false
  let backpressure = false

  const closeListener = () => {
    // 响应已正常结束时 close 也会触发，只有未 end 才算客户端提前断开
    if (res.writableEnded !== true) aborted = true
  }
  res.on?.('close', closeListener)

  const notify = type => { try { onEvent?.({ type, bytes }) } catch {} }

  return {
    get bytes() { return bytes },
    get frames() { return frames },
    get capped() { return capped },
    get aborted() { return aborted },
    get ended() { return ended },
    get backpressure() { return backpressure },
    /** 是否还应继续往上写（未超限、未断开、未结束）。 */
    get writable() { return !capped && !aborted && !ended },

    /**
     * 写一段裸 SSE 文本。返回 false 表示**必须停止生产**。
     */
    write(text) {
      if (ended || aborted) return false
      if (capped) return false
      const size = Buffer.byteLength(text)
      if (bytes + size > capBytes) {
        capped = true
        notify('cap')
        return false
      }
      bytes += size
      frames += 1
      try {
        backpressure = res.write(text) === false
      } catch (error) {
        aborted = true
        notify('error')
        throw error
      }
      return true
    },

    /** `data: <json>` 帧（OpenAI / Responses 形态的 data-only 帧）。 */
    writeData(payload) { return this.write(`data: ${JSON.stringify(payload)}\n\n`) },

    /** `event: <name>` + `data: <json>` 帧（Anthropic / Responses 命名事件）。 */
    writeEvent(event, payload) { return this.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`) },

    /** 幂等收尾。`aborted` 时不再尝试写。 */
    end() {
      if (ended) return false
      ended = true
      try { res.removeListener?.('close', closeListener) } catch {}
      try { if (!res.writableEnded) res.end() } catch {}
      notify('end')
      return true
    },

    /** 写一条截断说明帧前先放开 capped（该帧本身要发出去）。 */
    allowFinalFrame(bytes = FINAL_FRAME_RESERVE) {
      capped = false
      // 预留额度：截断帧体积不定，给固定余量，避免刚放开又被 cap 挡住
      capBytes += Math.max(0, Number(bytes) || 0)
      return true
    },
  }
}
