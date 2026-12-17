/**
 * 本地控制面板：127.0.0.1 HTTP + SSE，纯本地不外传。
 *   GET /              → ui/index.html（单文件 SPA）
 *   GET /api/status    → 运行状态（账号数、配置态、最新码、监听概况）
 *   GET /api/history   → 验证码历史
 *   GET /api/config    → 配置（凭证打码）
 *   PUT /api/config    → 保存配置（写 config.json）
 *   GET /api/providers → 服务商预设
 *   POST /api/extract  → 试提取
 *   POST /api/copy     → 写剪贴板
 *   POST /api/account  → 添加/更新账号（向导用）
 *   GET /api/events    → SSE 实时推送新验证码
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractCode, stripHtml } from './extract.js';
import { copyDetailed, clipboardAvailable } from './clipboard.js';
import { PROVIDERS, guessProvider } from './providers.js';
import { loadConfig, HOME_DIR, findConfigFile } from './config.js';
import { readHistory, HISTORY_FILE, isUnusable } from './history.js';
import { setSecret } from './secrets.js';
import * as logger from './log.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.join(__dirname, '..', 'ui');
const VERSION = '1.5.4';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    let tooLarge = false;
    req.on('data', (c) => {
      data += c;
      if (data.length > 512 * 1024) {
        tooLarge = true;
        req.destroy();
      }
    });
    req.on('end', () => {
      if (tooLarge) return reject(new Error('请求体超过 512KB'));
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch { reject(new Error('JSON 解析失败')); }
    });
    req.on('error', reject);
  });
}

/** 凭证打码：secret 只显示类型提示 */
function maskAccount(a) {
  return {
    id: a.id,
    name: a.name,
    user: a.user,
    provider: a.provider,
    providerName: a.providerName,
    hasSecret: !!(a.secret || a.oauth2),
    auth: a.auth,
    imapHost: a.imap?.host,
    imapPort: a.imap?.port,
    // 用 secretRef 判断，而不是看解密后的值：loadConfig 已经把 sec: 解析成明文，
    // 只看 a.secret 会把密钥库里的凭证一律误报成 plaintext。
    secretKind: a.secretRef ? 'keychain' : (a.secret ? 'plaintext' : (a.oauth2 ? 'oauth2' : 'none')),
  };
}

/** 历史里的加密值在被轮询接口里用占位符代替 */
function maskEncrypted(v) {
  return typeof v === 'string' && v.startsWith('enc:') ? '（已加密）' : v;
}

/** 最新一条留档的解密缓存：{ ts, item }。ts 不变就不重复解密。 */
let latestCache = { ts: null, item: null };

function statusPayload() {
  let cfg = null;
  let cfgError = null;
  try { cfg = loadConfig({ resolveSecrets: false }); } catch (e) { cfgError = e.message; }
  // status 被面板高频轮询（2 秒一次）。留档是 DPAPI 密文，每轮都解一次等于每 2 秒起一个
  // PowerShell（实测单次 1.5~2s，面板直接卡住）。所以按 ts 缓存：只有出现新条目时才解一次，
  // 其余时间复用缓存值；更早的条目一律显示"已加密"占位。
  const rawHistory = readHistory({ maxAgeHours: 72, limit: 5, raw: true });
  const top = rawHistory[0] || null;
  if (top && top.ts !== latestCache.ts) {
    try {
      const [fresh] = readHistory({ maxAgeHours: 72, limit: 1 });
      latestCache = { ts: top.ts, item: fresh || null };
    } catch { latestCache = { ts: top.ts, item: null }; }
  }
  const history = rawHistory.map((it, i) => {
    if (i === 0 && latestCache.item && latestCache.item.ts === it.ts) return latestCache.item;
    return { ...it, code: maskEncrypted(it.code), subject: maskEncrypted(it.subject) };
  }).filter((it) => !isUnusable(it)); // 解密失败的占位符条目不进"最新码"，否则面板把提示文字当码显示
  let clipboardOk = false;
  try { clipboardOk = clipboardAvailable(); } catch { /* ignore */ }

  const hasConfigFile = !!findConfigFile();
  const hasEnv = !!(process.env.OTP2CLIP_USER || process.env.QQ_EMAIL_ACCOUNT);

  return {
    version: VERSION,
    ok: !!cfg,
    cfgError,
    accounts: cfg ? cfg.accounts.map(maskAccount) : [],
    hasConfigFile,
    hasEnv,
    clipboardOk,
    clipboard: cfg ? cfg.clipboard !== false : true,
    notify: cfg ? cfg.notify === true : false,
    autoPaste: cfg ? cfg.autoPaste === true : false,
    markSeen: cfg ? cfg.markSeen === true : false,
    maxAgeHours: cfg ? cfg.maxAgeHours : 24,
    minConfidence: cfg ? cfg.minConfidence : 0,
    proxy: cfg ? cfg.proxy : null,
    configFile: cfg?.configFile || null,
    historyCount: history.length,
    latest: history[0] || null,
    recent: history.slice(0, 5),
    platform: process.platform,
    uptime: Math.round(process.uptime()),
    historyFile: HISTORY_FILE,
  };
}

