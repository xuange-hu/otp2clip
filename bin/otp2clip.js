#!/usr/bin/env node
/**
 * otp2clip CLI — 把邮箱验证码自动复制到剪贴板
 * 命令：run | get | test | providers | doctor | install-service | uninstall-service
 */
import net from 'node:net';
import tls from 'node:tls';
import fs from 'node:fs';
import path from 'node:path';
import { extractCode, stripHtml } from '../src/extract.js';
import { copyToClipboard, clipboardAvailable } from '../src/clipboard.js';
import { PROVIDERS, guessProvider } from '../src/providers.js';
import { loadConfig, HOME_DIR } from '../src/config.js';
import { installService, uninstallService, healDaemonVbs } from '../src/service.js';
import { runAll, probeLogin, writeLastCode } from '../src/watcher.js';
import { getLatestCode, listRecentMessages } from '../src/oneshot.js';
import { watchForCode } from '../src/watchmode.js';
import { readHistory, clearHistory, isUnusable, pruneHistory } from '../src/history.js';
import { acquireLock } from '../src/lock.js';
import { setSecret, getSecret, removeSecret, listSecrets, backend } from '../src/secrets.js';
import { parseAccountsCsv, importAccountsToConfig } from '../src/accounts.js';
import { startIngest } from '../src/ingest.js';
import { installHotkey, uninstallHotkey } from '../src/hotkey.js';
import { startTray } from '../src/tray.js';
import { sendPaste } from '../src/autopaste.js';
import { notify } from '../src/notify.js';
import { appendHistory } from '../src/history.js';
import { startUiServer } from '../src/ui.js';
import { stopDaemon, rescanState, consumeStopRequest } from '../src/control.js';
import * as logger from '../src/log.js';
const VERSION = '1.6.1';

/**
 * 守护进程兜底：常驻监听进程绝不能因为某个漏网的 Promise 拒绝而整体退出。
 * Node 15+ 默认把未捕获 rejection 升级为进程终止 —— 这正是守护"静默退出、
 * 日志里一句报错都没有"的真凶（进程在写日志之前就已经死了）。
 * 这里接管并落日志，进程继续跑；真正的重连逻辑在 watcher 里做。
 */
// 尽早把日志指向 ~/.otp2clip/otp2clip.log，保证早期异常也能留痕
try { logger.setLogFile(path.join(HOME_DIR, 'otp2clip.log')); } catch { /* ignore */ }

process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? (reason.stack || reason.message) : String(reason);
  try { logger.error(`未捕获的 Promise 拒绝（已拦截，进程继续）: ${msg}`); } catch { /* ignore */ }
});

/**
 * 未捕获异常的处置（v1.5.4 收紧）：
 * 旧策略是"记日志、永远继续跑"。问题在于真出了内存/句柄级故障时，进程会带着损坏的
 * 状态继续监听——它不再报错，但也不再生效，用户以为工具在跑，实际验证码全丢。
 * 现在的规则：60 秒窗口内累计 3 次，或命中致命错误类型 → 记日志后 exit(1)，
 * 交给拉起脚本（VBS）在 5 秒后重启一个干净的进程。
 */
const RECENT_CRASHES = [];
const FATAL_CODES = new Set(['ERR_OUT_OF_MEMORY', 'ENOSPC', 'EMFILE', 'ENFILE']);
process.on('uncaughtException', (err) => {
  try { logger.error(`未捕获异常: ${err?.stack || err}`); } catch { /* ignore */ }
  const now = Date.now();
  RECENT_CRASHES.push(now);
  while (RECENT_CRASHES.length && now - RECENT_CRASHES[0] > 60_000) RECENT_CRASHES.shift();
  const fatal = FATAL_CODES.has(err?.code) || /out of memory|heap limit/i.test(String(err?.message || ''));
  if (fatal || RECENT_CRASHES.length >= 3) {
    try {
      logger.error(`连续异常（${RECENT_CRASHES.length} 次/60s${fatal ? '，命中致命类型' : ''}）：主动退出，交给拉起脚本重启`);
    } catch { /* ignore */ }
    process.exit(1);
  }
});

