/**
 * Data dir + JSON stores.
 *
 * Same home resolution the harness home-paths helper uses: `$DSH_HOME` else
 * `~/.dsh`. Everything this plugin persists lives under `{home}/credit-hub/`.
 * Credential-bearing files are written 0600 into a 0700 directory, through a
 * temp file + rename, so a reader never sees a half-written store.
 *
 * @module src/store.js
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'

/** Windows 下 Node 的 chmod 只影响只读位，必须显式收紧 ACL。每个文件只做一次，best-effort。 */
const aclDone = new Set()
function tightenWindowsAcl(file) {
  if (process.platform !== 'win32' || aclDone.has(file)) return
  aclDone.add(file)
  try {
    const principal = `${process.env.USERDOMAIN ?? '.'}\\${process.env.USERNAME ?? 'Users'}`
    spawnSync('icacls', [file, '/inheritance:r', '/grant:r', `${principal}:(F)`], {
      stdio: 'ignore', timeout: 2000, windowsHide: true,
    })
  } catch {}
}

export const DATA_DIR_NAME = 'credit-hub'

/** `$DSH_HOME` else `~/.dsh` — the shared home every DSH composition agrees on. */
export function dshHome() {
  const fromEnv = process.env.DSH_HOME
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv
  return path.join(os.homedir(), '.dsh')
}

export function dataDirOf(home = dshHome()) {
  return path.join(home, DATA_DIR_NAME)
}

/**
 * One JSON file store. `secret: true` tightens file/dir modes and forces an
 * fsync, because a torn credential file is worse than a lost one.
 */
function jsonStore(file, { secret = false, defaults = null } = {}) {
  const dir = path.dirname(file)
  let cache
  let loaded = false
  const mode = secret ? 0o600 : 0o644
  const dirMode = secret ? 0o700 : 0o755
  const ensureDir = () => fs.mkdirSync(dir, { recursive: true, mode: dirMode })
  const store = {
    get path() { return file },
    load() {
      if (loaded) return cache
      loaded = true
      try {
        cache = JSON.parse(fs.readFileSync(file, 'utf8'))
      } catch {
        cache = typeof defaults === 'function' ? defaults() : structuredClone(defaults)
      }
      if (cache === null || typeof cache !== 'object') cache = {}
      return cache
    },
    save() {
      ensureDir()
      const body = JSON.stringify(cache, null, 2)
      const temp = path.join(dir, `.${path.basename(file)}.${process.pid}.tmp`)
      const flag = secret ? fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC : 'w'
      if (secret) {
        const fd = fs.openSync(temp, flag, mode)
        try {
          fs.writeFileSync(fd, body)
          fs.fsyncSync(fd)
        } finally { fs.closeSync(fd) }
      } else {
        fs.writeFileSync(temp, body)
      }
      fs.renameSync(temp, file)
      try { fs.chmodSync(file, mode) } catch {}
      if (secret) tightenWindowsAcl(file)
      return cache
    },
    update(fn) {
      const next = fn(store.load())
      if (next !== undefined) cache = next
      store.save()
      return cache
    },
    dispose() { loaded = false; cache = undefined },
  }
  return store
}

