/**
 * 用 IMAP APPEND 把一封验证码邮件直接投进 INBOX，验证守护进程的真实链路：
 * IDLE 新邮件 → 提取 → 剪贴板 → 加密历史 / 加密 last-code.txt
 * 用途：SMTP 被服务商限流/关闭时仍能跑真实验收。
 * 用法：node e2e-append.mjs [--template zh|en] [--keep]
 */
import { ImapFlow } from 'imapflow';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadConfig } from '../src/config.js';
import { resolveSecretRef } from '../src/secrets.js';
import { PROVIDERS } from '../src/providers.js';
import { imapTlsOptions } from '../src/tls.js';

const args = process.argv.slice(2);
const tpl = args.includes('--template') ? args[args.indexOf('--template') + 1] : 'zh';
const cfg = loadConfig();
const acc = cfg.accounts[0];
const imap = acc.host ? { host: acc.host, port: acc.port || 993 } : (PROVIDERS[acc.provider] || {}).imap;
if (!imap || !imap.host) throw new Error(`账号 ${acc.user} 没有可用的 IMAP 主机（provider=${acc.provider}）`);
const code = String(Math.floor(100000 + Math.random() * 900000));
const log = (...a) => console.log(`[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}]`, ...a);

const bodyZh = `<div>尊敬的用户：</div><p>您正在登录，验证码 <b>${code}</b>，10 分钟内有效。</p>`;
const bodyEn = `<p>Your verification code is: <b>${code}</b>. It expires in 10 minutes.</p>`;
const subject = tpl === 'en' ? `Your verification code ${code}` : `登录验证码 ${code}`;
const body = tpl === 'en' ? bodyEn : bodyZh;

const raw = [
  `From: "OTP2CLIP E2E" <${acc.user}>`,
  `To: <${acc.user}>`,
  `Subject: ${subject}`,
  `Date: ${new Date().toUTCString()}`,
  'MIME-Version: 1.0',
  'Content-Type: text/html; charset=utf-8',
  '',
  body,
  '',
].join('\r\n');

log(`模板=${tpl} 期望码=${code}`);

const client = new ImapFlow({
  host: imap.host,
  port: imap.port,
  secure: true,
  auth: { user: acc.user, pass: resolveSecretRef(acc.secret) },
  tls: imapTlsOptions(acc, cfg),
  logger: false,
});
await client.connect();
log('已连接 IMAP');
const res = await client.append('INBOX', raw, []);
log(`APPEND 完成 uid=${res?.uid ?? '(服务端未返回)'} seq=${res?.seq ?? ''}`);
await client.logout();

// 轮询剪贴板（最多 290 秒）。注意：QQ 对「同账号另一连接 APPEND」不推 EXISTS，
// 所以真实延迟取决于 maxIdleTime（4 分钟）到点后的主动 drain，不能按秒级预期。
const psGet = 'Get-Clipboard -Raw';
let got = null;
for (let i = 0; i < 145; i++) {
  await new Promise((r) => setTimeout(r, 2000));
  try {
    got = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psGet], { encoding: 'utf8' }).trim();
  } catch { got = null; }
  if (got && got.includes(code)) { log(`剪贴板命中（第 ${(i + 1) * 2} 秒）: ${got.replace(/\s+/g, ' ').slice(0, 40)}`); break; }
  if (i % 5 === 4) log(`等待中… 当前剪贴板: ${(got || '(空)').slice(0, 30)}`);
}
const clipOk = Boolean(got && got.includes(code));
// 剪贴板比留档先落（先写剪贴板，再写 last-code / history），等一拍再读文件与 CLI
await new Promise((r) => setTimeout(r, 6000));

// 检查留档是否加密（留档里 code/subject 落盘都是 enc:dpapi:...，明文只可能是 v1.5.4 之前的历史行）
const dir = path.join(os.homedir(), '.otp2clip');
const lastFile = path.join(dir, 'last-code.txt');
const lastRaw = fs.existsSync(lastFile) ? fs.readFileSync(lastFile, 'utf8').trim() : '';
const lastEncrypted = lastRaw.startsWith('enc:dpapi:') || lastRaw.startsWith('dpapi:');
const lastPlain = lastRaw === code;
const histFile = path.join(dir, 'history.jsonl');
const histLines = fs.existsSync(histFile) ? fs.readFileSync(histFile, 'utf8').trim().split('\n').filter(Boolean) : [];
const tail = histLines.slice(-3).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
const histEnc = tail.length > 0 && tail.every((e) => typeof e.code === 'string' && e.code.startsWith('enc:'));

// 用 CLI 读 history，确认能解密展示（这是"加密后仍可用"的唯一可信证据）
let cliHist = '';
try {
  cliHist = execFileSync(process.execPath, [path.join('C:\\Users\\juji9\\otp2clip', 'bin', 'otp2clip.js'), 'history', '--hours', '2'], { encoding: 'utf8' });
} catch (e) { cliHist = `(history 失败: ${e.message})`; }
const cliShowsCode = cliHist.includes(code);
const histHit = cliShowsCode;

console.log('\n──────── 结果 ────────');
console.log(`剪贴板命中          : ${clipOk ? '✅' : '❌'}`);
console.log(`last-code.txt 加密  : ${lastEncrypted ? '✅ 密文' : lastPlain ? '❌ 仍是明文' : '⚠️ 未生成/内容异常'}`);
console.log(`history.jsonl 加密  : ${histEnc ? '✅ 最近 3 条均为 enc:' : `❌ ${JSON.stringify(tail.map((e) => String(e.code).slice(0, 12)))}`}`);
console.log(`history 含本条      : ${histHit ? '✅' : '⚠️ 未找到'}`);
console.log(`CLI history 解密可见: ${cliShowsCode ? '✅' : '❌'}`);
process.exit(clipOk && lastEncrypted && cliShowsCode ? 0 : 1);