/** 从 config.json 原文读取（保留未知字段），用于编辑 */
function readRawConfig() {
  const file = findConfigFile();
  if (!file) return { accounts: [], clipboard: true, notify: true, markSeen: false, maxAgeHours: 24, minConfidence: 0, autoPaste: false, pollFallbackSeconds: 60 };
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      ...raw,
      // 账号字段只做"可编辑字段"的规范化取值，其余原样保留——旧实现只输出白名单，
      // 用户经面板保存一次配置，oauth2 token、自定义 imap、markSeen 之外的自定义键
      // 全部静默丢失（等于把账号改残了）。现在以 raw 为底，只覆盖已知可编辑字段。
      accounts: (raw.accounts || []).map((a) => ({
        ...a,
        name: a.name || '',
        provider: a.provider || guessProvider(a.user || '') || 'custom',
        user: a.user || a.account || a.email || '',
        secret: a.secret || a.authCode || a.appPassword || a.password ? '••••••••' : '',
        secretRef: (a.secret || a.authCode || a.appPassword || '').startsWith?.('sec:') ? a.secret : '',
        auth: a.auth || '',
        markSeen: a.markSeen,
        proxy: a.proxy || '',
        imapHost: a.imap?.host || '',
        imapPort: a.imap?.port || '',
      })),
    };
  } catch (e) {
    return { _error: e.message, accounts: [] };
  }
}

function writeConfigFile(obj) {
  const file = findConfigFile() || path.join(HOME_DIR, 'config.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // 原子写：临时文件 + 重命名
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
  return file;
}

/** 打码占位符：前端拿到的是这个，不是真凭证 */
export const SECRET_MASK = '••••••••';

/**
 * 把 UI 送来的打码 secret 还原成真实值（v1.5.0）。
 *
 * 旧实现按**数组下标**回填：`merged.accounts[i]` 对应 `raw.accounts[i]`。
 * 只要用户删掉一个账号或调整顺序，后面的 secret 就会整体错位——
 * A 的授权码被写进 B 的账号，属于"静默串号"。现在改为按身份（user/name）匹配。
 */
export function restoreMaskedSecrets(accounts, rawAccounts) {
  const keyOf = (a) => String(a?.user || a?.account || a?.email || a?.name || '').toLowerCase();
  const byKey = new Map((rawAccounts || []).map((a) => [keyOf(a), a]));
  return (accounts || []).map((a) => {
    if (!a || a.secret !== SECRET_MASK) return a;
    const src = byKey.get(keyOf(a));
    const { secret, ...rest } = a; // eslint-disable-line no-unused-vars
    const real = src ? (src.secret || src.authCode || src.appPassword || src.password || '') : '';
    // 找不到原账号（例如前端凭空造了一条）就留空，绝不猜测性地塞别人的凭证
    return real ? { ...rest, secret: real } : rest;
  });
}

/** SSE 客户端集合 */
const sseClients = new Set();
let lastHistoryTs = '';

/* ── 本机来源校验（v1.5.0）─────────────────────────────────────────
 * 之前这里只有一句注释声称"简单 CSRF 防护"，实际一行校验都没有：
 *   POST /api/copy   + Content-Type: text/plain  → 任意网页可改写你的剪贴板
 *   POST /api/account + 同样手法 → 可往 config.json 塞一个攻击者邮箱
 * 现在落实三道闸：
 *   ① Host 必须是回环名（挡 DNS rebinding）
 *   ② 非 GET 请求的 Origin 必须是本面板自己（挡跨站写操作）
 *   ③ 非 GET 请求必须是 application/json（挡浏览器"简单请求"，不触发预检就没法冒充）
 */
const ALLOWED_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function splitHostHeader(raw) {
  let hostname = raw;
  let portPart = '';
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    hostname = raw.slice(0, end + 1);
    portPart = raw.slice(end + 1).replace(/^:/, '');
  } else {
    const i = raw.lastIndexOf(':');
    if (i > -1) { hostname = raw.slice(0, i); portPart = raw.slice(i + 1); }
  }
  return { hostname, portPart };
}

function hostAllowed(req, port) {
  const raw = req.headers.host;
  if (!raw) return true; // HTTP/1.0 不带 Host
  const { hostname, portPart } = splitHostHeader(raw);
  if (!ALLOWED_HOSTS.has(hostname.toLowerCase())) return false;
  if (portPart && Number(portPart) !== port) return false;
  return true;
}

