/**
 * 大文件密钥扫描（vendor/pack.js 与 test/run.mjs）。
 * 与 audit-secrets.mjs 的区别：这两个文件体量大、含大量测试桩/第三方代码，
 * 需要更精确的判定——只报「非测试桩形态」的真实密钥。
 *
 * 判定规则：
 *  - 长度 ≥ 32 且 base64url 形态、出现在赋值/JSON 上下文的串
 *  - 真实邮箱（排除 example.com / test / localhost）
 *  - 真实手机号
 *  - Windows 用户路径
 *  - accessToken/refreshToken 赋值真实值（非 'tok-' / 'sk-test' 这类桩）
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const targets = ['vendor/channel-pack/pack.js', 'test/run.mjs']

const isTestStub = value => /^(?:sk-(?:test|xxx|placeholder)|tok-(?:test|123)|test[-_]?key|placeholder|xxx+|your[-_]?api[-_]?key|REPLACE|EXAMPLE|sample)$/i.test(String(value).trim())

const RULES = [
  { name: '长 base64url 密钥', re: /['"]?[A-Za-z0-9_-]{40,}['"]?\s*[:=]/g, check: value => !isTestStub(value) && !/^(?:const|let|var|function|import|export|return|if|for|while|class|new|typeof|void|case|default|throw|await|async)$/.test(value) },
  { name: '真实邮箱', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, check: value => !/example|test|localhost|sample|placeholder|invalid/i.test(value) },
  { name: '手机号', re: /(?<!\d)1[3-9]\d{9}(?!\d)/g, check: () => true },
  { name: 'Windows 用户路径', re: /[A-Z]:\\Users\\[^\\/\s"']+/g, check: () => true },
  { name: '凭据赋值', re: /(?:accessToken|refreshToken|apiKey)\s*[:=]\s*['"]([^'"]+)['"]/g, check: value => !isTestStub(value) },
]

let hits = 0
for (const rel of targets) {
  const full = path.join(root, rel)
  if (!fs.existsSync(full)) { console.log(`跳过（不存在）：${rel}`); continue }
  const text = fs.readFileSync(full, 'utf8')
  console.log(`\n扫描 ${rel}（${Math.round(text.length / 1024)}KB）`)
  for (const rule of RULES) {
    rule.re.lastIndex = 0
    for (const match of text.matchAll(rule.re)) {
      const value = match[1] ?? match[0]
      if (!rule.check(value)) continue
      const lineNum = text.slice(0, match.index).split('\n').length
      console.log(`  [${rule.name}] ${rel}:${lineNum}`)
      console.log(`      ${String(match[0]).slice(0, 100)}`)
      hits += 1
    }
  }
}
console.log(hits === 0 ? '\n大文件未发现真实密钥形态' : `\n共 ${hits} 处需人工复核`)
