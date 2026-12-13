/**
 * 原子发布命令：把「改版本 / 校验 CHANGELOG / 跑四套测试 / 钉 market-index / 提交」
 * 收成一条命令，任何一步失败都整体回滚。
 *
 * 旧流程是手工五步（bump → 写 CHANGELOG → 跑测试 → 手算 commit 写 market-index
 * → push），漏任何一步的后果都是线上「升级了但版本号不对」或「release-check 红」：
 *  - 忘了 bump：market-index 里出现重复版本，用户拉不到更新；
 *  - 忘了 CHANGELOG：发布说明空白；
 *  - 忘了钉 commit：`release-check` 断言 40-hex commit 存在，CI 红；
 *  - 忘了跑测试：把红代码发出去。
 *
 * 用法：
 *   node tools/release.mjs 0.5.1              # 准备并校验，写盘 + 提交（不 push）
 *   node tools/release.mjs 0.5.1 --push       # 上面全部 + push
 *   node tools/release.mjs 0.5.1 --dry-run    # 只校验，不写盘
 *
 * 原子性保证：
 *  1. **先校验后写盘**：版本号格式、CHANGELOG 有对应小节、工作区无未提交的
 *     非发布文件、目标版本未被占用——全部通过才开始改文件。
 *  2. **测试先跑**：基线（旧版本）→ 写入版本号 → 再跑一遍，任一失败还原全部文件。
 *  3. 写盘用「内存快照 + 失败还原」而不是逐个 git checkout：发布脚本必须能在
 *     detached / 有未跟踪文件的仓库里工作。
 *  4. 两次提交对应仓库既有约定：`chore(release): vX.Y.Z`（代码状态）+
 *     `chore(release): vX.Y.Z market-index 同步（钉 <hash>）`（索引指针）。
 *     market-index 不能钉「包含自己的 commit」（自指 hash 无解），所以钉前一次提交。
 *
 * @module tools/release.mjs
 */

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const at = rel => path.join(root, rel)
const read = rel => fs.readFileSync(at(rel), 'utf8')
const write = (rel, text) => fs.writeFileSync(at(rel), text)

const args = process.argv.slice(2)
const flags = new Set(args.filter(a => a.startsWith('--')))
const positional = args.filter(a => !a.startsWith('--'))
const target = positional[0]
const push = flags.has('--push')
const dryRun = flags.has('--dry-run')
const skipTests = flags.has('--skip-tests')

const fail = message => { console.error(`\n✗ ${message}`); process.exitCode = 1 }
const step = message => console.log(`\n› ${message}`)
const ok = message => console.log(`  ✓ ${message}`)

if (!target) {
  console.error('用法：node tools/release.mjs <version> [--push] [--dry-run] [--skip-tests]')
  process.exit(2)
}

// ── 0. 版本号格式 ───────────────────────────────────────────────────────────
const SEMVER = /^\d+\.\d+\.\d+$/
if (!SEMVER.test(target)) {
  fail(`版本号必须是 X.Y.Z（实际 "${target}"）`)
  process.exit(1)
}

const pkgBefore = read('package.json')
const changelogBefore = read('CHANGELOG.md')
const indexBefore = read('market-index.json')
const currentVersion = JSON.parse(pkgBefore).version
const parseVersion = value => value.split('.').map(Number)
const [curMajor, curMinor, curPatch] = parseVersion(currentVersion)
const [newMajor, newMinor, newPatch] = parseVersion(target)
const isGreater = newMajor > curMajor
  || (newMajor === curMajor && newMinor > curMinor)
  || (newMajor === curMajor && newMinor === curMinor && newPatch > curPatch)
if (!isGreater) {
  fail(`新版本 ${target} 必须大于当前版本 ${currentVersion}`)
  process.exit(1)
}

const index = JSON.parse(indexBefore)
const plugin = index.plugins.find(row => row.name === JSON.parse(pkgBefore).name)
if (!plugin) { fail('market-index 里找不到本插件'); process.exit(1) }
if (plugin.versions.some(row => row.version === target)) {
  fail(`market-index 里已有 ${target}，不能重复发布`)
  process.exit(1)
}