function help() {
  console.log(`otp2clip v${VERSION} — 把邮箱验证码自动复制到剪贴板

用法:
  otp2clip run                       启动监听（默认命令；配置未就绪时每 60s 自动重试）
  otp2clip get [--raw] [--no-copy] [--account <name>]
                                     取最近一个验证码（--raw 只输出码；--no-copy 不写剪贴板）
  otp2clip watch [--timeout <s>] [--raw] [--account <name>]
                                     等待下一个新验证码到达（E2E/脚本等待场景，默认 120s）
  otp2clip messages [--limit <n>] [--account <name>]
                                     列出最近邮件的提取结果（排查"为什么没识别"）
  otp2clip history [--hours <n>] [--clear]
                                     查看最近复制过的验证码留档（默认 72h，DPAPI 加密落盘）
                                     --clear 立即清空留档
  otp2clip test [邮件文本...]         测试提取 + 写剪贴板（不连邮箱）
  otp2clip providers [服务商key]      查看内置服务商 / 开通指引
  otp2clip doctor [--login]          检查配置/剪贴板/IMAP 连通；--login 真实登录验证
  otp2clip secret set <name> [value] 加密保存凭证（value 缺省则从 stdin 读）
  otp2clip secret list               列出已存凭证条目
  otp2clip secret remove <name>      删除凭证条目
  otp2clip accounts import <f.csv>   CSV 批量导入账号（表头 provider,user,secret[,name]）
  otp2clip accounts list             列出配置中的账号
  otp2clip ingest [--port <n>]       短信桥接：本机 HTTP 摄入口（127.0.0.1，手机转发器 POST）
  otp2clip tray                      启动系统托盘（气泡提示 + 右键菜单，Windows）
  otp2clip hotkey install|uninstall  全局热键 Ctrl+Alt+V 重贴最近验证码（Windows）
  otp2clip ui [--port <n>] [--no-open]
                                     打开本地控制面板（默认 http://127.0.0.1:8765）
  otp2clip install-service           安装开机自启（Win/mac/Linux）
  otp2clip uninstall-service         移除开机自启
  otp2clip stop [--force]             停止后台守护（写哨兵让进程优雅退出，退出码 0 时
                                     拉起脚本不再重启；旧版脚本用 --force）
  otp2clip rescan [--all] [--account <id>]
                                     清空去重账本，让时间窗内旧邮件重新提取（需先 stop）

配置（二选一）:
  1) config.json（参考 config.example.json，支持多账号）
     secret 可写 "sec:<name>" 引用加密密钥库；proxy 支持 socks5:// / http://
     autoPaste=true 复制后自动粘贴；minConfidence 置信度门槛；ingestToken 桥接口令
     allowInvalidCert=true 放宽证书校验（自签/校园网邮箱；会记 WARN，默认关闭）
  2) 环境变量 / .env：OTP2CLIP_USER + OTP2CLIP_SECRET
     （兼容 QQ_EMAIL_ACCOUNT + QQ_EMAIL_AUTH_CODE；OTP2CLIP_PROXY 全局代理）

详细文档: README.md · docs/PROVIDERS.md · docs/HOW-IT-WORKS.md · docs/COMPARISON.md`);
}

async function cmdTest(argv) {
  const text = argv.length ? argv.join(' ') : '【示例】您的验证码是 882154，5 分钟内有效，请勿泄露。';
  const hit = extractCode('请查收您的验证码', stripHtml(text));
  if (!hit) {
    console.log('未提取到验证码。样例文本:');
    console.log('  ' + text.slice(0, 200));
    return 1;
  }
  const via = copyToClipboard(hit.code);
  console.log(`提取到验证码: ${hit.code}（来源: ${hit.source}，方式: ${hit.via}，置信度: ${hit.confidence.toFixed(2)}）`);
  console.log(via ? `✅ 已写入剪贴板（${via}），直接 Ctrl+V` : '⚠️ 剪贴板写入失败');
  return 0;
}

