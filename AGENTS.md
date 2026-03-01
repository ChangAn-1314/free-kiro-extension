# AGENTS.md - FreeKiro Extension
本文件为 AI 编码助手提供插件端上下文和开发约束。
## 项目概述
该项目是 Kiro 账号切换扩展，包含两条主链路：
- 激活链路：激活码验证、状态缓存、解绑
- 账号链路：服务端换号、验证、Token 刷新、SSO 写入（单账号模式）
## 构建与测试
```bash
pnpm install
pnpm run compile
pnpm run webpack:dev
pnpm run webpack
pnpm run test
```
## 代码结构
- `src/extension.ts`
  - 扩展入口，初始化 `ActivationManager` 与 `AccountManager`
  - 注册命令与 Webview Provider
- `src/activation/*`
  - 激活状态管理、版本检查、设备标识、缓存加密
- `src/accounts/*`
  - 账号存储（globalState 加密）、导入导出、验证、刷新、切换
- `src/webview/provider.ts`
  - Webview 消息路由与动作处理
## 关键接口约定（请保持一致）
- 激活校验：`POST /api/auth/verify`
  - 插件请求必须携带：`ide_type: 'kiro'`、`productType: 'free'`
- 激活状态检查：`POST /api/version/check`
- 激活解绑：`POST /api/auth/unbind`
- 服务端账号获取：`POST /api/account/get`
  - 请求使用激活码 + 设备信息
  - 返回需要兼容别名字段读取（`accessToken/token/aws_sso_access_token` 等）
## 当前行为约束
- 未激活时，Webview 中账号相关操作应被门控（只允许激活相关动作）
- 单账号模式：服务端换号会直接替换当前账号
- “从服务器获取账号”依赖激活状态中缓存的 `auth_code`
- 换号后必须执行当前账号校验，校验失败应返回失败而非静默成功
- Token 刷新策略支持 `IdC <-> social` 回退
- 刷新失败时写入过期 `expiresAt`，以触发 IDE 后续自动刷新
## 配置项
- `kiro-switcher.activationApiUrl`
  - 默认 `https://api.dev.keyss.top`
  - 同时用于激活 API 与服务器取号 API
## 开发注意事项
- 优先复用 `AccountManager` / `ActivationManager` 现有流程，不要在 Webview 直接实现业务逻辑。
- 若扩展后端字段，需同步更新：
  1) `src/accounts/manager.ts` 的标准化逻辑
  2) Webview 交互提示
  3) 文档（README + 本文件）
## 参考实现全路径（Kiro-auto-register）
以下链路用于排查“换号后 bearer invalid / social 401”时做行为对齐：
- 手动换号：
  - `renderer/AccountCard.handleSwitch` -> `preload.switchAccount` -> `main:switch-account`
  - `main:switch-account` 写本地 SSO 两类文件：
    - `~/.aws/sso/cache/kiro-auth-token.json`
    - `~/.aws/sso/cache/${clientIdHash}.json`（仅 IdC）
  - IPC 成功后才设置前端 activeAccount
- 启动同步：
  - `store.loadFromStorage` 会读取本地 `kiro-auth-token.json`，按 refreshToken 同步 activeAccount
  - 若本地账号不在 store，会自动导入再设为 active
- 刷新路由：
  - `refreshTokenByMethod` 仅按 `authMethod` 分流（social vs IdC）
  - 这是 401 `Bad credentials` 高频风险点，插件应加入 provider/凭证完整性纠偏
- 状态检查：
  - `check-account-status` 先用 accessToken 调 Kiro API，401 时再按路由刷新并重试
  - 成功后回传 `newCredentials` 给 renderer 合并保存
