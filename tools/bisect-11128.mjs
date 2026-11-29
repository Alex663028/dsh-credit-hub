/**
 * 11128 最小触发点二分定位。
 *
 * 读一份**完整请求体** JSON（由操作者自己从客户端导出 / 从历史 diag 备份取），
 * 对 messages 做二分：保留 system + 前缀若干条，找到"最短的仍会失败"的前缀，
 * 再逐条比对，打印最小失败集合的结构。全部经 8330 网关发真实请求。
 *
 * 注意：v0.5.0 起插件只落**结构指纹**（`diag/11128-*.json`，不含正文），
 * 不再写 `11128-body-*.json`。要复现定位，请自行提供请求体文件：
 *
 * 用法：node tools/bisect-11128.mjs <payload.json>
 */

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const diagDir = path.join(home, 'credit-hub', 'diag')
const keyFile = path.join(home, 'credit-hub', 'gateway', 'api-key')
const endpoint = 'http://127.0.0.1:8330/v1/chat/completions'
// Key 懒读：载荷解析/用法指引不该因为「还没起网关」就崩（真发请求时才需要）
const apiKey = () => {
  try { return fs.readFileSync(keyFile, 'utf8').trim() } catch { return '' }
}

const argPath = process.argv[2]
const payloadDir = process.env.CREDIT_HUB_BISECT_PAYLOAD_DIR
/** 目录里的最新载荷：按 mtime 排序（文件名顺序不等于修改顺序）。 */
const newestInDir = dir => {
  try {
    const entries = fs.readdirSync(dir)
      .filter(name => name.endsWith('.json'))
      .map(name => {
        const full = path.join(dir, name)
        try { return { name, full, mtime: fs.statSync(full).mtimeMs } } catch { return null }
      })
      .filter(Boolean)
      .sort((a, b) => a.mtime - b.mtime)
    return entries.length > 0 ? entries.at(-1) : null
  } catch { return null }
}
let file = null
if (argPath && !fs.existsSync(argPath)) {
  // 路径不存在：直接给用法，不抛 ENOENT 堆栈
  const shapes = fs.existsSync(diagDir) ? fs.readdirSync(diagDir).filter(name => /^11128-.*\.json$/.test(name)) : []
  console.error(`找不到载荷文件：${argPath}`)
  console.error('用法：node tools/bisect-11128.mjs <payload.json> | <payload-dir>')
  console.error('  或设置 CREDIT_HUB_BISECT_PAYLOAD_DIR=<dir> 后不带参数运行')
  if (shapes.length > 0) {
    console.error(`\n已有的结构指纹（只含形状，不含正文，可用于比对维度）：`)
    for (const name of shapes.sort()) {
      try {
        const shape = JSON.parse(fs.readFileSync(path.join(diagDir, name), 'utf8'))
        console.error(`  ${name}: roles=${JSON.stringify(shape.roles)} tools=${shape.tools?.count ?? 0} max_tokens=${shape.max_tokens}`)
      } catch { console.error(`  ${name}: (读取失败)`) }
    }
  }
  process.exit(1)
}
if (argPath && fs.statSync(argPath).isDirectory()) {
  // argv 传的是目录：取目录里最新的 .json（按 mtime，不是文件名）
  const picked = newestInDir(argPath)
  if (picked) file = picked.full
} else if (argPath) {
  file = argPath
}
if (!file && payloadDir) {
  // 约定目录：操作者把导出/截获的完整请求体放这里，工具自动取最新的
  const picked = newestInDir(payloadDir)
  if (picked) file = picked.full
}
if (!file) {
  const legacy = fs.existsSync(diagDir)
    ? fs.readdirSync(diagDir).filter(name => /^11128-body-.*\.json$/.test(name))
    : []
  if (legacy.length > 0) {
    file = path.join(diagDir, legacy.sort().at(-1))
    console.warn(`⚠️ 使用历史遗留的完整请求体快照（v0.5.0 起不再产生）：${file}`)
  }
}
if (!file) {
  const shapes = fs.existsSync(diagDir) ? fs.readdirSync(diagDir).filter(name => /^11128-.*\.json$/.test(name)) : []
  console.error('需要一份完整请求体 JSON 才能二分定位。')
  console.error('用法：')
  console.error('  node tools/bisect-11128.mjs <payload.json>      # 直接给文件')
  console.error('  node tools/bisect-11128.mjs <payload-dir>       # 取目录里最新的 .json')
  console.error('  CREDIT_HUB_BISECT_PAYLOAD_DIR=<dir> node tools/bisect-11128.mjs   # 约定目录')
  if (shapes.length > 0) {
    console.error(`\n已有的结构指纹（只含形状，不含正文，可用于比对维度）：`)
    for (const name of shapes.sort()) {
      try {
        const shape = JSON.parse(fs.readFileSync(path.join(diagDir, name), 'utf8'))
        console.error(`  ${name}: roles=${JSON.stringify(shape.roles)} tools=${shape.tools?.count ?? 0} max_tokens=${shape.max_tokens}`)
      } catch { console.error(`  ${name}: (读取失败)`) }
    }
  }
  process.exit(1)
}
const base = JSON.parse(fs.readFileSync(file, 'utf8'))
// 落盘的是**上游 body**，model 是裸 id（deepseek-v4.1-flash）；网关要目录 id。
// 从文件名推断 realm，拼回 wb/<realm>/<model>。
const realm = /^11128-body-([a-z]+)-/.exec(path.basename(file))?.[1] ?? 'cn'
if (!String(base.model ?? '').startsWith('wb/')) base.model = `wb/${realm}/${base.model}`
console.log(`载荷: ${file}`)
console.log(`目录 id: ${base.model} | 消息数: ${base.messages?.length ?? 0} | tools: ${base.tools?.length ?? 0} | max_tokens: ${base.max_tokens} | thinking: ${JSON.stringify(base.thinking)}`)