function cmdSecret(argv) {
  const [sub, name, ...rest] = argv;
  if (sub === 'set' && name) {
    const value = rest.join(' ') || (process.stdin.isTTY ? null : fs.readFileSync(0, 'utf8').trim());
    if (!value) {
      console.error('用法: otp2clip secret set <name> <value>（value 也可经 stdin 传入）');
      return 1;
    }
    const pin = process.env.OTP2CLIP_PIN || undefined;
    const r = setSecret(name, value, { pin });
    console.log(`✅ 已保存凭证 ${name}（后端: ${r.be}${pin ? '，PIN 保护' : ''}）`);
    console.log(`   config.json 里引用: "secret": "sec:${name}"`);
    return 0;
  }
  if (sub === 'remove' && name) {
    const ok = removeSecret(name);
    console.log(ok ? `✅ 已删除 ${name}` : `没有找到 ${name}`);
    return ok ? 0 : 1;
  }
  if (sub === 'list' || !sub) {
    const items = listSecrets();
    console.log(`密钥库后端: ${backend()}（${SECRETS_HINT[backend()] || ''}）`);
    if (items.length === 0) {
      console.log('（空）用 otp2clip secret set <name> 添加');
    } else {
      for (const it of items) console.log(`  ${it.name.padEnd(24)} ${it.be}`);
    }
    return 0;
  }
  console.error(`未知 secret 子命令: ${sub}（可选 set / list / remove）`);
  return 1;
}

const SECRETS_HINT = {
  dpapi: 'Windows DPAPI，密文绑定当前登录用户',
  keychain: 'macOS Keychain，系统级加密',
  'plaintext-file': '明文文件 0600（无系统密钥库时兜底）',
};

function cmdProviders(argv) {
  const key = argv[0];
  if (key && PROVIDERS[key]) {
    const p = PROVIDERS[key];
    console.log(`${p.name}（${key}）
  IMAP:     ${p.imap ? `${p.imap.host}:${p.imap.port} ${p.imap.secure ? 'SSL/TLS' : 'STARTTLS'}` : '（自定义）'}
  凭证类型: ${p.auth}（${p.secretName}）
  开通方法: ${p.howto}${p.docs ? `\n  参考文档: ${p.docs}` : ''}`);
    return 0;
  }
  console.log('内置服务商（otp2clip providers <key> 看详情）:');
  for (const [k, p] of Object.entries(PROVIDERS)) {
    const imap = p.imap ? `${p.imap.host}:${p.imap.port}` : '自定义';
    console.log(`  ${k.padEnd(10)} ${p.name.padEnd(22)} ${imap.padEnd(28)} ${p.auth}`);
  }
  console.log('\n没列到的邮箱一律走 provider=custom，填 imap.host/port 即可。');
  return 0;
}

function probeTls(host, port, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const sock = tls.connect({ host, port, servername: host, rejectUnauthorized: false }, () => {
      sock.end();
      resolve({ ok: true });
    });
    sock.setTimeout(timeoutMs, () => { sock.destroy(); resolve({ ok: false, err: 'timeout' }); });
    sock.on('error', (e) => resolve({ ok: false, err: e.message }));
  });
}