function originAllowed(req, port) {
  const origin = req.headers.origin;
  if (!origin) return true; // 同源导航 / 非浏览器客户端不带 Origin
  try {
    const u = new URL(origin);
    const p = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
    return ALLOWED_HOSTS.has(u.hostname.toLowerCase()) && p === port;
  } catch {
    return false;
  }
}

function isJsonContentType(req) {
  const ct = String(req.headers['content-type'] || '').toLowerCase();
  return ct.startsWith('application/json');
}

function broadcast(event) {
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of sseClients) {
    try { res.write(payload); } catch { sseClients.delete(res); }
  }
}

/** 启动后轮询历史文件，把新条目推给 SSE 客户端（2s 粒度足够）
 *
 * 注意：轮询走 raw（不解密）。历史码现在是 DPAPI 密文，解密要起 PowerShell，
 * 每 2 秒解一次会把 CPU 烧穿——所以只在"发现新条目"时解一次。
 */
function watchHistory() {
  setInterval(() => {
    // 没有 SSE 客户端就别轮询：面板没开时每 2 秒读一次历史文件纯属空转。
    if (sseClients.size === 0) return;
    try {
      const rawItems = readHistory({ maxAgeHours: 72, limit: 1, raw: true });
      const rawTop = rawItems[0];
      if (rawTop && rawTop.ts && rawTop.ts !== lastHistoryTs) {
        if (lastHistoryTs !== '') {
          const [item] = readHistory({ maxAgeHours: 72, limit: 1 });
          if (item) broadcast({ type: 'code', item });
        }
        lastHistoryTs = rawTop.ts;
      }
    } catch { /* ignore */ }
  }, 2000).unref?.();
}

async function handleApi(req, res, url) {
  const p = url.pathname;

  if (p === '/api/status' && req.method === 'GET') {
    return json(res, 200, statusPayload());
  }

  if (p === '/api/history' && req.method === 'GET') {
    const hours = Number(url.searchParams.get('hours') || 72);
    const limit = Number(url.searchParams.get('limit') || 50);
    return json(res, 200, { items: readHistory({ maxAgeHours: hours, limit }) });
  }

  if (p === '/api/config' && req.method === 'GET') {
    return json(res, 200, readRawConfig());
  }

  if (p === '/api/config' && req.method === 'PUT') {
    try {
      const body = await readBody(req);
      // 允许部分更新：合并到现有
      const current = readRawConfig();
      // config.json 解析失败时绝不能写：旧实现会把 _error 抹掉后整体覆盖，
      // 等于用户文件损坏时一键清空全部账号。宁可拒绝保存，让用户先修文件。
      if (current._error) {
        return json(res, 409, {
          ok: false,
          error: `config.json 解析失败（${current._error}）。为避免覆盖你的配置，保存被拒绝：请先修复该文件。`,
        });
      }
      const merged = { ...current, ...body, _error: undefined };
      delete merged._error;
      // 打码占位的 secret 不写回（按身份还原，不按下标，避免换序/删除导致串号）
      if (Array.isArray(merged.accounts)) {
        const file = findConfigFile();
        let rawAccounts = [];
        if (file) {
          try { rawAccounts = JSON.parse(fs.readFileSync(file, 'utf8')).accounts || []; } catch { /* ignore */ }
        }
        merged.accounts = restoreMaskedSecrets(merged.accounts, rawAccounts);
      }
      const file = writeConfigFile(merged);
      logger.info(`配置已保存: ${file}`);
      return json(res, 200, { ok: true, file });
    } catch (e) {
      return json(res, 400, { ok: false, error: e.message });
    }
  }

  if (p === '/api/providers' && req.method === 'GET') {
    const list = Object.entries(PROVIDERS).map(([key, v]) => ({
      key,
      name: v.name,
      auth: v.auth,
      host: v.imap?.host,
      port: v.imap?.port,
      hint: v.hint || '',
    }));
    return json(res, 200, { providers: list });
  }

  if (p === '/api/extract' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const subject = body.subject || '';
      const text = body.text || body.body || '';
      const hit = extractCode(subject, stripHtml(text), body.extract || {});
      return json(res, 200, { hit });
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }

  if (p === '/api/copy' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const code = String(body.code || '').trim();
      if (!code) return json(res, 400, { ok: false, error: 'code 为空' });
      const r = copyDetailed(code);
      return json(res, 200, {
        ok: r.ok,
        via: r.via,
        reason: r.reason,
        error: r.ok ? undefined
          : r.reason === 'no-backend' ? '系统里没有可用的剪贴板工具（Windows 需 clip.exe，macOS 需 pbcopy，Linux 需 wl-copy/xclip/xsel）'
            : '剪贴板工具存在但写入失败，通常是图形会话已断开（检查 DISPLAY / WAYLAND_DISPLAY）',
      });
    } catch (e) {
      return json(res, 500, { ok: false, error: e.message });
    }
  }

  if (p === '/api/account' && req.method === 'POST') {
    // 向导添加账号：写入 config.json
    try {
      const body = await readBody(req);
      const user = String(body.user || '').trim();
      const secret = String(body.secret || '').trim();
      if (!user || !secret) return json(res, 400, { ok: false, error: '邮箱与凭证都必填' });
      const provider = body.provider || guessProvider(user) || 'custom';
      const preset = PROVIDERS[provider] || PROVIDERS.custom;
      const current = readRawConfig();
      if (current._error) {
        return json(res, 409, {
          ok: false,
          error: `config.json 解析失败（${current._error}）。为避免覆盖你的配置，写入被拒绝：请先修复该文件。`,
        });
      }
      const accounts = Array.isArray(current.accounts) ? [...current.accounts] : [];
      // v1.5.4：向导默认把凭证存进密钥库，config.json 只留 sec: 引用。
      // 旧代码即使前端传 useSecretStore 也只写了个 `sec:名字` 却没有真正入库，
      // 结果下次登录必然失败——这比发明文更坑，所以这里改成"写引用前先入库"。
      let storedSecret = secret;
      if (!secret.startsWith('sec:') && body.useSecretStore !== false) {
        const secretName = String(body.secretName || `acct-${user.replace(/[^A-Za-z0-9._@-]/g, '_')}`);
        setSecret(secretName, secret);
        storedSecret = `sec:${secretName}`;
      }
      const entry = {
        name: body.name || user,
        provider,
        user,
        secret: storedSecret,
      };
      if (provider === 'custom' && body.imapHost) {
        entry.imap = { host: body.imapHost, port: Number(body.imapPort || 993), secure: true };
      }
      // 同名替换，否则追加
      const idx = accounts.findIndex((a) => a.user === user || (body.name && a.name === body.name));
      if (idx >= 0) accounts[idx] = entry; else accounts.push(entry);
      const file = writeConfigFile({ ...current, accounts, _error: undefined });
      return json(res, 200, { ok: true, file, provider, providerName: preset.name, hint: preset.hint || '' });
    } catch (e) {
      return json(res, 400, { ok: false, error: e.message });
    }
  }

  if (p === '/api/events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(`data: ${JSON.stringify({ type: 'hello', ts: Date.now() })}\n\n`);
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  return json(res, 404, { error: 'not found' });
}

