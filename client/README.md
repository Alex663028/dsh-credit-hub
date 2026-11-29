# client/ — 浏览器半身源码片段

`client.js` 是**构建产物**，不要直接编辑。源码按页面拆在这里，`node tools/build-client.mjs`
按文件名顺序**原样拼接**（不做任何转换）成根目录的 `client.js`。

```powershell
node tools/build-client.mjs          # 重新生成 client.js
node tools/build-client.mjs --check  # 只校验是否一致（CI 用它）
```

## 为什么是拼接而不是打包器

宿主 `dsh-client-modules` 要求每插件只有**一个** `exports["./client"]` 入口
（懒加载 / combo / HMR / revision 全围绕单入口设计），所以发布产物必须是单文件。
拆分是为了**维护**：1700 行单文件里改一个页面要满文件找位置，diff 噪声大，
多人改不同页面必冲突。原样拼接的好处是产物与手写单文件完全等价——没有
sourcemap、作用域包装、tree-shaking 这些会引入新故障面的东西。

一致性由两道检查守护：

- `test/client-apply.mjs` — 拼接结果必须与 `client.js` 逐字节相同（改了产物没改片段 → 红）
- `test/release-check.mjs` — 同上，且 `package.files` 必须包含 `client/`

## 片段顺序

文件名前缀决定顺序，新增页面请选未占用的编号。

| 片段 | 内容 |
|---|---|
| `00-register-header.js` | IIFE 包装：作用域隔离 + 幂等标记 + ModuleLoader 有限重试，`factory(require)` 开头 |
| `01-i18n.js` | 中英文案字典 `DICT` 与 `t()` |
| `02-atoms.js` | 基础组件：`Card` / `Btn` / `Row` / `Toggle` / `Input` / `Badge` 等 + `api()` |
| `03-channel-rpc.js` | 渠道包 RPC 通道（`connection.rpc.call('/api','channel-pack',…)`，与 ofm 同款端点） |
| `04-onboarding.js` | 首次进入的三步引导 |
| `05-overview.js` | 总览页 |
| `06-workbuddy-card.js` | WorkBuddy 原生渠道卡（登录、轮询、账号列表、积分） |
| `07-pack-card.js` | 渠道包卡片（RPC 驱动：Raccoon/Qoder/ZCode/MiniMax/TRAE…） |
| `08-bridge-toggle.js` | 桥接渠道模型开关（宿主已注册 provider） |
| `09-upstreams.js` | API 中转页（预设卡 + 自填上游） |
| `10-combos.js` | 降级链编辑 |
| `11-gateway.js` | 网关页（Key、配方复制、端口） |
| `12-logs.js` | 日志页 |
| `13-settings-shell.js` | 页面壳：tab 切换、`SettingsPage`、样式表 |
| `14-slot-register.js` | 槽位注册：`settings.section` / `plugins.bundle.config` / `plugins.item`，然后 `apply` / `inject` 导出 |

## 加一个新页面

1. 新建 `client/15-<name>.js`（编号取下一个空位），内容是一个函数组件
2. 在 `13-settings-shell.js` 的 `tabs` 数组加一行，并在页面分发里挂上组件
3. `01-i18n.js` 补文案 key
4. `node tools/build-client.mjs` 重新生成产物
5. `node test/client-apply.mjs && node test/render-smoke.mjs`

改完源码后**不要**再手动碰 `client.js`——下次构建会覆盖它。