async function cmdDoctor(argv = []) {
  const wantLogin = argv.includes('--login');
  const problems = [];
  console.log(`otp2clip doctor（Node ${process.version} / ${process.platform}）\n`);

  const be = backend();
  console.log(`🔐 密钥库后端: ${be}（${SECRETS_HINT[be] || ''}）${be === 'plaintext-file' ? ' — 建议迁移 Windows/macOS 以启用系统级加密' : ''}`);
  const secs = listSecrets();
  console.log(`   已存加密凭证: ${secs.length ? secs.map((s) => s.name).join('、') : '（无，可用 otp2clip secret set 添加）'}`);

  let cfg = null;
  try {
    cfg = loadConfig({});
    console.log(`✅ 配置加载成功${cfg.configFile ? `（${cfg.configFile}）` : '（环境变量）'}`);
    console.log(`   账号数: ${cfg.accounts.length}`);
    for (const a of cfg.accounts) {
      const cred = a.oauth2?.accessToken || a.oauth2?.refreshToken ? 'oauth2'
        : a.secret ? a.auth : '❌ 无凭证';
      console.log(`   - ${a.name}: ${a.user} @ ${a.imap.host}:${a.imap.port}（${cred}）`);
      if (!a.oauth2?.accessToken && !a.oauth2?.refreshToken && !a.secret) {
        problems.push(`账号 ${a.user} 缺少凭证`);
      }
    }
  } catch (e) {
    console.log(`❌ 配置: ${e.message}`);
    problems.push('配置缺失');
  }

  const clip = clipboardAvailable();
  console.log(`${clip ? '✅' : '❌'} 剪贴板${clip ? '可用' : '不可用'}`);
  if (!clip) problems.push('剪贴板不可用');

  if (cfg) {
    for (const a of cfg.accounts) {
      const r = await probeTls(a.imap.host, a.imap.port);
      console.log(`${r.ok ? '✅' : '❌'} IMAP 连通 ${a.imap.host}:${a.imap.port}${r.ok ? '' : `（${r.err}）`}`);
      if (!r.ok) problems.push(`${a.imap.host} 不可达`);
      if (wantLogin && r.ok) {
        const lr = await probeLogin(a, cfg);
        if (lr.ok) {
          console.log(`   ✅ 登录成功（${a.user}）｜能力: ${lr.caps || '-'}`);
        } else {
          console.log(`   ❌ 登录失败（${a.user}）: ${lr.err}`);
          problems.push(`${a.user} 登录失败`);
        }
      }
    }
    if (!wantLogin && cfg.accounts.some((a) => a.secret || a.oauth2)) {
      console.log('   （加 --login 可实测登录凭证，保存/排障前建议跑一次）');
    }
  }

  console.log(problems.length ? `\n发现问题 ${problems.length} 项：${problems.join('；')}` : '\n全部检查通过 ✅');
  return problems.length ? 1 : 0;
}

async function cmdGet(argv) {
  const raw = argv.includes('--raw');
  const noCopy = argv.includes('--no-copy');
  const accIdx = argv.indexOf('--account');
  const accName = accIdx >= 0 ? argv[accIdx + 1] : null;
  let cfg;
  try {
    cfg = loadConfig({});
  } catch (e) {
    console.error(`配置错误: ${e.message}`);
    return 1;
  }

  // 未指定 --account 时扫描全部账号，取全局最新的一个（多账号也能一次命中）
  let targets;
  if (accName) {
    const acc = cfg.accounts.find((a) => a.name === accName || a.user === accName);
    if (!acc) {
      console.error(`未找到账号 ${accName}，可选：${cfg.accounts.map((a) => a.name).join('、')}`);
      return 1;
    }
    targets = [acc];
  } else {
    targets = cfg.accounts;
  }

  try {
    const hits = [];
    const errors = [];
    for (const acc of targets) {
      try {
        const hit = await getLatestCode(acc, cfg);
        if (hit) hits.push({ ...hit, accName: acc.name });
      } catch (e) {
        errors.push(`[${acc.name}] ${e.message}`);
      }
    }
    const latest = hits.length
      ? hits.reduce((a, b) => (new Date(b.date || 0) > new Date(a.date || 0) ? b : a))
      : null;

    if (!latest) {
      if (raw) return 3;
      if (targets.length === 1) {
        console.error(`[${targets[0].name}] 最近 ${cfg.maxAgeHours}h 内没有找到验证码邮件`);
      } else {
        console.error(`最近 ${cfg.maxAgeHours}h 内在 ${targets.length} 个账号里都没有找到验证码邮件`);
      }
      for (const e of errors) console.error(e);
      return 3;
    }
    if (raw) {
      process.stdout.write(latest.code + '\n');
      return 0;
    }
    let via = null;
    if (!noCopy && cfg.clipboard) via = copyToClipboard(latest.code);
    const paste = via && cfg.autoPaste ? sendPaste() : null;
    console.log(`验证码: ${latest.code}｜${latest.from}｜${latest.subject.slice(0, 40)}｜[${latest.accName}]`);
    if (noCopy) console.log('（--no-copy：未写剪贴板）');
    else if (!via) console.log('⚠️ 剪贴板写入失败，仅显示');
    else if (paste && !paste.sent) console.log(`✅ 已写入剪贴板（${via}），自动粘贴未执行（${paste.reason}）`);
    else console.log(`✅ 已写入剪贴板（${via}）${paste?.sent ? '，并已自动粘贴' : ''}`);
    return 0;
  } catch (e) {
    console.error(`取码失败: ${e.message}`);
    return 2;
  }
}

