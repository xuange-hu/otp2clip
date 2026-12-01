# 权限模型与各邮箱开通指南

## 一、权限从哪来？（核心答案）

otp2clip **从不索取、从不存储你的登录密码**。各大邮箱厂商早就为"第三方客户端"设计了受限凭证——
你拿到的是一把**只能收发邮件的副钥匙**，而不是大门主钥匙：

| 凭证类型 | 本质 | 能做什么 | 不能做什么 | 吊销方式 |
|---|---|---|---|---|
| **授权码**（QQ / 163 / 126 / 新浪） | 网页设置里生成的专用字符串，代替密码填进 IMAP | 仅 POP3/IMAP/SMTP 收发信 | 登录网页、改密码、动钱包 | 设置里关闭服务或重新生成，旧码立刻作废 |
| **应用专用密码**（Gmail / iCloud / Yahoo） | 两步验证账号下生成的 16 位随机密码 | 仅邮件协议访问 | 绕过两步验证登录账号 | 账户安全页一键撤销 |
| **OAuth2 token**（Gmail / Outlook） | 浏览器授权后签发的可过期令牌 | 仅授权时勾选的范围（如只读邮件） | 任何未授权操作 | Google/微软账户的"第三方访问"里随时解除授权 |
| **登录密码**（自建/企业邮箱） | 账号原密码，仅在服务器只支持此时使用 | 取决于服务器 | — | 改密码 |

三个关键点：

1. **厂商强制这么做**：Gmail 自 2025-03-14 起彻底停用普通密码登录 IMAP/SMTP（"低安全性应用"通道关闭），
   Outlook/Hotmail 同样只接受 OAuth2（Modern Auth）。也就是说，现在正规的第三方邮件工具**必须**走这套受限凭证体系。
2. **可撤销**：任何一把副钥匙单独作废，不影响主密码、不影响手机登录。
3. **协议级最小面**：IMAP 是收信协议，授权码没有"改设置/删邮件/发邮件"之外的管理能力——
   而 otp2clip 连收信都是只读（BODY.PEEK，不标已读不删信）。

## 二、各邮箱开通速查

### QQ 邮箱（授权码）

