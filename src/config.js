/**
 * 配置装载：config.json + .env + 环境变量，多账号。
 *
 * 账号解析优先级（每个账号）：
 *   provider 预设 → 账号内 imap{} 覆盖 → 账号内 auth 字段覆盖
 * 凭证字段别名：secret / authCode / appPassword / password 都接受。
 * OAuth2：oauth2: { accessToken, refreshToken, clientId, clientSecret?, tokenUrl? }
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PROVIDERS, guessProvider } from './providers.js';
import { resolveSecretRef } from './secrets.js';

export const HOME_DIR = path.join(os.homedir(), '.otp2clip');

/** 读取 .env（简单 KEY=VALUE），不覆盖已存在的环境变量 */
export function loadDotEnv(file) {
  const candidates = file ? [file] : [path.join(process.cwd(), '.env'), path.join(HOME_DIR, '.env')];
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;
    for (const raw of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!m) continue;
      let v = m[2].trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (!process.env[m[1]]) process.env[m[1]] = v;
    }
  }
}

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}

/** 找 config.json：--config > cwd > ~/.otp2clip */
export function findConfigFile(explicit) {
  const candidates = explicit
    ? [explicit]
    : [path.join(process.cwd(), 'config.json'), path.join(HOME_DIR, 'config.json')];
  for (const p of candidates) if (fs.existsSync(p)) return p;
  return null;
}

function normalizeAccount(raw, idx, { resolveSecrets = true } = {}) {
  const user = raw.user || raw.account || raw.email;
  if (!user) throw new Error(`accounts[${idx}] 缺少 user 字段`);
  const providerKey = raw.provider || guessProvider(user) || 'custom';
  const preset = PROVIDERS[providerKey] || PROVIDERS.custom;

  // "sec:<name>" 引用加密密钥库；普通字符串 / 明文直接使用
  const rawSecret = raw.secret ?? raw.authCode ?? raw.appPassword ?? raw.password ?? null;
  let secret = rawSecret;
  if (typeof rawSecret === 'string' && rawSecret.startsWith('sec:')) {
    // resolveSecrets=false：只读元信息（面板轮询、doctor 概览）时不要解密——
    // DPAPI 解密要起 PowerShell（本机约 1.5~2s），每 2 秒轮询一次会把面板拖成幻灯片。
    if (resolveSecrets) {
      try {
        secret = resolveSecretRef(rawSecret, { pin: process.env.OTP2CLIP_PIN || undefined });
      } catch (e) {
        throw new Error(`账号 ${user}: ${e.message}`);
      }
    }
  }
  const imap = {
    host: raw.imap?.host || preset.imap?.host || null,
    port: Number(raw.imap?.port || preset.imap?.port || 993),
    secure: raw.imap?.secure ?? preset.imap?.secure ?? true,
  };
  if (!imap.host) {
    throw new Error(`账号 ${user}：provider=custom 必须给出 imap.host / imap.port`);
  }

  return {
    id: raw.name || `${providerKey}-${idx}`,
    name: raw.name || user,
    user,
    provider: providerKey,
    providerName: preset.name,
    secret,
    // 记住"这条凭证来自密钥库引用"这件事：面板/doctor 靠它如实显示存储方式，
    // 否则解密后只剩明文串，界面上会误报成 plaintext。
    secretRef: typeof rawSecret === 'string' && rawSecret.startsWith('sec:') ? rawSecret : undefined,
    oauth2: raw.oauth2 || null,
    imap,
    auth: raw.auth || preset.auth,
    markSeen: raw.markSeen, // undefined → 用全局配置
    proxy: raw.proxy || null, // 账号级代理（socks5://… / http://…），覆盖全局
    // 仅在该账号明确 allowInvalidCert 时放宽证书校验；global 兜底在调用处处理
    allowInvalidCert: raw.allowInvalidCert === true ? true : undefined,
  };
}

