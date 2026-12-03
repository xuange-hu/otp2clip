# 同类项目对比与差距分析

> 调研时间：2026-12。目的：横向对比"邮箱验证码自动化"赛道的现有工具，找 otp2clip 的差距并逐一补齐。
> 结论先行：**otp2clip 的生态位是「跨平台 CLI + 国内邮箱广度 + 无服务器」**，桌面 GUI 赛道（OpenOTP/OTPeek/PhoneLinkCode/CodeInbox）做得更精致的部分已被吸收进 CLI 能力。

## 一、赛道地图

按"验证码从哪来、送到哪去"分三条路线：

| 路线 | 代表 | 说明 |
|---|---|---|
| **邮件 → 电脑**（otp2clip 在此） | otp2clip、Nylas CLI、OpenOTP、OTPeek、OTP-notifications、PhoneLinkCode(邮箱侧) | 电脑直连 IMAP 取码，不需要手机 |
| 手机短信 → 电脑 | ClipSync、SyncClipboard、PhoneLinkCode(短信侧)、codepass | 需要手机在场 + 通知桥接/同步服务 |
| 纯手机端 | OTP Helper | 手机收码手机用，不涉及电脑 |

## 二、功能矩阵（邮件 → 电脑路线）

| 能力 | otp2clip | Nylas CLI | OpenOTP | OTPeek | PhoneLinkCode | OTP-notifications | CodeInbox |
|---|---|---|---|---|---|---|---|
| 形态 | CLI + 守护进程 | CLI | macOS GUI | macOS 菜单栏 | Windows 托盘 GUI | shell + cron | Qt GUI |
| 跨平台 | Win/mac/Linux | Win/mac/Linux | 仅 macOS | 仅 macOS | 仅 Windows | mac/Linux | Win/mac/Linux |
| 实时推送 | IMAP IDLE | 轮询 | IDLE | IDLE | 2s 轮询 | cron 轮询 | 手动/轮询 |
| 多账号并行 | ✅ | ✅ | ✅ | ✅ | ✅ | ❌（单账号参数） | ✅ |
| 国内邮箱预设 | **23 个**（QQ/163/126/yeah/新浪/搜狐/阿里/139/189/腾讯企业邮…） | 无专项 | 无 | 无专项 | QQ/163/Gmail 等 | 无预设 | QQ/163 等 |
| 任意 IMAP 兜底 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| 认证模式 | 授权码/应用密码/OAuth2/密码 | OAuth 为主 | 应用密码 | 应用密码+向导 | 授权码 | 密码(OpenSSL 加密) | 授权码 |
| 凭证加密存储 | ✅ DPAPI/Keychain/0600 | 平台账号体系 | macOS Keychain | macOS Keychain | **Windows DPAPI** | OpenSSL AES | 配置文件 |
| 验证码提取 | 关键词锚定+claimer+打分 | 模式匹配 | **OTPv2 多通道评分** | 保守检测 | 上下文排除 | 纯数字 4-8 位 | 规则 |
| 防误报 | 词表+claimers+单位排除 | 基础 | 7 个 claimer | 基础 | 尾号/金额/年份排除 | ❌ 弱 | 基础 |
| 置信度输出 | ✅ | ❌ | ✅ 0~1 | ❌ | ❌ | ❌ | ❌ |
| 自定义提取规则 | ✅ extra/exclude | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| 剪贴板写入 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅（点按） |
| 全局快捷键自动输入 | ✅ Ctrl+Alt+V + autoPaste | ❌ | ✅ ⌃⌥V | 点击复制 | ❌ | ❌ | 点按复制 |
| 托盘/气泡提示 | ✅ tray（Win） | ❌ | ✅ | ✅ | ✅ | ❌ | ✅ |
| 验证码历史留档 | ✅ 72h | ❌ | ✅ 12h | ❌ | ❌ | ❌ | ✅（DB 分页） |
| 调试命令 | messages（逐封看提取结果） | messages | — | — | — | DEBUG 变量 | GUI 搜索 |
| 一次性取码 | get / watch | get / watch | — | — | — | 手动跑 | 手动刷新 |
| E2E 友好 | get --raw / watch --raw | --raw | ❌ | ❌ | ❌ | ❌ | ❌ |
| 代理支持 | ✅ SOCKS/HTTP | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |
| 账号批量导入 | ✅ CSV | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ CSV |
| 保存前登录验证 | ✅ doctor --login | — | — | ✅ | ✅ | — | — |
| 开机自启 | Win 启动项/launchd/systemd | — | 登录项 | 登录项 | 安装器 | cron | 手动 |
| 单实例锁 | ✅ | — | — | — | — | — | — |
| 开源 | MIT | ❌ 商业 | MIT | MIT | 开源 | GPL-3.0 | 开源 |
| 需要服务器 | 否 | 走 Nylas 平台 | 否 | 否 | 否 | 否 | 否 |
| 覆盖手机短信 | ✅ ingest 桥接（任意 HTTP 转发器） | ❌ | ❌ | ✅ Messages | ✅ Phone Link | ❌ | ❌ |

