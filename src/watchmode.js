/**
 * watch 模式：等待"下一封"验证码邮件到达（供 E2E / 脚本等待场景）。
 * 与 get 的区别：get 取已有的最新码；watch 从现在开始等新码。
 * 支持 IDLE 推送（秒级）或轮询，超时返回 null。
 */
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { extractCode, stripHtml, meetsConfidence } from './extract.js';
import { imapTlsOptions } from './tls.js';
import { buildAuth } from './watcher.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {object} acc 账号
 * @param {object} cfg 全局配置
 * @param {{timeoutMs?: number, scanLimit?: number, onProgress?: (t:string)=>void, proxy?: string}} [opts]
 * @returns {Promise<{code: string, subject: string, from: string, date: Date}|null>}
 */
export async function watchForCode(acc, cfg, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 120000;
  const deadline = Date.now() + timeoutMs;
  const auth = await buildAuth(acc);
  const client = new ImapFlow({
    host: acc.imap.host,
    port: acc.imap.port,
    secure: acc.imap.secure,
    auth,
    logger: false,
    socketTimeout: 0,
    proxy: opts.proxy || acc.proxy || cfg.proxy || undefined,
    tls: imapTlsOptions(acc, cfg),
  });

  await client.connect();
  const lock = await client.getMailboxLock('INBOX');
  const supportsIdle = client.capabilities.has('IDLE');

  // 记录当前最大 UID：只认之后到达的新邮件
  const uidsNow = await client.search({ all: true }, { uid: true }).catch(() => []);
  const seen = new Set(uidsNow || []);
  let found = null;

  async function drainNew() {
    if (found) return;
    const uids = await client.search({ all: true }, { uid: true }).catch(() => []);
    const fresh = (uids || []).filter((u) => !seen.has(u)).sort((x, y) => x - y);
    for (const u of fresh) seen.add(u);
    if (fresh.length === 0) return;
    try {
      for await (const msg of client.fetch(fresh, { source: true, internalDate: true }, { uid: true })) {
        if (found) return;
        try {
          const parsed = await simpleParser(msg.source);
          const subject = parsed.subject || '';
          const body = parsed.text || stripHtml(parsed.html || '');
          const hit = extractCode(subject, body, cfg.extract);
          if (hit && meetsConfidence(hit, cfg.minConfidence)) {
            found = {
              code: hit.code,
              subject,
              from: parsed.from?.value?.[0]?.address || '',
              date: msg.internalDate || parsed.date || new Date(),
            };
            return;
          }
        } catch { /* 单条坏信跳过：fetch 迭代中途抛错会打断整个等待循环，坏信不该有这种杀伤力 */ }
      }
    } catch (e) {
      // 整批 fetch 失败（连接抖动）同样不致命：等待循环继续，下轮再试
      await sleep(1000);
    }
  }

  try {
    opts.onProgress?.(`等待验证码邮件中（${supportsIdle ? 'IDLE 推送' : '轮询'}，超时 ${Math.round(timeoutMs / 1000)}s）…`);
    await drainNew(); // 先看一眼有没有刚好在建立连接瞬间到达的
    while (!found && Date.now() < deadline) {
      if (supportsIdle) {
        await Promise.race([
          client.idle().catch(() => {}),
          sleep(Math.min(30000, Math.max(1000, deadline - Date.now()))),
        ]);
      } else {
        await client.noop().catch(() => {});
        await sleep(Math.min(5000, Math.max(1000, deadline - Date.now())));
      }
      await drainNew();
    }
    return found;
  } finally {
    try { lock.release(); } catch { /* ignore */ }
    await client.logout().catch(() => {});
  }
}
