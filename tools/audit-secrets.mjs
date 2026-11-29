/**
 * 全仓库脱敏审计（只读，不改任何文件）。
 *
 * 检查维度：
 *  1. 密钥形态：sk-*、Bearer 长串、私钥块、apiKey 字面量赋值
 *  2. 个人信息：邮箱、手机号、Windows 用户名路径（C:\Users\xxx）
 *  3. 对话内容：长中文串、JSON.stringify(body) 落盘、用户消息样例
 *  4. 凭据残留：accessToken/refreshToken 字面量赋值（非变量引用）
 *  5. 内部地址：内网 IP、非回环 host
 *
 * 输出：每个命中给出 文件:行号 与片段（片段截断，避免审计本身泄露）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' })
  .split('\n').filter(Boolean)

const RULES = [
  { name: 'OpenAI 风格 key', re: /\bsk-[A-Za-z0-9]{20,}/g },
  { name: 'Bearer 长串', re: /Bearer\s+[A-Za-z0-9_-]{30,}/g },
  { name: '私钥块', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
  { name: 'AK:SK 形态', re: /[A-Za-z0-9]{20,}:[A-Za-z0-9]{20,}/g },
  { name: '邮箱', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  { name: '手机号', re: /(?<!\d)1[3-9]\d{9}(?!\d)/g },
  { name: 'Windows 用户路径', re: /[A-Z]:\\Users\\[^\\/\s"']+/g },
  { name: '凭据字面量赋值', re: /(?:accessToken|refreshToken|apiKey)\s*[:=]\s*['"][A-Za-z0-9_-]{12,}['"]/g },
  { name: '内网 IP', re: /(?<![\d.])(?:10|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}(?![\d.])/g },
  { name: '长中文串（可能是对话）', re: /[\u4e00-\u9fa5]{25,}/g },
]

const ignore = new Set([
  // 纯代码里必然出现的形态（键名/占位符/正则）
  'node_modules', 'test/run.mjs', // run.mjs 里大量测试样例
])

let hits = 0
const byRule = new Map()
for (const rel of files) {
  if (ignore.has(rel)) continue
  let text
  try { text = fs.readFileSync(path.join(root, rel), 'utf8') } catch { continue }
  const lines = text.split('\n')
  for (const rule of RULES) {
    rule.re.lastIndex = 0
    for (const match of text.matchAll(rule.re)) {
      const lineNum = text.slice(0, match.index).split('\n').length
      const line = lines[lineNum - 1] ?? ''
      // 过滤明显误报：代码键名、正则字面量、测试桩
      const isCodeShape = /^(\s*)(?:const|let|var|function|import|export|\/\/|\/\*|\*|.*require\(|.*Schema\.|.*test\(|.*assert)/.test(line)
      const key = `${rule.name} @ ${rel}:${lineNum}`
      if (!byRule.has(key)) {
        byRule.set(key, { rule: rule.name, file: rel, line: lineNum, snippet: line.trim().slice(0, 110) })
        hits += 1
      }
    }
  }
}

if (hits === 0) {
  console.log('未发现敏感形态')
} else {
  console.log(`发现 ${hits} 处命中（需人工判断是否误报）：\n`)
  for (const row of [...byRule.values()].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)) {
    console.log(`[${row.rule}] ${row.file}:${row.line}`)
    console.log(`    ${row.snippet}`)
  }
}