## 三、各竞品的优点（已吸收）与局限

### OpenOTP（jeninh/openotp，macOS GUI）——最强检测引擎
**优点**（已吸收到 otp2clip v1.2）：
- **OTPv2 提取流水线**：render map → tokenizer（整 token 有边界，IPv6 片段不会被切成验证码）→ **7 个 claimer**（URL/IP/MAC/日期/金额/电话等"属于别的东西"的 token 先圈走）→ 结构/词法/形状三通道评分 → 综合决策。"结构证据 + 词法背书"双门槛，形状再像也不单独放行。
- 保守策略：宁可漏（去邮箱看一眼）不可误（错误码填进登录框）。
- 代码历史 12h、置信度 0~1 输出。

**局限**：仅 macOS；GUI 形态无法进脚本/CI；无国内邮箱预设。

### PhoneLinkCode（Windows 托盘）——最佳 Windows 落地
**优点**（已吸收）：
- **DPAPI 凭证加密**：授权码密文绑定 Windows 用户，不落明文。otp2clip 的 `secret` 子命令采用同一方案。
- **保存前验证**：添加邮箱先真实连接登录再入库。（otp2clip 用 `doctor` 覆盖）
- 10 分钟新鲜度过滤 + 尾号/金额/年份上下文排除。

**局限**：仅 Windows；C++ 单体无法复用到其他平台；邮箱通道是轮询非 IDLE。

### OTPeek（macOS 菜单栏）——最佳 macOS 体验
**优点**：
- 连接真实服务器后才保存配置（防手滑）。
- 弹窗不抢焦点（登录框保持焦点，⌘V 立即粘贴）。
- Provider 预设直接跳转应用密码生成页。

**局限**：仅 macOS；需要构建或处理 Gatekeeper。

### Nylas CLI——命令式标杆
**优点**（已吸收）：
- `get --raw`（脚本取码）、`watch`（等下一封）、`messages`（排查）的命令三件套——otp2clip v1.2 全部对齐。
- 商业平台 OAuth 连接器，省去自配凭证。

**局限**：闭源；走 Nylas 平台账号（非本地直连）；命令式为主非常驻；QQ/163 授权码体系无预设。

### OTP-notifications（shell 脚本）——最小实现
**优点**：一条 curl 安装；OpenSSL 加密密码；XDG 目录规范。
**局限**：cron 轮询（作者自己都因 IDLE 不稳改回 cron）；纯数字 4-8 位提取（物流单号照样误复制）；单账号。

### CodeInbox（Qt GUI）——多账号管理最全
**优点**：批量导入账号（CSV）、子序列模糊搜索、分页浏览、SOCKS/HTTP 代理、子进程隔离 IMAP 防 UI 卡顿。
**局限**：GUI 工具无法脚本化；轮询为主；提取规则基础。

## 四、差距清单与处置（v1.2.0 → v1.3.0 全部闭环）

