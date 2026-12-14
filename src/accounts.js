/**
 * 账号批量导入（对齐 CodeInbox 的 CSV 导入，差距补充项）。
 * CSV 表头：provider,user,secret[,name]（user 亦可写 email；secret 亦可写 password/authcode）
 * 导入进 config.json（已存在同 user 账号则更新凭证，不产生重复）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { findConfigFile, HOME_DIR } from './config.js';
import { setSecret } from './secrets.js';

function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i += 1; } else inQ = false;
      } else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

export function parseAccountsCsv(text) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length === 0) throw new Error('CSV 为空');
  const header = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const col = (...names) => {
    for (const n of names) {
      const i = header.indexOf(n);
      if (i >= 0) return i;
    }
    return -1;
  };
  const iP = col('provider', '服务商');
  const iU = col('user', 'email', 'account', '账号');
  const iS = col('secret', 'password', 'authcode', 'auth_code', '授权码');
  const iN = col('name', '名称');
  if (iU < 0) throw new Error('CSV 表头必须含 user 列（可选 provider, secret, name）');
  const out = [];
  for (const line of lines.slice(1)) {
    const cols = splitCsvLine(line);
    const user = (cols[iU] || '').trim();
    if (!user) continue;
    out.push({
      provider: iP >= 0 ? (cols[iP] || '').trim() || undefined : undefined,
      user,
      secret: iS >= 0 ? (cols[iS] || '').trim() || undefined : undefined,
      name: iN >= 0 ? (cols[iN] || '').trim() || undefined : undefined,
    });
  }
  if (out.length === 0) throw new Error('CSV 里没有有效账号行');
  return out;
}

/**
 * 把解析出的账号合并进 config.json，返回 {file, added, updated, encrypted}
 *
 * v1.5.1：默认把凭证写进密钥库（DPAPI / Keychain），config.json 只留 `sec:<name>`。
 * 之前默认发明文，等于把"README 推荐的加密引用"永远留在纸面上。
 * 需要明文时显式传 { encrypt: false }（供 `--plaintext` 使用）。
 */
export function importAccountsToConfig(accounts, configPath = null, { encrypt = true } = {}) {
  const file = configPath || findConfigFile(null) || path.join(HOME_DIR, 'config.json');
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* 新建 */ }
  if (!Array.isArray(cfg.accounts)) cfg.accounts = [];
  let added = 0;
  let updated = 0;
  let encrypted = 0;
  for (const acc of accounts) {
    const idx = cfg.accounts.findIndex((a) => (a.user || a.email) === acc.user);
    let secret = acc.secret;
    if (secret && encrypt && !String(secret).startsWith('sec:')) {
      const name = `acct-${String(acc.user).replace(/[^A-Za-z0-9._@-]/g, '_')}`;
      setSecret(name, secret);
      secret = `sec:${name}`;
      encrypted += 1;
    }
    const rec = { provider: acc.provider, user: acc.user, secret };
    if (acc.name) rec.name = acc.name;
    if (idx >= 0) {
      cfg.accounts[idx] = { ...cfg.accounts[idx], ...rec, secret: secret || cfg.accounts[idx].secret };
      updated += 1;
    } else {
      cfg.accounts.push(rec);
      added += 1;
    }
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  return { file, added, updated, encrypted };
}