function pickArg(argv, flag) {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : null;
}

function selectAccount(cfg, argv) {
  const accName = pickArg(argv, '--account');
  if (!accName) return cfg.accounts[0];
  const acc = cfg.accounts.find((a) => a.name === accName || a.user === accName);
  if (!acc) {
    console.error(`未找到账号 ${accName}，可选：${cfg.accounts.map((a) => a.name).join('、')}`);
    return null;
  }
  return acc;
}

async function cmdWatch(argv) {
  const raw = argv.includes('--raw');
  const timeoutRaw = Number(pickArg(argv, '--timeout') || 120);
  // Number('abc') 是 NaN：deadline = Date.now() + NaN 后，`Date.now() < deadline`
  // 恒为 false，等待循环一次都不进，直接报"没等到"——用户以为没收到邮件，实际是参数没解析。
  const timeoutSec = Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : 120;
  let cfg;
  try {
    cfg = loadConfig({});
  } catch (e) {
    console.error(`配置错误: ${e.message}`);
    return 1;
  }
  const acc = selectAccount(cfg, argv);
  if (!acc) return 1;
  try {
    const hit = await watchForCode(acc, cfg, {
      timeoutMs: timeoutSec * 1000,
      onProgress: (t) => { if (!raw) console.error(t); },
    });
    if (!hit) {
      if (raw) return 3;
      console.error(`[${acc.name}] ${timeoutSec}s 内没有等到验证码邮件`);
      return 3;
    }
    if (raw) {
      process.stdout.write(hit.code + '\n');
      return 0;
    }
    const via = cfg.clipboard ? copyToClipboard(hit.code) : null;
    const paste = via && cfg.autoPaste ? sendPaste() : null;
    console.log(`验证码: ${hit.code}｜${hit.from}｜${hit.subject.slice(0, 40)}`);
    if (!via) console.log(cfg.clipboard ? '⚠️ 剪贴板写入失败，仅显示' : '（剪贴板已禁用）');
    else if (paste && !paste.sent) console.log(`✅ 已写入剪贴板（${via}），自动粘贴未执行（${paste.reason}）`);
    else console.log(`✅ 已写入剪贴板（${via}）${paste?.sent ? '，并已自动粘贴' : ''}`);
    return 0;
  } catch (e) {
    console.error(`等待失败: ${e.message}`);
    return 2;
  }
}

async function cmdMessages(argv) {
  const limit = Number(pickArg(argv, '--limit') || 20);
  let cfg;
  try {
    cfg = loadConfig({});
  } catch (e) {
    console.error(`配置错误: ${e.message}`);
    return 1;
  }
  const acc = selectAccount(cfg, argv);
  if (!acc) return 1;
  try {
    const rows = await listRecentMessages(acc, cfg, { limit });
    if (rows.length === 0) {
      console.log(`[${acc.name}] 最近 ${cfg.maxAgeHours}h 内没有邮件`);
      return 0;
    }
    console.log(`[${acc.name}] 最近 ${rows.length} 封邮件的提取结果（时间窗 ${cfg.maxAgeHours}h）:\n`);
    for (const r of rows) {
      const t = new Date(r.date).toLocaleString('zh-CN', { hour12: false });
      const codePart = r.code
        ? `✅ ${r.code}（${r.via}，置信度 ${r.confidence.toFixed(2)}）`
        : '—（未识别出验证码）';
      console.log(`  ${t}  ${codePart}`);
      console.log(`    ${r.from}｜${r.subject.slice(0, 50)}`);
    }
    return 0;
  } catch (e) {
    console.error(`查询失败: ${e.message}`);
    return 2;
  }
}

