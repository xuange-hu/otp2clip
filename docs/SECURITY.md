# 安全与隐私

## 设计承诺

1. **凭证只存本地**：`config.json` / `.env` 留在你自己机器上（已在 `.gitignore`），没有任何上传、遥测、统计。
2. **不碰登录密码**：只使用授权码 / 应用专用密码 / OAuth2 token 等受限凭证（见 docs/PROVIDERS.md）。
3. **默认只读**：用 BODY.PEEK 语义拉取邮件——不标记已读、不删信、不改文件夹、不发信。
   `markSeen: true` 可显式打开"标已读"，默认关闭。
4. **最小落盘**：内存中解析邮件正文；仅验证码值写入日志（`~/.otp2clip/otp2clip.log`）和
   `~/.otp2clip/last-code.txt`（方便回看），正文不落盘。不需要时删掉这两个文件即可。
5. **无网络中转**：只与你的邮箱 IMAP 服务器建立 TLS 连接，不连任何第三方服务器。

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

回归测试见 `test/ui-security.test.js`。短信桥接额外拒绝带非本机 Origin 的 POST，但仍建议配置 `ingestToken`。

## 威胁模型（诚实版）

| 威胁 | 结论 |
|---|---|
| 工具把凭证/邮件上传到外部 | 不存在（代码可审，无外连） |
| 其他本机进程读剪贴板/日志 | 与系统剪贴板同等风险；码值短时效 |
| 配置文件被拷走 | 授权码可即时吊销，损失有界；请用受限文件权限 |
| 供应链攻击（依赖被投毒） | 仅 3 个直接依赖（imapflow / mailparser / nodemailer）；锁 `package-lock.json`，`npm ci` 安装 |
| 误提取（把订单号当验证码） | 关键词锚定 + 形态闸 + 负向规则 + 单测；可用 `extract.excludePatterns` 收紧 |
| 网页跨站改写剪贴板 / 读历史码 | v1.5.0 起由 Host / Origin / Content-Type 三道闸拦截，有回归测试 |

## 漏洞报告

请开 GitHub Issue 或私信维护者，勿公开未修复的 0day。
