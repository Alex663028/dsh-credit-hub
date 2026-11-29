/**
 * client.js 构建：把 `client/` 下的有序片段拼回单文件 bundle。
 *
 * 为什么是「拼接」而不是打包器：
 * 宿主 `dsh-client-modules` 要求每个插件只有**一个** `exports["./client"]` 入口
 * （懒加载 / combo / HMR / revision 全围绕单入口设计），所以发布产物必须是单文件。
 * 但 1700 行的单文件维护成本很高：改一个页面要在整文件里找位置，diff 噪声大，
 * 多人同时改不同页面必冲突。
 *
 * 折中：源码按页面拆成 `client/NN-<name>.js` 片段，`node tools/build-client.mjs`
 * 按文件名顺序**原样拼接**成 `client.js`。拼接不做任何转换，因此：
 *  - 产物与手写单文件等价（没有 sourcemap/作用域包装的额外风险）；
 *  - 片段边界对齐 `// ──` 分区注释，diff 只落在被改的片段上；
 *  - 新增页面 = 加一个片段文件，不会碰其它页面。
 *
 * 一致性由 `test/client-apply.mjs` 守护：它会重跑构建并与磁盘上的 client.js
 * 比对，不一致直接红——防止有人直接改产物而忘了改片段（下次构建会被覆盖）。
 *
 * 用法：node tools/build-client.mjs [--check]
 *
 * @module tools/build-client.mjs
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const partDir = path.join(root, 'client')
const target = path.join(root, 'client.js')

/** 片段按文件名排序拼接；`_` 前缀留给不参与拼接的说明文件。 */
export function listParts() {
  return fs.readdirSync(partDir)
    .filter(name => name.endsWith('.js') && !name.startsWith('_'))
    .sort()
}

export function buildBundle() {
  const parts = listParts()
  if (parts.length === 0) throw new Error('client/ 下没有片段文件')
  // 不做任何转换：片段里已包含全部注释、缩进与换行。
  // 直接 join('') —— 片段文件本身以换行结尾，保证拼接处不粘连。
  const text = parts.map(name => fs.readFileSync(path.join(partDir, name), 'utf8')).join('')
  return { text, parts }
}

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const check = process.argv.includes('--check')
  const { text, parts } = buildBundle()
  const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null
  if (check) {
    if (current === text) {
      console.log(`CLIENT BUNDLE OK · ${parts.length} 片段 → ${Buffer.byteLength(text)} 字节`)
      process.exit(0)
    }
    console.error('CLIENT BUNDLE STALE：client.js 与 client/ 片段不一致。')
    console.error(`  片段 ${parts.length} 个，产物 ${current === null ? '(缺失)' : Buffer.byteLength(current)} 字节，期望 ${Buffer.byteLength(text)} 字节`)
    console.error('  直接改了 client.js？改 client/ 下的片段，然后 node tools/build-client.mjs')
    process.exit(1)
  }
  fs.writeFileSync(target, text)
  console.log(`built client.js · ${parts.length} 片段 → ${Buffer.byteLength(text)} 字节`)
}