const PROBE_TIMEOUT_MS = 8000
const send = async body => {
  // 探测请求必须有超时：网关没起/挂死时，无超时的 fetch 会让定位工具永久卡住
  // （CI 上表现为 spawnSync ETIMEDOUT）。超时按「探测失败」处理，继续二分。
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
  let response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey()}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
  } catch (error) {
    if (error?.name === 'AbortError') return { ok: false, code: 'TIMEOUT', head: `探测超时（${PROBE_TIMEOUT_MS}ms）——网关未响应` }
    return { ok: false, code: 'NETWORK', head: String(error?.message ?? error).slice(0, 160) }
  } finally {
    clearTimeout(timer)
  }
  const text = await response.text()
  if (response.ok && !/"error"\s*:/.test(text)) return { ok: true }
  const code = /"code"\s*:\s*(\d+)/.exec(text)?.[1] ?? String(response.status)
  return { ok: false, code, head: text.slice(0, 160) }
}

const probe = async messages => {
  const body = { ...base, messages }
  delete body.stream
  body.stream = false
  body.max_tokens = Math.min(Number(base.max_tokens) || 64, 64)
  return send(body)
}

const system = base.messages?.[0]
const rest = base.messages?.slice(1) ?? []

// 0. 原样（仅缩小 max_tokens）是否仍失败
const full = await probe(base.messages)
console.log(`\n[0] 完整 ${base.messages.length} 条 -> ${full.ok ? 'OK' : 'FAIL ' + full.code}`)

// 1. 前缀二分：找最短的、仍失败的 system + 前 N 条
let lo = 1
let hi = rest.length
let minimalFail = null
if (!full.ok) {
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2)
    const result = await probe([system, ...rest.slice(0, mid)])
    console.log(`  前缀 ${mid} 条 -> ${result.ok ? 'OK' : 'FAIL ' + result.code}`)
    if (!result.ok) { minimalFail = mid; hi = mid - 1 } else { lo = mid + 1 }
  }
}

if (minimalFail !== null) {
  const subset = rest.slice(0, minimalFail)
  console.log(`\n最短失败前缀: system + ${minimalFail} 条`)
  const lastIdx = subset.length - 1
  const prev = subset.slice(0, lastIdx)
  const prevResult = await probe([system, ...prev])
  if (prevResult.ok) {
    console.log(`最后一条（索引 ${lastIdx + 1}）是触发点：`)
    console.log(JSON.stringify(subset[lastIdx]).slice(0, 1200))
  } else {
    console.log('最后一条单独移除仍失败 —— 触发点在前面的组合里')
    subset.forEach((message, index) => {
      const text = typeof message.content === 'string' ? message.content : JSON.stringify(message.content)
      console.log(`  [${index + 1}] ${message.role} (${text?.length ?? 0} chars): ${String(text).slice(0, 200).replace(/\n/g, ' ')}`)
    })
  }
  // 2. 单个工具/参数维度：去掉 tools、thinking、reasoning_effort 各试一次
  console.log('\n维度排查（在最短失败前缀上）：')
  const prefix = [system, ...subset]
  for (const [label, patch] of [
    ['去掉 tools', { tools: undefined }],
    ['去掉 thinking', { thinking: undefined }],
    ['去掉 reasoning_effort', { reasoning_effort: undefined }],
    ['max_tokens=4096', { max_tokens: 4096 }],
  ]) {
    const body = { ...base, messages: prefix, stream: false, max_tokens: 64, ...patch }
    const result = await send(body)
    console.log(`  ${label} -> ${result.ok ? 'OK（该维度是触发点）' : 'FAIL ' + result.code}`)
  }
} else if (full.ok) {
  console.log('\n完整载荷经网关通过 —— 说明失败与 DSH 侧并发/账号选择有关，而非载荷内容')
}
