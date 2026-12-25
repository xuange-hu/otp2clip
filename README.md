# otp2clip 📩→📋

[![CI](https://github.com/xuange-hu/otp2clip/actions/workflows/ci.yml/badge.svg)](https://github.com/xuange-hu/otp2clip/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg)](https://nodejs.org/)

> **把邮箱验证码自动复制到剪贴板。** 邮件一到，Ctrl+V 直接粘贴。
>
> *Auto-copy email verification codes (OTP) to your clipboard — works with QQ Mail, Gmail, 163, Outlook, iCloud and any IMAP server.*

无需打开任何邮箱网页或邮件客户端：本工具自己就是一个常驻后台的只读迷你邮件客户端，收到验证码邮件即提取码值并写入系统剪贴板。

```mermaid
flowchart LR
    A[发件方网站/App] -->|验证码邮件| B[(邮箱服务器<br/>IMAP)]
    B -->|IDLE 推送 / 轮询| C[otp2clip<br/>后台常驻]
    C --> D[提取引擎<br/>关键词锚定 + 打分兜底]
    D --> E[系统剪贴板]
    E --> F[任意输入框 Ctrl+V]
    D -.-> G[桌面通知 / last-code.txt]
```

## 特性

- **多邮箱**：QQ、163/126/yeah、新浪、搜狐、阿里、139/189、Gmail、Outlook、iCloud、Yahoo、AOL、Zoho、Fastmail、GMX、Mail.ru、Yandex、Proton（Bridge）、自建/企业/校园邮箱……23 个内置预设 + 任意 IMAP 兜底
- **多账号并行**：同时监听多个邮箱，谁先来码谁进剪贴板
- **实时**：IMAP IDLE 服务器推送（秒级）；不支持 IDLE 的服务器自动退化为轮询
- **关机补漏**：错过的验证码，开机连上即自动补抓
- **零上传**：凭证与邮件只在本机，无任何云端中转
- **最小权限**：默认只读（BODY.PEEK 语义），不标记已读、不删信、不发信
- **图形控制面板**：`otp2clip ui` 本地 Web 面板（暗色玻璃拟态）——账号向导、验证码历史、提取试玩、偏好设置、SSE 实时推送
- **跨平台**：Windows / macOS / Linux，一条命令装成开机自启
- **可扩展**：加一个服务商 = 加一条配置记录，欢迎 PR

## 快速开始

```bash
# 1. 安装（需要 Node.js ≥ 18）
npm install          # 国内网络可加 --registry=https://registry.npmmirror.com

# 2. 打开控制面板（推荐入口——向导里填账号即可，无需手改配置文件）
node bin/otp2clip.js ui

# 2b. 或手动配置（二选一）
cp config.example.json config.json   # 多账号用 config.json
cp .env.example .env                 # 单账号用 .env

# 3. 自测一下（不连邮箱，只验证提取和剪贴板）
node bin/otp2clip.js test "您的验证码是 882154，5 分钟内有效"

# 4. 体检
node bin/otp2clip.js doctor

# 5. 启动监听
node bin/otp2clip.js run

# 6. 装成开机自启（可选，推荐）
node bin/otp2clip.js install-service
```

最小配置示例（`.env`）：

```ini
OTP2CLIP_PROVIDER=qq
OTP2CLIP_USER=123456789@qq.com
OTP2CLIP_SECRET=你的QQ邮箱授权码
```

多账号用 `config.json`（见 `config.example.json`），支持 provider 预设、自定义 IMAP、OAuth2。

## 工作原理（为什么不需要打开邮箱？）

```
发件方 ──► 邮箱服务器 (imap.qq.com:993)
                    ▲
                    │ IMAP 长连接 + IDLE 推送（TLS 加密）
                    │
             otp2clip 后台守护（开机自启，隐藏运行）
                    │ 提取验证码（中英文模式 + 打分兜底）
                    ▼
             系统剪贴板 ──► 你按 Ctrl+V 粘贴
```

验证码邮件的路径是「发件方 → 邮件服务器 → 你的电脑」。手机要不要装 App、网页版开不开、Foxmail/Outlook 开不开，都与这条路径无关——otp2clip 直接连**邮件服务器**拉取。详见 [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md)。

推送是主路径、周期扫描是兜底：IDLE 推送到达通常 1~3 秒进剪贴板；万一服务器漏推 EXISTS（实测 QQ 对"同账号另一连接 APPEND"的信件就不推），最迟 `pollFallbackSeconds`（默认 60 秒）也会被补扫到。

## 三个常见问题

### 1. 登录权限是哪来的？要给工具我的密码吗？

**不要、也不需要给登录密码。** 各大邮箱都为"第三方客户端"提供了受限凭证，与登录密码分离、可随时吊销：

| 凭证类型 | 哪些邮箱 | 怎么拿 |
|---|---|---|
| **授权码 / 客户端授权码** | QQ、163/126/yeah、新浪等国内邮箱 | 网页版设置里开启 IMAP/SMTP 服务时生成，一串专用字符 |
| **应用专用密码 (App Password)** | Gmail、iCloud、Yahoo、AOL | 先开两步验证，在账户安全页生成 16 位专用密码 |
| **OAuth2 token** | Gmail、Outlook（微软已停用普通密码登录 IMAP） | 浏览器授权一次，工具持有可撤销的 token |
| **登录密码** | 自建 / 部分企业邮箱 | 按服务器要求，有些也提供"客户端专用密码" |

以 QQ 邮箱为例：设置 → 账户 → 开启 IMAP/SMTP 服务 → 手机发条短信 → 得到**授权码**。这个码只能收发邮件，不能登录你的 QQ、不能改密码，泄露了随时可以重新生成使其作废。**每一步点哪里**见 [docs/SETUP-GUIDE.md](docs/SETUP-GUIDE.md)（零基础走查式教程），权限模型与全部服务商速查见 [docs/PROVIDERS.md](docs/PROVIDERS.md)。

### 2. 支持哪些邮箱？能不能再多点？

内置 23 个预设（`otp2clip providers` 查看全表），没列到的任何标准 IMAP 邮箱用 `provider: custom` 填 host/port 即可——企业微信邮箱、Coremail、学校邮箱、公司 Exchange 网关都行。开源扩展方式：

- 加服务商预设：`src/providers.js` 加一条记录（host/端口/凭证类型/开通指引），提 PR
- 特殊提取格式：`config.json` 的 `extract.extraPatterns` 加自定义正则
- 认证方式：授权码 / 应用密码 / OAuth2 / 登录密码四种自由组合

### 3. 邮箱软件没打开，也能自动复制吗？

**能，这正是本工具存在的意义。** 你平时用的"邮箱软件"（网页版、Foxmail、手机 App）只是查看邮件的界面；收验证码这件事只需要有人去服务器把信取出来。otp2clip 就是这个"取信人"，它开机自动在后台运行（隐藏窗口/系统服务），与任何邮件客户端的开关无关。唯一前提是：**这台电脑开着机、有网络**。关机期间错过的验证码，开机后会自动补取。

## 命令

| 命令 | 作用 |
|---|---|
| `otp2clip run` | 启动监听（默认；配置未就绪时每 60s 自动重试） |
| `otp2clip get [--raw] [--no-copy] [--account <name>]` | 一次性取最近一个验证码并复制（`--raw` 只输出码，供脚本/CI；exit 3 = 窗口内无码） |
| `otp2clip watch [--timeout <s>] [--raw]` | **等待下一个新验证码到达**（E2E/自动化等待场景，默认 120s 超时） |
| `otp2clip messages [--limit <n>]` | 列出最近邮件的提取结果与置信度（排查"为什么没识别"） |
| `otp2clip history [--hours <n>] [--clear]` | 查看最近复制过的验证码留档（默认 72h，落盘加密）；`--clear` 清空留档 |
| `otp2clip stop [--force]` | **优雅停止后台守护**（哨兵文件通知进程退出；`--force` 才 `taskkill /T /F` 兜底） |
| `otp2clip rescan [--all] [--account <id>]` | **清掉去重账本重新扫**（补录 `extraPatterns` 后不用手改 `state.json`；`--all` 清时间窗内全部 UID） |
| `otp2clip test [文本]` | 测试提取 + 写剪贴板（显示置信度） |
| `otp2clip providers [key]` | 查看服务商预设与开通指引 |
| `otp2clip doctor [--login]` | 检查配置 / 密钥库 / 剪贴板 / IMAP 连通性；`--login` **真实登录验证**（保存/排障前推荐） |
| `otp2clip secret set\|list\|remove` | **加密保存凭证**（Win DPAPI / macOS Keychain / Linux 0600） |
| `otp2clip accounts import <f.csv>` | **CSV 批量导入账号**（表头 `provider,user,secret[,name]`） |
| `otp2clip accounts list` | 列出配置中的账号 |
| `otp2clip ingest [--port <n>]` | **短信桥接**：本机 HTTP 摄入口（127.0.0.1），手机转发器 POST 即进同管线 |
| `otp2clip tray` | 系统托盘（气泡提示 + 右键菜单，Windows） |
| `otp2clip hotkey install\|uninstall` | 全局热键 Ctrl+Alt+V 重贴最近验证码（Windows） |
| `otp2clip ui [--port <n>] [--no-open]` | **本地控制面板**（http://127.0.0.1:8765）——账号向导 / 历史 / 提取试玩 / 设置 / 实时推送 |
| `otp2clip install-service` | 安装开机自启（Win 启动项 / macOS launchd / Linux systemd） |
| `otp2clip uninstall-service` | 移除开机自启 |

## 配置项（config.json）

| 字段 | 默认 | 说明 |
|---|---|---|
| `accounts[]` | — | 账号数组：`provider`/`user`/`secret`（或 `oauth2`），可覆盖 `imap.host/port`、`proxy`、`allowInvalidCert` |
| `accounts[].secret` | — | 明文，或 `"sec:<name>"` 引用加密密钥库（推荐，配合 `otp2clip secret set`；`accounts import`/面板向导默认就走加密） |
| `accounts[].allowInvalidCert` | `false` | 该账号接受自签/不匹配证书（校园网、企业内网邮箱） |
| `allowInvalidCert` | `false` | 全局放宽证书校验（账号级优先）；放宽时日志会记 WARN |
| `clipboard` | `true` | 是否写剪贴板 |
| `notify` | `false` | 是否弹桌面通知 |
| `markSeen` | `false` | 是否把处理过的邮件标已读（默认不动邮箱；开启后命中未命中的都标） |
| `autoPaste` | `false` | **复制后自动向焦点窗口发 Ctrl+V**（opt-in，误粘贴风险自担） |
| `minConfidence` | `0` | 置信度门槛（如 `0.8`）：低于阈值的命中不投递 |
| `ingestToken` | — | 短信桥接口令（`otp2clip ingest` 的 POST 鉴权，`X-Otp2Clip-Token` 头） |
| `maxAgeHours` | `24` | 只处理该时间窗内到达的邮件（防旧邮件/旧验证码误复制） |
| `pollFallbackSeconds` | `60` | 兜底扫描间隔：无 IDLE 的服务器按此轮询；有 IDLE 时也按此周期补扫（服务器漏推 EXISTS 时不至于一直不取） |
| `proxy` | — | 全局代理 `socks5://host:port` / `http://host:port`（账号级 `accounts[].proxy` 覆盖） |
| `extract.extraPatterns` | `[]` | 自定义提取正则（优先级最高） |
| `extract.excludePatterns` | `[]` | 自定义排除正则 |
| `logFile` | `~/.otp2clip/otp2clip.log` | 日志路径 |

提取策略（v1.5.0 重写）：关键词锚定高精度正则（主题优先；中/英/日/韩/西/葡/俄/德/法/意/荷/土 12+ 语种）→ **形态闸**（`looksLikeCode`：必须含至少一个数字，纯字母单词一律出局）→ claimer 圈走 URL/IP/日期/金额/电话等"属于别的东西"的 token → 防误报词表（`tracking code`/`zip code`/`error code`/`promo code`/`payment code` 等，且能穿过关键词看到前置修饰词）→ 邻域打分兜底。额外支持**分段码**（`123 456` / `1234-5678`）与 Google 式「码在前、夹少量英文单词、关键词在后」的模板。每条命中带 `confidence` 置信度。回归集见 `test/extract.test.js` 与 `test/intl-templates.test.js`（18 个平台真实模板）。

**可选增强（v1.3）**：`autoPaste: true` 复制后自动向焦点窗口粘贴；`otp2clip hotkey install` 装全局热键 Ctrl+Alt+V 随时重贴最近码；`otp2clip tray` 托盘气泡提醒；`otp2clip ingest` 手机短信桥接——任意能发 HTTP 的短信转发器 POST 到 `127.0.0.1:8787`（`curl -X POST http://127.0.0.1:8787 -d '{"text":"【短信】您的验证码是 654321…"}'`）即与邮件验证码同管线处理。

与同类工具（OpenOTP / OTPeek / PhoneLinkCode / Nylas CLI / CodeInbox 等）的逐项对比与差距分析见 **[docs/COMPARISON.md](docs/COMPARISON.md)**。

## Android 手机版（android/）

手机上也能抄码：Android 原生应用，手机**直连 IMAP** 收验证码（不依赖电脑、不依赖微信），通知点按即复制到手机剪贴板。

- **架构**：`android/core` 纯 JVM 模块（自研最小 IMAP4rev1/TLS 客户端 + MIME 解析 + 提取引擎 Kotlin 移植）+ `android/app`（前台服务 IDLE 长连接、高优先级通知一键复制、开机自启、15 分钟保底轮询）
- **特性**：8 个服务商预设 + 自定义 IMAP；UIDVALIDITY 感知去重；时间窗补取（错过的码开机自动捡回）；提取引擎与桌面版同源（同一套正则与防误报词表）
- **构建**：`cd android && gradle :core:test :app:assembleDebug`（需 JDK 17 + Android SDK 35，产物 `app/build/outputs/apk/debug/app-debug.apk`）；或直接用 Android Studio 打开 `android/` 目录
- **开通授权码**：与桌面版同一套（[docs/SETUP-GUIDE.md](docs/SETUP-GUIDE.md)），App 内「账号设置」页也内置了每家的获取路径提示

## 隐私与安全

- 凭证默认加密：`otp2clip secret set` / 面板向导 / `accounts import` 都写进密钥库（Win DPAPI / macOS Keychain / Linux 0600），`config.json` 只留 `sec:<name>` 引用
- **留档也加密（v1.5.4）**：`history.jsonl` 的码值与主题、`last-code.txt` 都按 DPAPI 加密落盘，`otp2clip history` / `Ctrl+Alt+V` 在读取时解密；要退回明文可设 `OTP2CLIP_HISTORY_PLAINTEXT=1`
- 邮件正文仅在内存中解析，只落盘日志中的码值（可用 `logFile` 关掉）
- 默认只读：不标记已读、不删信、不发信、不转发
- **控制面板三道闸（v1.5.0）**：`Host` 必须是回环地址（挡 DNS rebinding）、写请求的 `Origin` 必须是面板自身（挡跨站写操作）、写请求必须是 `application/json`（挡浏览器"简单请求"绕过预检）。此前这三项只有注释、没有实现——任意网页都能用 `text/plain` 改写你的剪贴板或往配置里塞账号
- **短信桥接（8787）**：拒绝带非本机 `Origin` 的 POST，并校验 `Host` 只认回环；未配 `ingestToken` 时要求 `Content-Type: application/json`（文档型请求同样会触发预检），启动时打印 WARN。仍建议配 token，否则本机任意进程可灌入"验证码"
- 详见 [docs/SECURITY.md](docs/SECURITY.md)

## v1.6.0 变更（全库审计修复）

- **CSV 导入支持引号内换行**：`parseCsv` 换成状态机解析，`"line1\nline2"` 不再被物理行切断；CRLF 归一、引号转义按 RFC 处理（此前备注带换行的导出文件导入必挂）
- **提取引擎双端对齐**：JS 与 Kotlin 的关键词右边界、中文连接词 gap（`是`/`为` 是字母字符，旧 gap 走不过去）、`lautet`/`ist` 等连接词、分段码（`123-456` 拼接）、P4 拉丁填充句式、置信度档位（0.98/0.95/0.90/0.95）全部一致；Kotlin 补上缺的形态闸——纯字母 token 不再被当验证码（「Google verification code」曾把 Google 提进剪贴板）
- **stripHtml 实体解码**：`&quot;` / `&#39;` / `&#x27;` 按序解码（`code="123456"` 这类邮件此前提不出码）
- **无法解密的历史不再顶掉好码**：`history --raw` 遇到不可解密条目返回 exit 3 而不是把密文当码返回
- **锁与落盘**：`lock.js` 改用 `O_EXCL` 原子创建（修 TOCTOU 竞态）；`secrets.js` 的 `saveStore` 改 tmp+rename 原子写；`keychainSet` 不再先删后加（add 失败会把已有凭证一起毁掉）
- **watcher 细节**：`hooks.onUp` 移到首次成功补扫之后（连接失败不再重置退避 → 5 秒一次的重试风暴）；自动粘贴延迟 200/300ms 不一致修掉；fetch 循环先取 `uid` 再 continue，`inFlight` 不再泄漏
- **Android 侧**：通知 id 改持久化单调计数器（`code.hashCode()` 碰撞会静默顶掉新码通知）；渠道创建抽到 `Notif.ensureChannel`，轮询路径不再静默丢通知；账号配置变化自动重建 watcher（改密码后不再拿旧凭证连）；`BootReceiver` 补排 `PollWorker`；SetupActivity 自定义服务器不再错标成 qq；授权码改 Android Keystore AES-256-GCM 加密落盘；历史条目点按即复制；UID 账本进程内缓存
- **控制面板**：`72h 内验证码` 统计改用未过滤总量；筛选输入 300ms 防抖（此前每键一次请求）；「更多」chips 可收起；授权码输入加显示/隐藏切换；保存设置后立即刷新状态

## v1.5.4 变更

- **留档不再明文**：`history.jsonl`（码值+主题）与 `last-code.txt` 走 DPAPI 加密，读取时解密；批量解密只起一次 PowerShell，历史轮询不再每 2 秒开进程
- **凭据默认进密钥库**：`accounts import` 默认写 `sec:` 引用并把凭证加密入库（`--plaintext` 保留旧行为）；面板新建账号同样先入库再写引用——此前"选加密"反而不入库，下次登录必失败
- **面板按身份回填**：打码 secret 改按 `user` 走，删号/换序不会再串到别的账号；`/api/status` 的 `secretKind` 改看 `secretRef`，"密钥库凭证被误报明文"已修
- **优雅停止 / 重新扫描**：新增 `otp2clip stop`（哨兵文件，秒级生效、不被拉起脚本重启）与 `otp2clip rescan`（补了 `extraPatterns` 不用手删 `state.json`）；卸载期不再需要"杀 wscript"
- **自动粘贴不再盲粘**：`autoPaste` 执行前比对前台窗口句柄，窗口被切走就放弃并在日志说明原因；UIPI 拦截也会如实回报
- **异常退出策略收紧**：`uncaughtException` 不再无条件继续跑——60 秒内累计 3 次，或命中内存/磁盘/句柄类错误，直接退出交拉起脚本重启
- **拉起脚本识别退出码**：`wscript` 只在非 0 退出时重启，配好 `stop` 后不会自己回来
- **推送挂掉不再静默**：imapflow 的 IDLE 在 `maxIdleTime` 到期后是"库内部重启 IDLE"，不把控制权交回调用方；一旦服务器漏推 `EXISTS`（实测 QQ 对同账号另一连接 APPEND 进来的信就不推），主循环再也走不到抓取。现在按 `pollFallbackSeconds`（默认 60 秒）独立补扫，推送只当加速器
- **热键不再粘密文**：`Ctrl+Alt+V` 原先直接读 `history.jsonl` 末行，加密后会把 `enc:dpapi:...` 粘进输入框；改为调 `otp2clip history --raw` 解密取码
- **面板轮询提速**：`/api/status` 不再每次解密凭证（`resolveSecrets: false`），最新一条留档按 `ts` 缓存——本机实测单次 3.2s → 250ms
- **自签证书可放行**：`allowInvalidCert`（全局 + 账号级），校园/企业邮箱不再一律连不上
- **置信度真正分档**：内置模式置信度 0.98/0.95/0.90 分级，`minConfidence` 从此有粒度，不再是"命中一律 0.98"
- **SMTP 受限时的验收通道**：新增 `scripts/e2e-append.mjs`，用 IMAP APPEND 直接投信进 INBOX，顺带核对留档加密与解密回读

## v1.5.3 变更

- **macOS 上 `security` 调用没有超时**：钥匙串被锁或弹不出对话框时 `security` 会一直等，`execFileSync` 跟着挂死，CI 上表现为 job 永远 `in_progress`。四处调用全部加 5 秒超时——超时后按"钥匙串不可写"处理，降级到 0600 文件并 WARN

## v1.5.2 变更

- **复制失败不再只有一句"写入失败"**：`/api/copy` 现在返回 `reason`（`no-backend` / `write-failed`）和一句人能看懂的 `error`。装了 xclip 但 `DISPLAY` 指向死掉的 X server 时，xclip 会一直等到超时——这是无头服务器和 SSH 转发场景最常见的失败，之前面板只会干巴巴说"剪贴板写入失败"
- **剪贴板探测改为看会话**：`clipboardAvailable()` 之前只查二进制在不在，于是装着 xclip 却没有图形会话的机器被判成"可用"。现在 Linux 还要 `DISPLAY` 或 `WAYLAND_DISPLAY`，Windows 只看 `clip.exe`（不再把 `powershell.exe` 当成剪贴板后端）
- **CI 真红修掉**：`test/ui-security.test.js` 与 `test/ui.test.js` 原来断言复制必须成功，在 macOS / Linux runner 上必红。改为断言真实契约（`ok` 与 `via` 一致、失败必有 `reason`），并新增 `test/clipboard.test.js` 钉住"空内容不写"和三者自洽
- 单次写入超时 5s → 2s：面板是前台交互，不值得为一个挂死的 X 连接等五秒
- **macOS 首次写入凭证必定失败**：`keychainSet` 先 `security delete-generic-password` 再 `add`，条目本来不存在时 delete 退出码 44，被 `execFileSync` 当成致命错误抛出——而这正是"第一次存密码"的常态。现在删除失败一律忽略（`-U` 会让 add 自己覆盖），只有 add 失败才算失败；钥匙串整体不可用（ssh 会话、CI runner 未解锁的登录钥匙串）时退回 0600 文件并打 WARN，不再让工具瘫掉
- **Node 18/20 上 `npm test` 跑不起来**：`node --test "test/**/*.test.js"` 只有 Node 22+ 会展开 glob，旧版本把它当成一个不存在的路径，CI 直接 `Could not find`。改成 `scripts/test.mjs` 自己列文件再传给测试运行器，18/20/22 × 三平台全绿

## v1.5.0 变更

- **修掉"把单词当验证码"**：`Your Discord verification code is: 482913` 曾被取成 `Discord` 并标 98% 置信度，`Your one-time password is: 12345678` 被取成 `Your`。现在内置模式统一过形态闸（必须含数字）
- **补齐漏检句式**：Apple 的 `Code is: 482913`（裸 code）、`482913 是您的登录验证码`（主题式）、`123 456` / `1234-5678`（分段码）、`G-482913 is your Google verification code`（码前置模板）、德语 `lautet` / 法语 `est` 连接词
- **控制面板来源校验**：Host / Origin / Content-Type 三道闸，附回归测试
- **守护脚本自寻址 node**：不再把 `versions\<ver>\node.exe` 写死，WorkBuddy/Node 升级不会再让开机自启失效；连续快速失败 10 次后改为 60 秒退避
- **doctor 探测超时 6s → 15s**：国内网络首次 TLS 握手常超 6 秒，旧值会误报"IMAP 不可达"
- **2 小时会话上限的断开降为 INFO**：QQ 等服务端到点必断，之前刷 WARN 容易误判故障

## 反馈与讨论

**用起来遇到问题、想要新功能，都欢迎提：**

- **Bug / 功能请求**：到 [GitHub Issues](https://github.com/xuange-hu/otp2clip/issues) 提交（已备好模板，填复现步骤与环境信息即可）
- **使用交流 / 邮箱适配需求**：[GitHub Discussions](https://github.com/xuange-hu/otp2clip/discussions)

国内邮箱（QQ/163/126 等）的授权码或 IDLE 策略有变动时，在 Discussions 里贴服务商公告链接，我们会尽快适配。

## 贡献

欢迎 PR：新增邮箱预设、提取规则、平台适配。加预设只需改 `src/providers.js` 一处；提交前跑 `npm test`。

真实链路自测（会往自己邮箱投一封验证码邮件）：
- `node scripts/e2e-live.mjs --template zh|en` —— 走 SMTP 自投，验证「投递 → 提取 → 剪贴板」
- `node scripts/e2e-append.mjs --template zh|en` —— 用 IMAP APPEND 直接投进 INBOX，顺带核对「留档是否加密 + `otp2clip history` 能否解密回读」；SMTP 被服务商限流/关闭时用这个

## License

[MIT](LICENSE)