function accountsFromEnv() {
  const list = [];
  // 通用单账号：OTP2CLIP_*
  if (process.env.OTP2CLIP_USER) {
    list.push({
      name: 'default',
      provider: process.env.OTP2CLIP_PROVIDER || undefined,
      user: process.env.OTP2CLIP_USER,
      secret: process.env.OTP2CLIP_SECRET || process.env.OTP2CLIP_PASSWORD || undefined,
      imap: process.env.OTP2CLIP_IMAP_HOST
        ? {
          host: process.env.OTP2CLIP_IMAP_HOST,
          port: Number(process.env.OTP2CLIP_IMAP_PORT || 993),
          secure: process.env.OTP2CLIP_IMAP_SECURE !== 'false',
        }
        : undefined,
      oauth2: process.env.OTP2CLIP_ACCESS_TOKEN
        ? {
          accessToken: process.env.OTP2CLIP_ACCESS_TOKEN,
          refreshToken: process.env.OTP2CLIP_REFRESH_TOKEN,
          clientId: process.env.OTP2CLIP_CLIENT_ID,
          clientSecret: process.env.OTP2CLIP_CLIENT_SECRET,
          tokenUrl: process.env.OTP2CLIP_TOKEN_URL,
        }
        : undefined,
    });
  }
  // 与 qq-email skill 兼容：QQ_EMAIL_*
  if (process.env.QQ_EMAIL_ACCOUNT && process.env.QQ_EMAIL_AUTH_CODE) {
    list.push({
      name: 'qq-env',
      provider: 'qq',
      user: process.env.QQ_EMAIL_ACCOUNT,
      secret: process.env.QQ_EMAIL_AUTH_CODE,
    });
  }
  return list;
}

/**
 * @returns {{accounts: object[], extract: object, clipboard: boolean, notify: boolean,
 *            markSeen: boolean, pollFallbackSeconds: number, logFile: string|null, configFile: string|null}}
 */
export function loadConfig({ configPath = null, envFile = null, resolveSecrets = true } = {}) {
  loadDotEnv(envFile);
  const file = findConfigFile(configPath);
  const cfg = file ? readJson(file) : null;

  const rawAccounts = [
    ...(cfg?.accounts || []),
    ...accountsFromEnv(),
  ];
  const accounts = rawAccounts.map((a, i) => normalizeAccount(a, i, { resolveSecrets }));
  if (accounts.length === 0) {
    throw new Error(
      '未找到任何账号配置。提供 config.json（参考 config.example.json）' +
      '或设置环境变量 OTP2CLIP_USER / OTP2CLIP_SECRET（或 QQ_EMAIL_ACCOUNT / QQ_EMAIL_AUTH_CODE）。',
    );
  }

  return {
    accounts,
    extract: {
      extraPatterns: cfg?.extract?.extraPatterns || [],
      excludePatterns: cfg?.extract?.excludePatterns || [],
    },
    clipboard: cfg?.clipboard !== false,
    notify: cfg?.notify === true,
    markSeen: cfg?.markSeen === true,
    // Number('') === 0：config.json 里写成 "" 时旧实现扫描窗口直接归零，
    // 时间窗内一封邮件都搜不到。空值/非法值一律回退默认 24。
    maxAgeHours: Number(cfg?.maxAgeHours) > 0 ? Number(cfg.maxAgeHours) : 24,
    minConfidence: Number(cfg?.minConfidence || 0), // 0=不过滤；0.8=只信高置信命中
    autoPaste: cfg?.autoPaste === true, // 复制后自动向焦点窗口发 Ctrl+V（opt-in）
    ingestToken: cfg?.ingestToken || process.env.OTP2CLIP_INGEST_TOKEN || null,
    pollFallbackSeconds: Number(cfg?.pollFallbackSeconds || 60),
    proxy: cfg?.proxy || process.env.OTP2CLIP_PROXY || null, // 全局代理（imapflow 原生 SOCKS/HTTP CONNECT）
    // 全局放宽证书校验（校园网/企业邮箱自签证书场景）。默认 false，账号级可覆盖
    allowInvalidCert: cfg?.allowInvalidCert === true,
    logFile: cfg?.logFile || path.join(HOME_DIR, 'otp2clip.log'),
    configFile: file,
  };
}

/** OAuth2 access token 刷新（Google / Microsoft 标准 token endpoint） */
export async function refreshAccessToken(oauth2, provider = '') {
  if (!oauth2?.refreshToken) return oauth2?.accessToken || null;
  // 优先显式 tokenUrl；否则按 provider 判定（启发式猜 clientId 极不可靠）
  const isMs = /^(outlook|hotmail|live|microsoft|office365|exchange)$/.test(provider)
    || /microsoft|msal|outlook/i.test(oauth2.clientId || '');
  const tokenUrl = oauth2.tokenUrl
    || (isMs
      ? 'https://login.microsoftonline.com/common/oauth2/v2.0/token'
      : 'https://oauth2.googleapis.com/token');
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: oauth2.refreshToken,
    client_id: oauth2.clientId || '',
  });
  if (oauth2.clientSecret) body.set('client_secret', oauth2.clientSecret);

  const res = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const json = await res.json();
  if (!res.ok || !json.access_token) {
    throw new Error(`OAuth2 token 刷新失败: ${json.error || res.status} ${json.error_description || ''}`);
  }
  oauth2.accessToken = json.access_token;
  return json.access_token;
}