1. 登录 [QQ 邮箱网页版](https://mail.qq.com) → 右上角 **设置** → **账户**
2. 找到「POP3/IMAP/SMTP/Exchange/CardDAV/CalDAV 服务」
3. 开启 **IMAP/SMTP 服务** → 按提示用绑定手机发一条短信
4. 页面生成一串 **授权码**（只显示一次，存好）
5. 填进配置：`provider: "qq"`, `secret: "<授权码>"`
- 官方说明: https://service.mail.qq.com/detail/0/74

### 网易 163 / 126 / yeah（客户端授权码）

1. 网页版 → **设置** → **POP3/SMTP/IMAP**
2. 开启 **IMAP 服务**，短信验证
3. 生成 **客户端授权码**（≠ 登录密码）
4. `provider: "163"`（或 `126` / `yeah`）, `secret: "<客户端授权码>"`

> 网易系邮箱对 IMAP 客户端有并发/频率限制，otp2clip 单连接设计对它友好。

### Gmail（应用专用密码 或 OAuth2）

**路线 A：应用专用密码（简单，推荐个人用）**

1. [Google 账号 → 安全](https://myaccount.google.com/security) → 开启 **两步验证**（前提）
2. 搜索「**应用专用密码**」（App passwords）→ 生成 16 位密码（形如 `abcd efgh ijkl mnop`，填配置时去掉空格）
3. `provider: "gmail"`, `secret: "<16位App Password>"`

注意：2025-03-14 起普通密码已完全不可用于 IMAP；App Password 仍可用但**并非所有账号都能生成**
（仅硬件密钥、高级保护计划、组织管理员禁用时会看不到入口）。改主密码会作废所有 App Password。

**路线 B：OAuth2（正规军，适合长期挂机）**

1. [Google Cloud Console](https://console.cloud.google.com/) 建项目 → 启用任意 API 无需
2. 「凭据」→ 创建 **OAuth 客户端 ID** → 类型选 **桌面应用**（Desktop app）
3. 同意屏幕填好；个人自用可不发布（Testing 状态 refresh token 7 天过期，自用建议发布到"生产"）
4. 走一次授权码流程拿 `refresh_token`（可用任意现成脚本/工具，scope 必须是 `https://mail.google.com/`）
5. 配置：
```json
{
  "provider": "gmail", "user": "me@gmail.com",
  "oauth2": { "refreshToken": "...", "clientId": "...", "clientSecret": "..." }
}
```
otp2clip 会在连接时自动用 refresh token 换 access token 并续期。

### Outlook / Hotmail（OAuth2，微软已停用密码方式）

微软已全面停用 IMAP/POP/SMTP 的基本认证（Basic Auth），**主密码直接填是登不上的**：

1. 首选：用支持 Modern Auth 的流程拿 token（同 Gmail 路线 B，在 [Azure 门户](https://portal.azure.com/) 注册"移动和桌面应用"，
   redirect URI 填 `http://localhost`，scope 用 `https://outlook.office365.com/IMAP.AccessAsUser.All offline_access`）
2. 或者：账户安全 → 高级安全选项 → 试试 **应用专用密码**（部分账号有此入口，微软在逐步收紧）
3. 配置：`provider: "outlook"` + `oauth2: {...}`，或 `secret`（有 App Password 时）
4. 别忘了网页版 设置 → 邮件 → 转发和 IMAP → 打开「允许设备和应用使用 IMAP」

### iCloud（应用专用密码）

1. [appleid.apple.com](https://appleid.apple.com) → 登录与安全 → **App 专用密码**（需开双重认证）
2. 生成后 `provider: "icloud"`, `secret: "<App密码>"`

### Yahoo / AOL（应用专用密码）

账户安全 → 生成应用专用密码（需开两步验证）→ `provider: "yahoo"` / `"aol"`

### 139 / 189 / 新浪 / 搜狐 / 阿里 等国内邮箱

统一套路：网页版设置里找 **POP3/SMTP/IMAP 开关** → 开启 → 按提示生成 **授权码/客户端专用密码**
（个别邮箱允许直接用登录密码）。`otp2clip providers <key>` 看每一家的速查指引。

### 自建 / 企业 / 校园邮箱（provider: custom）

一切标准 IMAP 服务器通吃（Coremail、企业微信邮箱、学校邮箱、Exchange 网关……）：

```json
{
  "provider": "custom",
  "user": "me@company.com",
  "secret": "按服务器要求",
  "imap": { "host": "imap.company.com", "port": 993, "secure": true }
}
```

## 三、多账号

`config.json` 的 `accounts` 数组随便加，全部并行监听：

```json
{
  "accounts": [
    { "provider": "qq",    "user": "123@qq.com",   "secret": "授权码" },
    { "provider": "gmail", "user": "me@gmail.com", "secret": "AppPassword" },
    { "provider": "custom","user": "me@edu.cn",    "secret": "密码",
      "imap": { "host": "imap.edu.cn", "port": 993, "secure": true } }
  ]
}
```

## 四、如何贡献一个新服务商？

1. 在 `src/providers.js` 的 `PROVIDERS` 里加一条：
```js
  'example': {
    name: 'Example 邮箱',
    domains: ['example.com'],          // 自动识别 @example.com
    imap: { host: 'imap.example.com', port: 993, secure: true },
    auth: 'authcode',                  // authcode | apppassword | oauth2 | password
    secretName: '授权码',
    howto: '网页版 → 设置 → …开启 IMAP 并生成授权码',
    docs: 'https://…',
  },
```
2. `node bin/otp2clip.js providers example` 自检
3. `npm test` 通过后提 PR

提取规则有特例？在 `config.json` 的 `extract.extraPatterns` 加正则即可（也欢迎直接 PR 进 `src/extract.js` 的默认规则）。