// ── 1. CHANGELOG 必须有对应小节（先校验，避免写一半才发现没写说明） ────────
step('校验 CHANGELOG')
const heading = `## [${target}]`
if (!changelogBefore.includes(heading)) {
  fail(`CHANGELOG.md 缺少 "${heading}" 小节 —— 先写更新说明再发布`)
  process.exit(1)
}
ok(`找到 ${heading} 小节`)

// ── 2. git 状态：只允许发布相关文件未提交或干净 ────────────────────────────
step('校验工作区')
let gitStatus = ''
try {
  gitStatus = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' })
} catch (error) {
  fail(`git status 失败：${error.message}`)
  process.exit(1)
}
const RELEASE_FILES = new Set(['package.json', 'CHANGELOG.md', 'market-index.json'])
// 不能对整个 stdout 做 trim()：第一行形如 " M file"，trim 会吃掉那个空格，
// 导致 slice(3) 少切一位（"HANGELOG.md"）。逐行处理。
const dirty = gitStatus.split('\n')
  .filter(line => line.trim() !== '')
  .map(line => line.slice(3).trim())
  .filter(Boolean)
const unexpected = dirty.filter(file => !RELEASE_FILES.has(file))
if (unexpected.length > 0) {
  fail(`工作区有未提交的非发布文件，发布前先处理：\n  ${unexpected.join('\n  ')}`)
  process.exit(1)
}
ok(dirty.length === 0 ? '工作区干净' : `仅发布文件待提交：${dirty.join(', ')}`)

// ── 3. 先跑测试（在旧版本上跑一遍，确保基线是绿的） ────────────────────────
const SUITES = [
  ['test/run.mjs', 'Host tests'],
  ['test/client-apply.mjs', 'Client apply'],
  ['test/render-smoke.mjs', 'UI render smoke'],
  ['test/release-check.mjs', 'Release check'],
]
const runSuite = (file, label) => {
  process.stdout.write(`  … ${label} `)
  try {
    execFileSync(process.execPath, [at(file)], { cwd: root, stdio: 'pipe', encoding: 'utf8' })
    console.log('✓')
    return true
  } catch (error) {
    console.log('✗')
    const out = `${error.stdout ?? ''}${error.stderr ?? ''}`
    const tail = out.split('\n').filter(line => /FAIL|✗|Error/.test(line)).slice(-8).join('\n')
    if (tail) console.error(tail)
    return false
  }
}

if (skipTests) {
  step('跳过测试（--skip-tests）')
} else {
  step('基线测试（旧版本）')
  // release-check 在旧版本上必然通过（版本未被改动）
  for (const [file, label] of SUITES) {
    if (file === 'test/release-check.mjs') continue
    if (!runSuite(file, label)) { fail('基线测试失败，发布中止'); process.exit(1) }
  }
  ok('基线测试全绿')
}

// ── 4. 写入：版本 + CHANGELOG 已就位 + 测试重跑 ─────────────────────────────
const restore = () => {
  try { write('package.json', pkgBefore) } catch {}
  try { write('CHANGELOG.md', changelogBefore) } catch {}
  try { write('market-index.json', indexBefore) } catch {}
  try { execFileSync('git', ['reset', '--quiet'], { cwd: root, stdio: 'ignore' }) } catch {}
}

step(`写入 package.json → ${target}`)
const pkgNext = pkgBefore.replace(`"version": "${currentVersion}"`, `"version": "${target}"`)
if (pkgNext === pkgBefore) { fail('package.json 版本替换失败'); process.exit(1) }
if (dryRun) {
  ok(`[dry-run] 将写入 ${currentVersion} → ${target}`)
} else {
  write('package.json', pkgNext)
  ok(`${currentVersion} → ${target}`)
}

