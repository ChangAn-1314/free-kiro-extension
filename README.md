# FreeKiro Extension
Kiro IDE 账号切换扩展（VS Code Extension 形态），当前为**单账号模式**：仅保留“从服务器换号并替换当前账号”链路。
## 功能概览
- 激活能力
  - 调用后端 `/api/auth/verify` 激活
  - 调用后端 `/api/version/check` 同步激活状态
  - 调用后端 `/api/auth/unbind` 解绑
  - 激活请求固定携带 `ide_type=kiro`、`productType=free`
- 账号能力（单账号）
  - 从服务器取号并替换当前账号（`POST /api/account/get`）
  - 换号后写入本地 SSO 缓存（`kiro-auth-token.json` 与 IdC 注册文件）
  - 自动检查当前账号状态（封禁/过期/可用）
  - Token 刷新支持 `IdC <-> social` 回退策略
## 技术栈
- TypeScript 5
- VS Code Extension API
- Webview（侧边栏账号管理面板）
- Node `http/https` 请求后端 API
## 快速开始
```bash
pnpm install
pnpm run compile
```
开发构建（便于调试）：
```bash
pnpm run webpack:dev
```
生产打包：
```bash
pnpm run webpack
pnpm run package
```
## 关键配置
扩展配置命名空间：`kiro-switcher`
- `kiro-switcher.activationApiUrl`
  - 默认：`https://api.dev.keyss.top`
  - 用途：激活与服务器取号 API 基地址
## 主要命令
- `kiro-switcher.openPanel`：打开账号管理面板
## 与后端对接约定
- 激活：
  - `POST /api/auth/verify`
  - 请求核心字段：`auth_code`、`device_info`、`ide_type=kiro`、`productType=free`
- 服务端取号：
  - `POST /api/account/get`
  - 请求核心字段：`auth_code`、`ide_type=kiro`、`device_info`
  - 返回字段兼容读取：`accessToken/token/aws_sso_access_token`、`refreshToken/aws_sso_refresh_token`、`clientId/aws_sso_client_id` 等
## 目录结构
```text
src/
  extension.ts              # 扩展入口，注册命令和 Webview
  activation/               # 激活状态、缓存、设备标识
  accounts/                 # 单账号存储、换号、验证、刷新、SSO 写入
  webview/                  # 面板消息分发与 UI 交互
  config/                   # 常量、版本、代理配置
  utils/                    # 加解密等工具
media/
  webview.js                # Webview 侧脚本
tests/
  ...                       # jest 测试
```
## 调试与排障
- 如果面板提示未激活：
  1) 检查 `kiro-switcher.activationApiUrl` 是否可访问
  2) 确认激活码可用于 `kiro/free` 组合
- 如果“换号成功但 Kiro 使用量报 bearer token invalid”：
  1) 检查后端返回账号的 `authMethod/provider/clientId/clientSecret` 是否完整
  2) 检查插件日志中是否出现刷新失败与回退信息
  3) 插件会在刷新失败时写入过期时间以触发 IDE 自动刷新，重启 Kiro 后再验证
## 参考实现对照（Kiro-auto-register）
用于对齐 `free-kiro-extension` 与 `Kiro-auto-register` 的换号行为，避免“切换后 bearer invalid / social 401”。
- 手动换号主链路（auto-register）
  - 入口：`AccountCard.handleSwitch`（先校验凭证，再调用 `window.api.switchAccount`）
  - IPC：`preload/index.ts` -> `ipcRenderer.invoke('switch-account', credentials)`
  - 主进程落盘：`main/index.ts` 的 `switch-account`
    - 写入 `~/.aws/sso/cache/kiro-auth-token.json`
    - IdC 账号再写 `~/.aws/sso/cache/${clientIdHash}.json`
  - 成功后才 `setActiveAccount`
- 自动换号链路（auto-register）
  - 定时器触发 `checkAndAutoSwitch`
  - 先 `checkAccountStatus` 拉最新余额，再选下一个账号
  - 当前实现顺序为：先 `setActiveAccount`，再 `window.api.switchAccount`
- 刷新路由判定（auto-register）
  - `authMethod === 'social'` -> `https://prod.us-east-1.auth.desktop.kiro.dev/refreshToken`
  - 否则 -> `https://oidc.${region}.amazonaws.com/token`
- 对插件实现的对齐建议
  1) 刷新路由不可仅信任 `authMethod`，需结合 `provider/clientId/clientSecret` 做纠偏
  2) 换号前后统一做一次有效性校验（至少 `GetUserUsageAndLimits` 可用）
  3) 若刷新失败，应明确标记过期并触发后续自动恢复路径，而不是保留“看似成功”的活跃态
