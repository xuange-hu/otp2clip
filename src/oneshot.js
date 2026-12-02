/**
 * 一次性取码：连接邮箱 → 扫时间窗内邮件 → 返回最新一个验证码。
 * 供 `otp2clip get`（CI / 脚本场景）使用，取完即断开，不留常驻。
 */
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { extractCode, stripHtml } from './extract.js';
import { buildAuth } from './watcher.js';

/** 从若干命中中取日期最新的一个 */
export function pickLatest(hits) {
  if (!hits || hits.length === 0) return null;
  return hits.reduce((a, b) => (new Date(b.date || 0) > new Date(a.date || 0) ? b : a));
}

/**
 * @param {object} acc 账号（loadConfig 产物）
 * @param {object} cfg 全局配置
 * @param {{maxAgeHours?: number, scanLimit?: number}} [opts]
 * @returns {Promise<{code: string, subject: string, from: string, date: Date}|null>}
 */
export async function getLatestCode(acc, cfg, opts = {}) {
  const maxAgeHours = opts.maxAgeHours ?? cfg.maxAgeHours ?? 24;
  const scanLimit = opts.scanLimit ?? 20;
  const auth = await buildAuth(acc);
  const client = new ImapFlow({
    host: acc.imap.host,
    port: acc.imap.port,
    secure: acc.imap.secure,
    auth,
    logger: false,
    socketTimeout: 30000,
    tls: { rejectUnauthorized: true },
  });

  await client.connect();
  try {
    const lock = await client.getMailboxLock('INBOX');
    try {
      const since = new Date(Date.now() - maxAgeHours * 3600 * 1000);
      const uids = await client.search({ since }, { uid: true });
      if (!uids || uids.length === 0) return null;
      // 从最新的往回扫，命中即可能提前返回
      const sorted = [...uids].sort((x, y) => y - x).slice(0, scanLimit);
      const hits = [];
      for await (const msg of client.fetch(sorted, { source: true, internalDate: true }, { uid: true })) {
        try {
          const parsed = await simpleParser(msg.source);
          const subject = parsed.subject || '';
          const body = parsed.text || stripHtml(parsed.html || '');
          const hit = extractCode(subject, body, cfg.extract);
          if (hit) {
            hits.push({
              code: hit.code,
              subject,
              from: parsed.from?.value?.[0]?.address || '',
              date: msg.internalDate || parsed.date || new Date(0),
            });
          }
        } catch { /* 坏信跳过 */ }
      }
      return pickLatest(hits);
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
}