function cmdHistory(argv) {
  if (argv.includes('--clear')) {
    const ok = clearHistory();
    console.log(ok ? '✅ 已清空历史留档（~/.otp2clip/history.jsonl）' : 'ℹ 没有可清空的留档');
    return 0;
  }
  const hours = Number(pickArg(argv, '--hours') || 72);
  const limit = Number(pickArg(argv, '--limit') || 20);
  const items = readHistory({ maxAgeHours: hours, limit });
  // --raw：只输出最新一条码值（供脚本 / 全局热键取用）。留档落盘是加密的，必须以解密后的值为准。
  // 解密失败时 readHistory 填的是占位符——绝不能把占位符当验证码输出（脚本拿到
  // 一堆中文提示文本，退出码还是 0，下游全部误判成功）。
  if (argv.includes('--raw')) {
    const top = items[0];
    if (!top || isUnusable(top)) return 3;
    process.stdout.write(String(top.code || ''));
    return top.code ? 0 : 3;
  }
  if (items.length === 0) {
    console.log(`最近 ${hours}h 内没有复制过验证码（历史留档在 ~/.otp2clip/history.jsonl）`);
    return 0;
  }
  console.log(`最近复制过的验证码（${hours}h 内，最新在前）:\n`);
  for (const it of items) {
    const t = new Date(it.ts).toLocaleString('zh-CN', { hour12: false });
    console.log(`  ${t}  ${it.code}｜${it.account || '-'}｜${it.from}｜${(it.subject || '').slice(0, 40)}`);
  }
  return 0;
}

function cmdAccounts(argv) {
  const [sub, file] = argv;
  if (sub === 'import') {
    if (!file) {
      console.error('用法: otp2clip accounts import <file.csv>（表头 provider,user,secret[,name]）');
      return 1;
    }
    try {
      const text = fs.readFileSync(file, 'utf8');
      const accounts = parseAccountsCsv(text);
      const plaintext = argv.includes('--plaintext');
      const r = importAccountsToConfig(accounts, null, { encrypt: !plaintext });
      console.log(`✅ 已导入 ${accounts.length} 个账号 → ${r.file}（新增 ${r.added}，更新 ${r.updated}）`);
      if (r.encrypted) console.log(`   🔐 ${r.encrypted} 条凭证已存入密钥库（config.json 只留 sec: 引用）`);
      if (plaintext) console.log('   ⚠ 你显式使用了 --plaintext：凭证以明文写入 config.json');
      console.log('   建议: otp2clip doctor --login 验证凭证后再启动监听');
      return 0;
    } catch (e) {
      console.error(`导入失败: ${e.message}`);
      return 1;
    }
  }
  if (sub === 'list' || !sub) {
    try {
      const cfg = loadConfig({});
      console.log(`账号列表（${cfg.accounts.length}）:`);
      for (const a of cfg.accounts) {
        const cred = a.oauth2?.accessToken || a.oauth2?.refreshToken ? 'oauth2' : a.secret ? a.auth : '无凭证';
        console.log(`  ${a.name}｜${a.user}｜${a.provider}｜${a.imap.host}:${a.imap.port}｜${cred}`);
      }
      return 0;
    } catch (e) {
      console.error(`配置错误: ${e.message}`);
      return 1;
    }
  }
  console.error(`未知 accounts 子命令: ${sub}（可选 import / list）`);
  return 1;
}

function cmdIngest(argv) {
  const port = Number(pickArg(argv, '--port') || 8787);
  let extractOpts = {};
  let token = null;
  try {
    const cfg = loadConfig({});
    extractOpts = cfg.extract;
    token = cfg.ingestToken;
  } catch { /* 无配置也可跑，只用默认提取规则 */ }
  const server = startIngest({
    port,
    token,
    extractOpts,
    deliver: (hit, text) => {
      // 与 watcher 投递管线对齐：尊重 clipboard 开关、写 last-code.txt、
      // 留档后裁剪（否则 ingest 模式下 history.jsonl 无限增长）、发通知。
      let via = null;
      if (cfg.clipboard !== false) via = copyToClipboard(hit.code);
      writeLastCode(hit.code);
      appendHistory({ code: hit.code, account: 'ingest', from: 'sms-bridge', subject: text.slice(0, 80) });
      pruneHistory();
      if (cfg.notify) notify('验证码已复制', `${hit.code}（短信桥接）`);
      console.log(`✅ [ingest] 验证码 ${hit.code}（置信度 ${hit.confidence.toFixed(2)}）→ ${via ? `剪贴板（${via}）` : '仅留档'}`);
    },
  });
  server.on('error', (e) => {
    console.error(`ingest 启动失败: ${e.message}`);
    process.exitCode = 1;
  });
  console.log(`短信桥接已启动: http://127.0.0.1:${port}（仅本机回环${token ? '，token 鉴权已启用' : '，未设 ingestToken'}）`);
  console.log('用法: curl -X POST http://127.0.0.1:' + port + ' -d \'{"text":"【短信】您的验证码是 654321…"}\'');
  console.log('手机端：任意可 HTTP 转发的短信/通知工具（Tasker/Join/短信转发器）POST 到此地址即可');
  return new Promise(() => {}); // 永驻
}

