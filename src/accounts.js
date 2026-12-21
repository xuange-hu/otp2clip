/**
 * 账号批量导入（对齐 CodeInbox 的 CSV 导入，差距补充项）。
 * CSV 表头：provider,user,secret[,name]（user 亦可写 email；secret 亦可写 password/authcode）
 * 导入进 config.json（已存在同 user 账号则更新凭证，不产生重复）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { findConfigFile, HOME_DIR } from './config.js';
import { setSecret } from './secrets.js';

/**
 * 状态机 CSV 解析：支持带引号字段内的换行（`"a\nb"` 不被物理行切断）。
 * 旧实现按物理行 splitCsvLine，含换行的引号字段会碎成多行、每行都报
 * "列数不对"或直接丢字段——备注里带换行的导出文件导入必挂。
 */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cur += '"'; i += 1; } else inQ = false;
      } else if (ch === '\r') {
        // Excel 导出是 CRLF：引号内的换行统一成 LF，避免 \r 混进 secret 尾部
        if (text[i + 1] !== '\n') cur += '\n';
      } else cur += ch;
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === ',') {
      row.push(cur); cur = '';
    } else if (ch === '\n') {
      row.push(cur); rows.push(row); row = []; cur = '';
      // 处理 \r\n：CRLF 的 \r 会作为字段尾部字符混进值里
    } else if (ch !== '\r') {
      cur += ch;
    }
  }
  // 收尾：最后一行没有换行符时也要产出
  if (cur !== '' || row.length > 0) { row.push(cur); rows.push(row); }
  return rows;
}

function splitCsvLine(line) {
  // 单行场景（表头）直接走状态机，行为与旧实现一致
  return parseCsv(line + '\n').filter((r) => r.length > 1 || r[0] !== '')[0] || [];
}

export function parseAccountsCsv(text) {
  const rows = parseCsv(String(text).replace(/^\uFEFF/, ''));
  if (rows.length === 0) throw new Error('CSV 为空');
  const header = (rows[0] || []).map((h) => String(h || '').trim().toLowerCase());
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
  for (const cols of rows.slice(1)) {
    const user = String(cols[iU] || '').trim();
    if (!user) continue;
    out.push({
      provider: iP >= 0 ? String(cols[iP] || '').trim() || undefined : undefined,
      user,
      secret: iS >= 0 ? String(cols[iS] || '').trim() || undefined : undefined,
      name: iN >= 0 ? String(cols[iN] || '').trim() || undefined : undefined,
    });
  }
  if (out.length === 0) throw new Error('CSV 里没有有效账号行');
  return out;
}

/**
 * 把解析出的账号合并进 config.json，返回 {file, added, updated, encrypted}
 *
 * v1.5.4：默认把凭证写进密钥库（DPAPI / Keychain），config.json 只留 `sec:<name>`。
 * 之前默认发明文，等于把"README 推荐的加密引用"永远留在纸面上。
 * 需要明文时显式传 { encrypt: false }（供 `--plaintext` 使用）。
 */
export function importAccountsToConfig(accounts, configPath = null, { encrypt = true } = {}) {
  const file = configPath || findConfigFile(null) || path.join(HOME_DIR, 'config.json');
  let cfg = {};
  try {
    const raw = fs.readFileSync(file, 'utf8');
    // 文件存在但 JSON 损坏时，绝不能直接 `cfg = {}` 后写回——那等于把
    // proxy / minConfidence / extract 等全部设置一键清空，且没有任何提示。
    // 区分"文件不存在（新建，安全）"与"文件存在但损坏（拒绝覆盖，让用户先修）"。
    if (raw.trim()) cfg = JSON.parse(raw);
  } catch (e) {
    if (fs.existsSync(file)) {
      throw new Error(`config.json 已损坏，无法在不丢配置的前提下导入: ${e.message}。请先备份并修复该文件再导入`);
    }
  }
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
  // 原子写：直接覆盖的话，写入中途崩溃/断电会留下半个 JSON，整个 config.json
  // 报废、守护起不来。tmp + rename 保证读者要么看到旧完整内容、要么看到新完整内容。
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
  return { file, added, updated, encrypted };
}
