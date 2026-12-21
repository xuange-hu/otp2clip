/**
 * 验证码历史留档（对齐 OpenOTP 的"最近验证码"能力）。
 * 每次投递验证码时追加一条记录，默认保留 72h，最多 200 条。
 * 仅存码值 + 元信息，不存邮件正文。
 *
 * v1.5.4：码值与主题默认加密落盘（Windows DPAPI，绑定当前用户）。
 * 原因：history.jsonl 原本是明文，同一台机器上任何以你身份运行的进程
 * 都能直接读到 72 小时内的全部验证码。加密后只有当前 Windows 用户能解。
 * 明确要明文（调试/迁移）时设置 OTP2CLIP_HISTORY_PLAINTEXT=1。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptText, decryptTextMany } from './secrets.js';

/** 路径在调用时解析：允许测试用 OTP2CLIP_HISTORY_FILE 隔离，避免动真实留档 */
export function historyFile() {
  return process.env.OTP2CLIP_HISTORY_FILE || path.join(os.homedir(), '.otp2clip', 'history.jsonl');
}
/** 默认留档路径（面板展示用；真实读写走 historyFile()，可被环境变量覆盖） */
export const HISTORY_FILE = path.join(os.homedir(), '.otp2clip', 'history.jsonl');
const MAX_AGE_MS = 72 * 3600 * 1000;
const MAX_ITEMS = 200;
const PLAINTEXT = process.env.OTP2CLIP_HISTORY_PLAINTEXT === '1';
const ENC_PREFIX = 'enc:';

function encryptField(value) {
  if (PLAINTEXT || !value) return value;
  const blob = encryptText(String(value));
  return blob ? `${ENC_PREFIX}${blob}` : value; // 无后端可用则退回明文（Linux 无钥匙串）
}

export function appendHistory(record) {
  try {
    fs.mkdirSync(path.dirname(historyFile()), { recursive: true });
    const item = {
      code: encryptField(record.code),
      account: record.account || '',
      from: record.from || '',
      subject: encryptField((record.subject || '').slice(0, 80)),
      ts: record.ts || new Date().toISOString(),
    };
    fs.appendFileSync(historyFile(), JSON.stringify(item) + '\n', 'utf8');
  } catch { /* ignore */ }
}

/** 把一条记录里的加密字段解出来（批量解密，一次进程） */
function decryptItems(items) {
  const fields = [];
  const pointers = [];
  for (const it of items) {
    for (const key of ['code', 'subject']) {
      const v = it[key];
      if (typeof v === 'string' && v.startsWith(ENC_PREFIX)) {
        fields.push(v.slice(ENC_PREFIX.length));
        pointers.push([it, key]);
      }
    }
  }
  if (fields.length === 0) return items;
  const plain = decryptTextMany(fields);
  // 只把"自己解密失败"的条目标记为不可用。旧实现（v1.6.0 引入的回归）只要
  // 有任意一个字段失败就把 items 里所有条目都打上 __undecryptable——
  // 一条坏记录（如换机后无法解密的旧留档）会连坐整批，解密成功的好码
  // 也被 CLI --raw / 托盘 / 热键判为"拿不到码"，功能整体瘫痪。
  const badItems = new Set();
  pointers.forEach(([it, key], i) => {
    const ok = plain[i] != null;
    if (!ok) {
      it[key] = PLACEHOLDER_TEXT;
      badItems.add(it);
    } else {
      it[key] = plain[i];
    }
  });
  // 标记"这条的解密失败"：调用方（CLI --raw、托盘、热键）必须把它当"没有码"，
  // 绝不能把占位符文本当成验证码输出或粘贴。
  for (const it of badItems) it.__undecryptable = true;
  return items;
}

/** 占位符判定：解密失败时 decryptItems 填入的固定文本 */
export const PLACEHOLDER_TEXT = '（无法解密：非本用户/非本机）';

/** 某条记录是否"拿不到真码"（解密失败或本来就是占位符） */
export function isUnusable(item) {
  if (!item) return true;
  if (item.__undecryptable) return true;
  return item.code === PLACEHOLDER_TEXT;
}

export function readHistory({ maxAgeHours = 72, limit = 20, raw = false } = {}) {
  let lines;
  try { lines = fs.readFileSync(historyFile(), 'utf8').split('\n').filter(Boolean); } catch { return []; }
  const cutoff = Date.now() - maxAgeHours * 3600 * 1000;
  const items = [];
  for (const line of lines) {
    try {
      const item = JSON.parse(line);
      if (new Date(item.ts || 0).getTime() >= cutoff) items.push(item);
    } catch { /* skip */ }
  }
  const picked = items.slice(-limit).reverse(); // 最新在前
  return raw ? picked : decryptItems(picked);
}

/** 截断过期/超量条目（append 时顺手做） */
export function pruneHistory() {
  let lines;
  try { lines = fs.readFileSync(historyFile(), 'utf8').split('\n').filter(Boolean); } catch { return; }
  const cutoff = Date.now() - MAX_AGE_MS;
  const kept = [];
  for (const line of lines) {
    try {
      const item = JSON.parse(line);
      if (new Date(item.ts || 0).getTime() >= cutoff) kept.push(line);
    } catch { /* drop malformed */ }
  }
  const trimmed = kept.slice(-MAX_ITEMS);
  try { fs.writeFileSync(historyFile(), trimmed.join('\n') + (trimmed.length ? '\n' : ''), 'utf8'); } catch { /* ignore */ }
}

/** 清空历史留档（`otp2clip history --clear`） */
export function clearHistory() {
  try { fs.rmSync(historyFile(), { force: true }); return true; } catch { return false; }
}