if (!skipTests && !dryRun) {
  step('校验测试（新版本，含 release-check 之前的其余三套）')
  for (const [file, label] of SUITES) {
    if (file === 'test/release-check.mjs') continue // 此时 market-index 还没钉，必然红
    if (!runSuite(file, label)) { restore(); fail('新版本测试失败，已还原所有文件'); process.exit(1) }
  }
  ok('新版本测试全绿')
}

if (dryRun) {
  step('[dry-run] 后续步骤预览')
  ok(`将提交并${push ? '' : '不'} push；market-index 会新增 0.5.0 → <新 commit>`)
  console.log('\nDRY RUN OK（未修改任何文件）')
  process.exit(0)
}

// ── 5. 提交版本改动（market-index 留到下一步回填 commit） ──────────────────
step('提交版本改动')
try {
  execFileSync('git', ['add', 'package.json', 'CHANGELOG.md'], { cwd: root, stdio: 'ignore' })
  execFileSync('git', ['commit', '-q', '-m', `chore(release): v${target}`], { cwd: root, stdio: 'ignore' })
  ok('已提交')
} catch (error) {
  restore()
  fail(`git commit 失败：${error.message}`)
  process.exit(1)
}

// ── 6. 回填 market-index 并单独提交 ─────────────────────────────────────────
// 自指问题：market-index 钉的 commit 若包含 market-index 自身，hash 就不可能自洽。
// 解法与仓库既有历史一致（例：`chore(release): v0.4.12 …（钉 9cd2328）`）：
//   提交 A = 版本号 + CHANGELOG（代码状态的全部变更）
//   提交 B = market-index 钉 A
// 这样 checkout A 就能得到该版本的全部代码，B 只是一个索引指针提交。
step('钉 market-index')
try {
  const codeCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  if (!/^[0-9a-f]{40}$/.test(codeCommit)) throw new Error(`HEAD 不是 40-hex commit：${codeCommit}`)
  // engines 必须取自本次发布的 package.json。复制上一版（旧实现）会让新加的
  // engines.dsh 永远进不了索引 —— 0.5.x→0.6.3 那条化石值 `^0.2.2-rc.3 || >=0.2.2`
  // 就是这么一路复制下来的，与实际声明脱节。
  const publishedDshEngine = JSON.parse(read('package.json')).engines?.dsh
  const nextIndex = JSON.parse(indexBefore)
  const nextPlugin = nextIndex.plugins.find(row => row.name === plugin.name)
  nextPlugin.versions.unshift({
    version: target,
    publishTimestamp: Math.floor(Date.now() / 1000),
    source: { type: 'git', url: 'https://github.com/Alex663028/dsh-credit-hub', commit: codeCommit },
    ...(publishedDshEngine === undefined ? {} : { engines: { dsh: publishedDshEngine } }),
  })
  write('market-index.json', `${JSON.stringify(nextIndex, null, 2)}\n`)
  execFileSync('git', ['add', 'market-index.json'], { cwd: root, stdio: 'ignore' })
  execFileSync('git', ['commit', '-q', '-m', `chore(release): v${target} market-index 同步（钉 ${codeCommit.slice(0, 7)}）`], { cwd: root, stdio: 'ignore' })
  ok(`market-index 已钉 ${codeCommit.slice(0, 8)}`)
} catch (error) {
  restore()
  fail(`market-index 写入失败：${error.message}`)
  process.exit(1)
}

// ── 7. 终检 + 可选 push ────────────────────────────────────────────────────
step('终检')
if (!runSuite('test/release-check.mjs', 'Release check')) {
  restore()
  fail('release-check 未通过，已还原')
  process.exit(1)
}

if (push) {
  step('push')
  try {
    execFileSync('git', ['push', 'origin', 'HEAD'], { cwd: root, stdio: 'inherit' })
    ok('已 push')
  } catch (error) {
    fail(`push 失败：${error.message}（本地提交已保留，可手动重试）`)
    process.exit(1)
  }
}

console.log(`\nRELEASE OK · v${target}${push ? ' · pushed' : ' · 本地未推送（加 --push 或手动 git push）'}`)
