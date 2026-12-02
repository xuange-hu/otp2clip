/**
 * 验证码历史留档（对齐 OpenOTP 的"最近验证码"能力）。
 * 每次投递验证码时追加一条记录，默认保留 72h，最多 200 条。
 * 仅存码值 + 元信息，不存邮件正文。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HISTORY_FILE = path.join(os.homedir(), '.otp2clip', 'history.jsonl');
const MAX_AGE_MS = 72 * 3600 * 1000;
const MAX_ITEMS = 200;

export function appendHistory(record) {
  try {
    fs.mkdirSync(path.dirname(HISTORY_FILE), { recursive: true });
    const item = {
      code: record.code,
      account: record.account || '',
      from: record.from || '',
      subject: (record.subject || '').slice(0, 80),
      ts: record.ts || new Date().toISOString(),
    };
    fs.appendFileSync(HISTORY_FILE, JSON.stringify(item) + '\n', 'utf8');
  } catch { /* ignore */ }
}

export function readHistory({ maxAgeHours = 72, limit = 20 } = {}) {
  let lines;
  try { lines = fs.readFileSync(HISTORY_FILE, 'utf8').split('\n').filter(Boolean); } catch { return []; }
  const cutoff = Date.now() - maxAgeHours * 3600 * 1000;
  const items = [];
  for (const line of lines) {
    try {
      const item = JSON.parse(line);
      if (new Date(item.ts || 0).getTime() >= cutoff) items.push(item);
    } catch { /* skip */ }
  }
  return items.slice(-limit).reverse(); // 最新在前
}

/** 截断过期/超量条目（append 时顺手做） */
export function pruneHistory() {
  let lines;
  try { lines = fs.readFileSync(HISTORY_FILE, 'utf8').split('\n').filter(Boolean); } catch { return; }
  const cutoff = Date.now() - MAX_AGE_MS;
  const kept = [];
  for (const line of lines) {
    try {
      const item = JSON.parse(line);
      if (new Date(item.ts || 0).getTime() >= cutoff) kept.push(line);
    } catch { /* drop malformed */ }
  }
  const trimmed = kept.slice(-MAX_ITEMS);
  try { fs.writeFileSync(HISTORY_FILE, trimmed.join('\n') + (trimmed.length ? '\n' : ''), 'utf8'); } catch { /* ignore */ }
}

export { HISTORY_FILE };