function serveStatic(req, res, url) {
  let rel = url.pathname === '/' ? '/index.html' : url.pathname;
  // 防目录穿越
  rel = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  const file = path.join(UI_DIR, rel);
  if (!file.startsWith(UI_DIR)) {
    res.writeHead(403); res.end('forbidden'); return;
  }
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    const ext = path.extname(file);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=300',
    });
    res.end(buf);
  });
}

/**
 * 启动控制面板服务（仅绑定 127.0.0.1）。
 * 端口被占用时自动向上寻找空闲端口（最多 +20）。
 * @returns {Promise<{server: import('node:http').Server, port: number, url: string}>}
 */
export function startUiServer({ port = 8765, host = '127.0.0.1', maxTries = 20 } = {}) {
  watchHistory();
  let boundPort = 0;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://${host}:${boundPort || port}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // 本机专用：Host / Origin / Content-Type 三道闸（见上方注释）
    if (!hostAllowed(req, boundPort || port)) {
      return json(res, 403, { error: 'host not allowed' });
    }
    const isWrite = req.method !== 'GET' && req.method !== 'HEAD';
    if (isWrite) {
      if (!originAllowed(req, boundPort || port)) {
        return json(res, 403, { error: 'origin not allowed' });
      }
      if (!isJsonContentType(req)) {
        return json(res, 415, { error: 'content-type must be application/json' });
      }
    }
    if (url.pathname.startsWith('/api/')) {
      handleApi(req, res, url).catch((e) => {
        try { json(res, 500, { error: e.message }); } catch { /* ignore */ }
      });
      return;
    }
    serveStatic(req, res, url);
  });

  return new Promise((resolve, reject) => {
    let tries = 0;
    let cur = port;

    function tryListen() {
      server.once('error', (e) => {
        if ((e.code === 'EADDRINUSE' || e.code === 'EACCES') && tries < maxTries) {
          tries += 1;
          cur = port + tries;
          tryListen();
        } else {
          reject(e);
        }
      });
      server.listen(cur, host, () => {
        const realPort = server.address()?.port ?? cur;
        boundPort = realPort;
        const url = `http://${host}:${realPort}`;
        logger.info(`控制面板已启动: ${url}${tries ? `（默认端口被占用，已顺延）` : ''}`);
        resolve({ server, port: realPort, url });
      });
    }
    tryListen();
  });
}

export { statusPayload, VERSION };