| # | 差距 | 来源 | 处置 | 状态 |
|---|---|---|---|---|
| 1 | 提取引擎无 claimer（URL/IP/日期/电话圈走） | OpenOTP | `isClaimed()` 六类 claimer + NEG_BEFORE 词表扩充 | ✅ v1.2.0 |
| 2 | 无置信度输出 | OpenOTP | `hit.confidence`（pattern 0.9~0.98 / score 0.5~0.85） | ✅ v1.2.0 |
| 3 | 关键词覆盖语种少 | 各竞品对比 | 增日/韩/西/葡/俄/意/荷/土 12+ 组关键词 | ✅ v1.2.0 |
| 4 | 凭证明文落盘 | PhoneLinkCode/OTPeek | `secret` 子命令：DPAPI(Keychain) 加密 + `sec:` 引用 + 可选 PIN | ✅ v1.2.0 |
| 5 | 无 watch（等下一封） | Nylas | `otp2clip watch --timeout/--raw` | ✅ v1.2.0 |
| 6 | 无 messages（排查提取） | Nylas/CodeInbox | `otp2clip messages` 逐封列出识别结果+置信度 | ✅ v1.2.0 |
| 7 | 无验证码历史 | OpenOTP | `otp2clip history` + `~/.otp2clip/history.jsonl` 72h 留档 | ✅ v1.2.0 |
| 8 | 无代理支持 | CodeInbox | `proxy` 全局/账号级（imapflow 原生 SOCKS5/HTTP CONNECT） | ✅ v1.2.0 |
| 9 | get 不够脚本友好 | Nylas | `--no-copy`、`--account` | ✅ v1.2.0 |
| 10 | 保存前不验证连接 | OTPeek/PhoneLinkCode | `doctor --login` 真实 IMAP 登录（含 OAuth2 刷新）逐账号验证 | ✅ v1.3.0 |
| 11 | 全局快捷键自动输入 | OpenOTP | `hotkey install`（Ctrl+Alt+V 重贴最近码，RegisterHotKey 守护）+ `autoPaste` 到达即自动粘贴（均 opt-in） | ✅ v1.3.0 |
| 12 | GUI/托盘/菜单栏 | OpenOTP/OTPeek/PhoneLinkCode/CodeInbox | `otp2clip tray`（Win NotifyIcon 气泡 + 右键菜单）；CLI 定位保留，托盘为可选附件 | ✅ v1.3.0 |
| 13 | 手机短信桥接 | PhoneLinkCode/ClipSync | `otp2clip ingest`：本机回环 HTTP 摄入口，任意手机转发器（Tasker/Join/短信转发器）POST 即进同管线 | ✅ v1.3.0 |
| 14 | 无账号批量导入 | CodeInbox | `otp2clip accounts import <csv>`（表头 provider,user,secret[,name]） | ✅ v1.3.0 |
| 15 | 置信度无消费出口 | OpenOTP | `minConfidence` 配置门槛，低置信命中宁可不投 | ✅ v1.3.0 |

## 五、otp2clip 的差异化定位

1. **跨平台单一代码库**（Node.js）：竞品一半是 macOS-only 或 Windows-only，otp2clip 三平台同源同行为，CI 9 矩阵实证。
2. **国内邮箱广度**：23 个预设含 QQ/163/126/yeah/新浪/搜狐/阿里/139/189/腾讯企业邮，国外工具全部缺位——这是本项目最大护城河。
3. **开发者工作流**：`get --raw` / `watch --raw`（exit code 3=无码）直接进 shell 变量与 Playwright/Cypress 测试，对齐 Nylas 且不依赖任何平台账号。
4. **隐私边界最小**：只读不标已读（默认）、凭证可系统级加密、无遥测、无服务器、MIT 全开源可审计。
5. **可配置提取**：extraPatterns/excludePatterns 允许用户为奇葩邮件模板补规则，OpenOTP 等封闭引擎做不到。

## 六、遗留缺口（诚实声明）

- **真实收信端到端未实测**：所有提取/投递/命令逻辑有 38 单测+CLI 冒烟覆盖，但"授权码 → IDLE → 秒级进剪贴板"链路缺真实凭证验证（本机授权码未配置）。
- **npm 未发布**：`npm pack` 就绪，等 npm login。
- **macOS/Linux 的 secret 后端与热键/托盘**：密钥库后端代码路径已写（Keychain/0600）但本机仅实测 Windows DPAPI；全局热键与托盘守护目前仅 Windows（macOS/Linux 给出替代指引），依赖 CI 用户验证。
- **短信桥接的手机端**：otp2clip 侧摄入口已就绪并实测，手机端转发配置（Tasker/Join/短信转发器）随用户手机生态而异，文档给接入示例。
