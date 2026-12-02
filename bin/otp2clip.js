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
import { installService, uninstallService } from '../src/service.js';
import { runAll } from '../src/watcher.js';
import { getLatestCode, listRecentMessages } from '../src/oneshot.js';
import { watchForCode } from '../src/watchmode.js';
import { readHistory } from '../src/history.js';
import { acquireLock } from '../src/lock.js';
import { setSecret, getSecret, removeSecret, listSecrets, backend } from '../src/secrets.js';
const VERSION = '1.2.0';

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
  otp2clip history [--hours <n>]     查看最近复制过的验证码留档（默认 72h）
  otp2clip test [邮件文本...]         测试提取 + 写剪贴板（不连邮箱）
  otp2clip providers [服务商key]      查看内置服务商 / 开通指引
  otp2clip doctor                    检查配置、剪贴板、IMAP 连通性
  otp2clip secret set <name> [value] 加密保存凭证（value 缺省则从 stdin 读）
  otp2clip secret list               列出已存凭证条目
  otp2clip secret remove <name>      删除凭证条目
  otp2clip install-service           安装开机自启（Win/mac/Linux）
  otp2clip uninstall-service         移除开机自启

配置（二选一）:
  1) config.json（参考 config.example.json，支持多账号）
     secret 字段可写 "sec:<name>" 引用加密密钥库（推荐）；proxy 支持 socks5:// / http://
  2) 环境变量 / .env：OTP2CLIP_USER + OTP2CLIP_SECRET
     （兼容 QQ_EMAIL_ACCOUNT + QQ_EMAIL_AUTH_CODE；OTP2CLIP_PROXY 全局代理）

详细文档: README.md · docs/PROVIDERS.md · docs/HOW-IT-WORKS.md`);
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

function probeTls(host, port, timeoutMs = 6000) {
  return new Promise((resolve) => {
    const sock = tls.connect({ host, port, servername: host, rejectUnauthorized: false }, () => {
      sock.end();
      resolve({ ok: true });
    });
    sock.setTimeout(timeoutMs, () => { sock.destroy(); resolve({ ok: false, err: 'timeout' }); });
    sock.on('error', (e) => resolve({ ok: false, err: e.message }));
  });
}

async function cmdDoctor() {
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
  let acc = cfg.accounts[0];
  if (accName) {
    acc = cfg.accounts.find((a) => a.name === accName || a.user === accName);
    if (!acc) {
      console.error(`未找到账号 ${accName}，可选：${cfg.accounts.map((a) => a.name).join('、')}`);
      return 1;
    }
  }
  try {
    const hit = await getLatestCode(acc, cfg);
    if (!hit) {
      if (raw) return 3;
      console.error(`[${acc.name}] 最近 ${cfg.maxAgeHours}h 内没有找到验证码邮件`);
      return 3;
    }
    if (raw) {
      process.stdout.write(hit.code + '\n');
      return 0;
    }
    let via = null;
    if (!noCopy && cfg.clipboard) via = copyToClipboard(hit.code);
    console.log(`验证码: ${hit.code}｜${hit.from}｜${hit.subject.slice(0, 40)}`);
    console.log(noCopy ? '（--no-copy：未写剪贴板）' : via ? `✅ 已写入剪贴板（${via}）` : '⚠️ 剪贴板写入失败，仅显示');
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
  const timeoutSec = Number(pickArg(argv, '--timeout') || 120);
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
    console.log(`验证码: ${hit.code}｜${hit.from}｜${hit.subject.slice(0, 40)}`);
    console.log(via ? `✅ 已写入剪贴板（${via}）` : cfg.clipboard ? '⚠️ 剪贴板写入失败，仅显示' : '（剪贴板已禁用）');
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
  const hours = Number(pickArg(argv, '--hours') || 72);
  const items = readHistory({ maxAgeHours: hours, limit: 20 });
  if (items.length === 0) {
    console.log(`最近 ${hours}h 内没有复制过验证码（历史留档在 ~/.otp2clip/history.jsonl）`);
    return 0;
  }
  console.log(`最近复制过的验证码（${hours}h 内，最新在前）:\n`);
  for (const it of items) {
    const t = new Date(it.ts).toLocaleString('zh-CN', { hour12: false });
    console.log(`  ${t}  ${it.code}｜${it.account || '-'}｜${it.from}｜${it.subject.slice(0, 40)}`);
  }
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

async function cmdRun() {
  const cfg = await loadConfigWithWait();
  fs.mkdirSync(HOME_DIR, { recursive: true });
  try {
    acquireLock();
  } catch (e) {
    console.error(e.message);
    return 1;
  }
  runAll(cfg);
  console.log('按 Ctrl+C 停止');
  await new Promise(() => {}); // 永驻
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
    case 'providers': return cmdProviders(argv);
    case 'doctor': return cmdDoctor();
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
