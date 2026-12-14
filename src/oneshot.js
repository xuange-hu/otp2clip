/**
 * 一次性取码 / 消息排查：连接邮箱 → 扫时间窗内邮件。
 * 供 `otp2clip get`（CI / 脚本场景）与 `otp2clip messages`（排查提取）使用。
 */
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { extractCode, stripHtml, meetsConfidence } from './extract.js';
import { imapTlsOptions } from './tls.js';
import { buildAuth } from './watcher.js';

/**
 * 列出最近邮件的检测结果（供 `otp2clip messages` 排查提取情况）。
 * @returns {Promise<Array<{date: Date, from: string, subject: string, code: string|null, via: string|null}>>}
 */
export async function listRecentMessages(acc, cfg, opts = {}) {
  const maxAgeHours = opts.maxAgeHours ?? cfg.maxAgeHours ?? 24;
  const limit = opts.limit ?? 20;
  const auth = await buildAuth(acc);
  const client = new ImapFlow({
    host: acc.imap.host,
    port: acc.imap.port,
    secure: acc.imap.secure,
    auth,
    logger: false,
    socketTimeout: 30000,
    proxy: acc.proxy || cfg.proxy || undefined,
    tls: imapTlsOptions(acc, cfg),
  });

  await client.connect();
  try {
    const lock = await client.getMailboxLock('INBOX');
    try {
      const since = new Date(Date.now() - maxAgeHours * 3600 * 1000);
      const uids = await client.search({ since }, { uid: true });
      if (!uids || uids.length === 0) return [];
      const sorted = [...uids].sort((x, y) => y - x).slice(0, limit);
      const rows = [];
      for await (const msg of client.fetch(sorted, { source: true, internalDate: true }, { uid: true })) {
        try {
          const parsed = await simpleParser(msg.source);
          const subject = parsed.subject || '';
          const body = parsed.text || stripHtml(parsed.html || '');
          const hit = extractCode(subject, body, cfg.extract);
          rows.push({
            date: msg.internalDate || parsed.date || new Date(0),
            from: parsed.from?.value?.[0]?.address || '',
            subject,
            code: hit ? hit.code : null,
            via: hit ? hit.via : null,
            confidence: hit ? hit.confidence : null,
          });
        } catch { /* 坏信跳过 */ }
      }
      rows.sort((a, b) => b.date - a.date);
      return rows;
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
}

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
    proxy: acc.proxy || cfg.proxy || undefined,
    tls: imapTlsOptions(acc, cfg),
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
          if (hit && meetsConfidence(hit, cfg.minConfidence)) {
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
