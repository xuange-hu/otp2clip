/**
 * 真实链路验收脚本（手动运行，不进 npm test——它需要一个真实邮箱）。
 *
 * 用法：
 *   node scripts/e2e-live.mjs                      # 默认中文模板
 *   node scripts/e2e-live.mjs --template paypal    # 英文模板
 *
 * 做的事：用 config.json 里的账号 SMTP 自投一封验证码邮件 → 轮询日志确认
 * 守护进程抓取 → 核对系统剪贴板是否等于期望码。
 * 这是唯一能同时验证「IMAP 长连接 / 提取引擎 / 剪贴板写入」三段的测试。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const require = createRequire(import.meta.url);
let nodemailer;
try {
  nodemailer = require('nodemailer');
} catch {
  console.error('缺少 nodemailer：在项目根目录执行 npm install');
  process.exit(1);
}

const TEMPLATES = {
  zh: (code) => ({ subject: `【验收】您的登录验证码是 ${code}`, text: `您的登录验证码为 ${code}，5 分钟内有效。` }),
  paypal: (code) => ({ subject: 'Your PayPal security code', text: `Your security code is ${code}. Don't share this code with anyone.` }),
  google: (code) => ({ subject: `G-${code} is your Google verification code`, text: `G-${code} is your Google verification code.` }),
  github: (code) => ({ subject: '[GitHub] Please verify your device', text: `Your one-time password is: ${code}` }),
};

const which = (process.argv[2] || '--template') === '--template' ? (process.argv[3] || 'zh') : (process.argv[2] || 'zh');
const build = TEMPLATES[which] || TEMPLATES.zh;

const cfgPath = path.join(os.homedir(), '.otp2clip', 'config.json');
if (!fs.existsSync(cfgPath)) {
  console.error(`未找到配置：${cfgPath}（先跑 node bin/otp2clip.js ui 配一个账号）`);
  process.exit(1);
}
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
const acc = (cfg.accounts || [])[0];
if (!acc || !acc.secret) {
  console.error('config.json 里没有可用账号（需要 user + secret）');
  process.exit(1);
}

const host = acc.imap?.host?.includes('gmail') ? 'smtp.gmail.com'
  : acc.imap?.host?.includes('outlook') ? 'smtp.office365.com'
    : 'smtp.qq.com';
const code = String(Math.floor(100000 + Math.random() * 900000));
const t0 = Date.now();
const log = (s) => console.log(`[${new Date().toLocaleTimeString()}] ${s}`);

const transport = nodemailer.createTransport({ host, port: 465, secure: true, auth: { user: acc.user, pass: acc.secret } });
const mail = build(code);
log(`模板=${which} 账号=${acc.user} 期望码=${code}`);
await transport.sendMail({ from: `"E2E 验收" <${acc.user}>`, to: acc.user, ...mail });
log('已投递，等待守护进程抓取…');

const logFile = path.join(os.homedir(), '.otp2clip', 'otp2clip.log');
let seen = false;
let clip = '';
while (Date.now() - t0 < 90_000) {
  let txt = '';
  try { txt = fs.readFileSync(logFile, 'utf8'); } catch { /* 还没有日志 */ }
  if (!seen && txt.includes(`验证码 ${code} → 剪贴板`)) {
    seen = true;
    log(`日志命中（${Math.round((Date.now() - t0) / 1000)}s）`);
  }
  if (seen) {
    try { clip = execSync('powershell -NoProfile -Command Get-Clipboard', { encoding: 'utf8' }).trim(); } catch { /* ignore */ }
    if (clip === code) break;
  }
  await new Promise((r) => setTimeout(r, 2000));
}

log(`剪贴板="${clip}" 期望="${code}"`);
console.log(seen && clip === code ? '✅ E2E PASS' : '❌ E2E FAIL');
process.exit(seen && clip === code ? 0 : 2);