function cmdHotkey(argv) {
  const sub = argv[0] || 'install';
  if (sub === 'uninstall') {
    const r = uninstallHotkey();
    console.log(r.removed.length ? `✅ 已移除热键守护:\n   ${r.removed.join('\n   ')}` : '没有找到已安装的热键守护');
    return 0;
  }
  const r = installHotkey();
  if (!r.ok) {
    console.error(r.hint);
    return 1;
  }
  console.log('✅ 全局热键已安装（Ctrl+Alt+V = 重贴最近验证码）:');
  for (const p of r.installed) console.log('   ' + p);
  return 0;
}

function cmdTray() {
  const r = startTray();
  if (!r.ok) {
    console.error(r.hint);
    return 1;
  }
  console.log(`✅ 托盘已启动（新验证码气泡提示；右键菜单可复制最新/打开数据目录）｜${r.ps1}`);
  return 0;
}

/** run 的配置等待：未配置时每 60s 重试，便于"先装服务后填凭证" */
function loadConfigWithWait() {
  const tryOnce = () => {
    try {
      return { cfg: loadConfig({}) };
    } catch (e) {
      return { err: e };
    }
  };
  let { cfg, err } = tryOnce();
  if (cfg) return Promise.resolve(cfg);
  console.error(`配置未就绪: ${err.message}`);
  console.error('每 60 秒自动重试——填好 config.json / .env 无需重启即生效');
  return new Promise((resolve) => {
    const timer = setInterval(() => {
      ({ cfg, err } = tryOnce());
      if (cfg) {
        clearInterval(timer);
        console.log('✅ 配置已就绪，开始监听');
        resolve(cfg);
      }
    }, 60000);
  });
}

async function cmdUi(argv = []) {
  const portIdx = argv.indexOf('--port');
  const port = portIdx >= 0 ? Number(argv[portIdx + 1]) || 8765 : (Number(process.env.OTP2CLIP_UI_PORT) || 8765);
  const noOpen = argv.includes('--no-open');
  const { url } = await startUiServer({ port });
  console.log(`🎛  控制面板: ${url}`);
  if (!noOpen) {
    const { spawn } = await import('node:child_process');
    const opener = process.platform === 'win32' ? ['cmd', '/c', 'start', '', url]
      : process.platform === 'darwin' ? ['open', url]
        : ['xdg-open', url];
    try {
      spawn(opener[0], opener.slice(1), { detached: true, stdio: 'ignore' }).unref();
    } catch { /* 无桌面环境时忽略 */ }
  }
  console.log('按 Ctrl+C 停止面板');
  await new Promise(() => {});
  return 0;
}