export function createStores(home = dshHome()) {
  const dir = dataDirOf(home)
  fs.mkdirSync(dir, { recursive: true, mode: 0o755 })
  const settings = jsonStore(path.join(dir, 'settings.json'), { defaults: {} })
  const accounts = jsonStore(path.join(dir, 'accounts.json'), { secret: true, defaults: { workbuddy: [] } })
  const routes = jsonStore(path.join(dir, 'routes.json'), { defaults: { combos: [] } })
  // 管理密钥单独成库（0600）：settings.json 是 0644 的可读配置，任何被 GET
  // /settings 原样回显的字段都会泄漏，故强鉴权凭据不与普通设置同库。
  const secrets = jsonStore(path.join(dir, 'secrets.json'), { secret: true, defaults: {} })
  const gatewayDir = path.join(dir, 'gateway')
  return {
    dir,
    home,
    settings,
    accounts,
    routes,
    secrets,
    gatewayDir,
    /**
     * 数据格式迁移（状态机）：按版本号顺序执行未应用的迁移。
     *
     * 旧实现是一段硬编码逻辑：迁移写好就改不动、没有备份，失败会把用户数据
     * 写坏且无法回退。现在：
     *  - 迁移按版本声明、顺序执行，已应用的记进 `settings.migrations`；
     *  - 执行前把 settings/accounts/routes 整体备份到 `backup/<stamp>/`；
     *  - 每个迁移应用后立即落盘，中途崩溃不会把已应用的弄丢（下次只跑剩下的）；
     *  - 任一迁移抛错即中止并带出错误，绝不把失败当成功；数据可从 backup/ 手工恢复。
     */
    migrate() {
      const migrations = [
        {
          version: 2,
          name: 'schemaVersion-bump + legacy-checkinMarks',
          up(current) {
            let changed = false
            if (!Number.isInteger(current.schemaVersion) || current.schemaVersion < 2) {
              current.schemaVersion = 2
              changed = true
            }
            const marks = current.checkinMarks
            if (marks && typeof marks === 'object') {
              for (const [key, value] of Object.entries(marks)) {
                // 旧格式：全局日期键（无 :账号后缀）或布尔值，无法代表某账号已签到
                if (!key.includes(':') || typeof value === 'boolean') {
                  delete marks[key]
                  changed = true
                }
              }
            }
            return changed ? current : undefined
          },
        },
        {
          version: 3,
          name: 'adminKey-out-of-settings-into-secrets',
          up(current) {
            // 管理密钥搬家：旧版存在 settings.json（0644、且会被 /settings 回显），
            // 迁到 secrets.json（0600）。先写新库再删旧键，中途崩溃也不会丢凭据。
            const legacyAdminKey = current.adminKey
            if (typeof legacyAdminKey === 'string' && legacyAdminKey !== '') {
              const vault = secrets.load()
              if (!vault.adminKey) {
                vault.adminKey = legacyAdminKey
                secrets.save()
              }
              delete current.adminKey
              return current
            }
            if ('adminKey' in current) {
              delete current.adminKey
              return current
            }
            return undefined
          },
        },
      ]
      const current = settings.load()
      const applied = Array.isArray(current.migrations) ? current.migrations : []
      // 旧版安装没有 migrations 数组，只有 schemaVersion：把它当作「该版本已由
      // legacy 路径应用过」的下界，避免升级后重跑一遍无害但会改变 changed 语义的迁移。
      const appliedVersions = new Set(applied.map(row => Number(row?.version)))
      const floor = Number.isInteger(current.schemaVersion) ? current.schemaVersion : 1
      if (applied.length === 0) appliedVersions.add(floor)
      const pending = migrations.filter(row => !appliedVersions.has(row.version)).sort((a, b) => a.version - b.version)
      if (pending.length === 0) return { changed: false, applied, schemaVersion: current.schemaVersion ?? 1 }

      // 备份：迁移写坏任何一个文件都能从 backup/ 恢复
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const backupDir = path.join(dir, 'backup', stamp)
      try {
        fs.mkdirSync(backupDir, { recursive: true })
        for (const file of ['settings.json', 'accounts.json', 'routes.json']) {
          try { fs.copyFileSync(path.join(dir, file), path.join(backupDir, file)) } catch {}
        }
      } catch {}

      const nextApplied = [...applied]
      let next = current
      let changed = false
      let appliedAny = false
      for (const migration of pending) {
        try {
          const result = migration.up(next)
          appliedAny = true
          if (result !== undefined) {
            next = result
            changed = true
          }
          nextApplied.push({ version: migration.version, name: migration.name, at: new Date().toISOString() })
          // 每应用一个就落盘：中途崩溃也不会把已应用的迁移弄丢
          settings.update(() => ({ ...next, migrations: nextApplied }))
        } catch (error) {
          return {
            changed,
            applied: nextApplied,
            schemaVersion: next.schemaVersion ?? 1,
            failed: { version: migration.version, name: migration.name, error: String(error?.message ?? error) },
            backupDir,
          }
        }
      }
      if (changed) settings.save()
      return { changed, appliedAny, applied: nextApplied, schemaVersion: next.schemaVersion ?? 1, backupDir }
    },
    dispose() {
      settings.dispose(); accounts.dispose(); routes.dispose(); secrets.dispose()
    },
  }
}

/** 43-char base64url key, same shape the harness gateway keys use. */
export function mintKey() {
  return crypto.randomBytes(32).toString('base64url')
}

/** Constant-time comparison that tolerates missing/short inputs. */
export function keyMatches(presented, expected) {
  if (typeof presented !== 'string' || typeof expected !== 'string') return false
  const a = Buffer.from(presented)
  const b = Buffer.from(expected)
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}
