# 安全与隐私

## 设计承诺

1. **凭证只存本地**：`config.json` / `.env` 留在你自己机器上（已在 `.gitignore`），没有任何上传、遥测、统计。
2. **不碰登录密码**：只使用授权码 / 应用专用密码 / OAuth2 token 等受限凭证（见 docs/PROVIDERS.md）。
3. **默认只读**：用 BODY.PEEK 语义拉取邮件——不标记已读、不删信、不改文件夹、不发信。
   `markSeen: true` 可显式打开"标已读"，默认关闭。
4. **最小落盘**：内存中解析邮件正文；仅验证码值写入日志（`~/.otp2clip/otp2clip.log`）与
   加密留档（`~/.otp2clip/history.jsonl`、`~/.otp2clip/last-code.txt`），正文不落盘。
   v1.5.1 起这两份留档默认 DPAPI 加密（`enc:` 前缀），`otp2clip history` 读取时解密；
   设 `OTP2CLIP_HISTORY_PLAINTEXT=1` 才回到明文。
5. **无网络中转**：只与你的邮箱 IMAP 服务器建立 TLS 连接，不连任何第三方服务器。
6. **凭证默认进密钥库**：`accounts import`、面板向导、`secret set` 都写 `sec:` 引用，
   `config.json` 里不再出现可用凭证。

## 迁移说明（v1.5.0 → v1.5.1）

- **旧的明文留档不会自动重写**：`history.jsonl` 里 v1.5.1 之前写入的行仍是明文码值，读取端两种格式都认。
  想彻底清掉历史明文，执行 `otp2clip history --clear`（清空整个留档）。
- **旧的明文凭证**：`config.json` 里仍是明文 `secret` 的账号继续可用，但建议迁到密钥库：
  `otp2clip secret set <name> <值>` 后把 `secret` 改成 `sec:<name>`（面板 `/api/account` 新建账号已默认加密）。
  迁移前会自动留 `config.json.bak-<时间戳>` 备份。

## 你需要做的

- **保护配置文件**：Windows 右键属性可限制读取；macOS/Linux 执行 `chmod 600 config.json .env`
- **按需吊销**：换机器 / 怀疑泄露时，去邮箱设置里把授权码/应用密码作废重生成，或解除 OAuth 授权
- **锁屏**：剪贴板内容任何本机进程可读，离开电脑记得锁屏（验证码本身也是短时效的）

## 本地 HTTP 面（v1.5.0 起）

控制面板（`127.0.0.1:8765`）和短信桥接（`127.0.0.1:8787`）虽然只绑回环，但**浏览器里的任意网页同样能访问回环地址**。旧版这里只有注释、没有实现，实测一个 `text/plain` 的跨站 POST 就能改写你的剪贴板。现在：

| 闸门 | 规则 | 挡住的攻击 |
|---|---|---|
| Host | 必须是 `127.0.0.1` / `localhost` / `::1`，且端口匹配 | DNS rebinding 读走 `/api/history` 里的历史验证码 |
| Origin | 写请求若带 Origin，必须是面板自身 | 任意网页跨站改写剪贴板、往 `config.json` 塞攻击者邮箱 |
| Content-Type | 写请求必须是 `application/json` | 浏览器"简单请求"绕过 CORS 预检（text/plain / form-urlencoded） |

回归测试见 `test/ui-security.test.js`。短信桥接额外拒绝带非本机 Origin 的 POST，并校验 Host 只认回环；
v1.5.1 起未配 `ingestToken` 时还要求 `Content-Type: application/json`（`text/plain` 一律 415，响应里给出 curl 示例），启动时打印 WARN。
`ingestToken` 仍建议配置——没有 token 时，本机任意进程都可能往剪贴板灌值（同机威胁模型的下限）。

## 威胁模型（诚实版）

| 威胁 | 结论 |
|---|---|
| 工具把凭证/邮件上传到外部 | 不存在（代码可审，无外连） |
| 其他本机进程读剪贴板/日志 | 与系统剪贴板同等风险；码值短时效。留档自 v1.5.1 起加密，但同用户的进程仍可解密——加密拦的是"文件被顺手拷走" |
| 配置文件被拷走 | v1.5.1 起凭证在密钥库（DPAPI 绑定当前用户），拷走 `config.json` 只得到 `sec:` 引用；旧的明文条目按上文迁移 |
| 自动粘贴粘错窗口 | v1.5.1 起发 Ctrl+V 前比对前台窗口句柄，窗口被切走则放弃并记 WARN |
| 供应链攻击（依赖被投毒） | 仅 3 个直接依赖（imapflow / mailparser / nodemailer）；锁 `package-lock.json`，`npm ci` 安装 |
| 误提取（把订单号当验证码） | 关键词锚定 + 形态闸 + 负向规则 + 单测；可用 `extract.excludePatterns` 收紧 |
| 网页跨站改写剪贴板 / 读历史码 | v1.5.0 起由 Host / Origin / Content-Type 三道闸拦截，有回归测试 |

## 漏洞报告

请开 GitHub Issue 或私信维护者，勿公开未修复的 0day。