async function cmdRun() {
  const cfg = await loadConfigWithWait();
  fs.mkdirSync(HOME_DIR, { recursive: true });
  try {
    acquireLock();
  } catch (e) {
    console.error(e.message);
    return 1;
  }
  // 自愈：守护 VBS 里记录的 node 路径若已失效（Node 升级后常见），就地重写
  if (process.platform === 'win32') {
    try {
      if (typeof healDaemonVbs === 'function' && healDaemonVbs()) {
        console.log('🔧 检测到守护脚本中的 node 路径失效，已自动修复');
      }
    } catch { /* 不影响主流程 */ }
  }
  runAll(cfg);
  // 顺带起控制面板（仅本机回环；冲突端口则静默跳过）
  const uiPort = Number(process.env.OTP2CLIP_UI_PORT) || 8765;
  startUiServer({ port: uiPort }).then(({ url }) => {
    console.log(`🎛  控制面板: ${url}`);
  }).catch(() => { /* 端口被占用等情况不影响监听 */ });
  console.log('按 Ctrl+C 停止');

  // 优雅停止：`otp2clip stop` 写一个哨兵文件，这里每秒查一次。
  // 以退出码 0 结束，拉起脚本（v1.5.4 起识别退出码）就不会再重启它。
  const stopWatch = setInterval(() => {
    if (consumeStopRequest()) {
      clearInterval(stopWatch);
      logger.info('收到停止请求（otp2clip stop），优雅退出');
      process.exit(0);
    }
  }, 1000);
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      logger.info(`收到 ${sig}，优雅退出`);
      process.exit(0);
    });
  }

  await new Promise(() => {}); // 永驻
  return 0;
}

async function cmdStop(argv = []) {
  const force = argv.includes('--force');
  const r = await stopDaemon({ force });
  if (r.stopped) {
    console.log(`✅ 已停止守护进程（pid ${r.pid}，方式: ${r.via === 'graceful' ? '优雅退出' : '强制结束'}）`);
    if (r.hint) console.log(`   ${r.hint}`);
    return 0;
  }
  console.error(`❌ ${r.reason || '停止失败'}`);
  if (r.hint) console.error(`   ${r.hint}`);
  return 1;
}

function cmdRescan(argv) {
  const all = argv.includes('--all');
  const ai = argv.indexOf('--account');
  const account = ai >= 0 ? argv[ai + 1] : null;
  const r = rescanState({ account, all });
  if (!r.ok) {
    console.error(`❌ ${r.reason}`);
    return 1;
  }
  if (r.note) console.log(`ℹ ${r.note}`);
  for (const c of r.cleared) console.log(`✅ ${c.id}: 清空 ${c.uids} 条 UID 记账（uidValidity 保留）`);
  if (r.cleared.length) console.log('   下次启动会重新扫时间窗内的邮件；改过 extraPatterns 后旧邮件因此能被重新提取。');
  return 0;
}

async function main() {
  const [cmd = 'run', ...argv] = process.argv.slice(2);
  switch (cmd) {
    case 'run': return cmdRun();
    case 'get': return cmdGet(argv);
    case 'watch': return cmdWatch(argv);
    case 'messages': return cmdMessages(argv);
    case 'history': return cmdHistory(argv);
    case 'test': return cmdTest(argv);
    case 'secret': return cmdSecret(argv);
    case 'accounts': return cmdAccounts(argv);
    case 'ingest': return cmdIngest(argv);
    case 'tray': return cmdTray();
    case 'hotkey': return cmdHotkey(argv);
    case 'ui': return cmdUi(argv);
    case 'providers': return cmdProviders(argv);
    case 'doctor': return cmdDoctor(argv);
    case 'install-service': {
      const r = installService();
      console.log('✅ 已安装开机自启:');
      for (const p of r.installed) console.log('   ' + p);
      if (r.hint) console.log('   ' + r.hint);
      console.log('   凭证仍从 config.json / .env 读取，勿把凭证写进启动脚本。');
      return 0;
    }
    case 'uninstall-service': {
      const r = uninstallService();
      console.log(r.removed.length ? `✅ 已移除:\n   ${r.removed.join('\n   ')}` : '没有找到已安装的自启项');
      if (r.hint) console.log('   ' + r.hint);
      return 0;
    }
    case 'stop': return cmdStop(argv);
    case 'rescan': return cmdRescan(argv);
    case '-v': case '--version': case 'version':
      console.log(VERSION); return 0;
    case '-h': case '--help': case 'help':
    default:
      help(); return cmd === 'help' || cmd.startsWith('-') ? 0 : 1;
  }
}

main().then((code) => {
  if (code !== 0 && Number.isInteger(code)) process.exitCode = code;
}).catch((e) => {
  console.error('致命错误: ' + (e?.stack || e));
  process.exitCode = 1;
});
