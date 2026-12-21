/**
 * IMAP 监听核心：多账号并行，IDLE 实时推送（服务器不支持时自动退化为轮询）。
 *
 * 关键设计（也回答"邮箱客户端没打开怎么办"）：
 *   本模块自己就是一个只读迷你邮件客户端——它直连 IMAP 服务器，
 *   与用户装没装 Foxmail/Outlook/手机邮箱 App 完全无关。
 */
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extractCode, stripHtml, meetsConfidence } from './extract.js';
import { imapTlsOptions, isInsecureTls } from './tls.js';
import { copyToClipboard } from './clipboard.js';
import { sendPaste } from './autopaste.js';
import { notify } from './notify.js';
import { refreshAccessToken } from './config.js';
import { StateStore } from './state.js';
import { appendHistory, pruneHistory } from './history.js';
import { encryptText } from './secrets.js';
import * as logger from './log.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LAST_CODE_FILE = path.join(os.homedir(), '.otp2clip', 'last-code.txt');
// 跨重连的投递去重表（模块级，不随 session 重建而清空）
const recentDeliveries = new Map(); // key: `${accId}::${code}` -> 时间戳

/**
 * 把最新码写进 last-code.txt（DPAPI 加密落盘；无加密后端时退回明文）。
 * 供 watcher 投递与 ingest 桥接共用——两处都必须写，否则托盘/热键取不到 ingest 来的码。
 */
export function writeLastCode(code) {
  try {
    fs.mkdirSync(path.dirname(LAST_CODE_FILE), { recursive: true });
    const blob = encryptText(`${code}`);
    fs.writeFileSync(LAST_CODE_FILE, blob ? `enc:${blob}\n` : `${code}\n`, 'utf8');
  } catch { /* ignore */ }
}

export function buildAuth(acc) {
  if (acc.oauth2 && (acc.oauth2.accessToken || acc.oauth2.refreshToken)) {
    return refreshAccessToken(acc.oauth2, acc.provider)
      .then((accessToken) => ({ user: acc.user, accessToken }));
  }
  if (!acc.secret) {
    return Promise.reject(new Error(`账号 ${acc.user} 未配置凭证（secret/authCode/appPassword 或 oauth2）`));
  }
  return Promise.resolve({ user: acc.user, pass: acc.secret });
}

/** 单个账号的一轮会话（断线抛错，由 runAccount 重连） */
async function session(acc, cfg, state, hooks = {}) {
  const auth = await buildAuth(acc);
  const client = new ImapFlow({
    host: acc.imap.host,
    port: acc.imap.port,
    secure: acc.imap.secure,
    auth,
    logger: false,
    // socketTimeout 注意：库内部是 `Number(opt) || 默认值`，写 0 会被 || 吞掉、
    // 回落成 5 分钟硬超时（实测每 10 分钟必断一次）。这里显式给一个长值，
    // 并配合 maxIdleTime 让 IDLE 在服务器静默断开前主动返回，避免被动挨断。
    socketTimeout: Number(cfg.socketTimeoutMs) || 25 * 60 * 1000,
    maxIdleTime: Number(cfg.maxIdleMs) || 4 * 60 * 1000,
    proxy: acc.proxy || cfg.proxy || undefined,
    tls: imapTlsOptions(acc, cfg),
  });

  let draining = null;
  // 进程内认领集合：防止并发 drain（exists 事件 + 主循环）重复投递同一封
  const inFlight = new Set();
  let closed = false;
  client.on('error', (e) => logger.warn(`[${acc.name}] IMAP 错误: ${e.message}`));
  client.on('close', () => { closed = true; });

  await client.connect();
  logger.info(`[${acc.name}] 已连接 ${acc.imap.host}:${acc.imap.port}（${acc.user}）`);
  if (isInsecureTls(acc, cfg)) {
    logger.warn(`[${acc.name}] ⚠ 已放宽 TLS 证书校验（allowInvalidCert=true）：连接可能被中间人监听`);
  }
  // 注意：退避重置不在这里做。旧实现 connect 一成功就重置退避，密码错误时
  // buildAuth 抛错 → 5 秒重试一次，日志刷屏且服务商可能锁号。等首轮 drain 真跑通
  // （下面）再重置——能走到 drain 说明凭证可用。

  const lock = await client.getMailboxLock('INBOX');
  // UIDVALIDITY 变化（服务器重建文件夹）时 UID 会复用，必须清空本地记账
  state.ensureValidity(acc.id, client.mailbox?.uidValidity ?? null);
  const supportsIdle = client.capabilities.has('IDLE');
  const since = new Date(Date.now() - (cfg.maxAgeHours || 24) * 3600 * 1000);

  async function drain() {
    if (draining) return draining;
    draining = (async () => {
      try {
        // 按时间窗搜（而不是 seen:false）：邮件在手机/网页端被读过也照常提取
        const uids = await client.search({ since }, { uid: true });
        // 先"认领"再投递：并发 drain / 重连后重复 drain 时，第二次看到已记账的 UID 会跳过。
        // 若等到 fetch+解析完才 mark，两个并发 drain 会拿到同一批 todo 并各投一次。
        const todo = [];
        for (const u of (uids || []).sort((x, y) => x - y)) {
          if (!state.seen(acc.id, u) && !inFlight.has(u)) {
            inFlight.add(u);   // 进程内认领（跨重连仍有效）
            todo.push(u);
          }
        }
        if (todo.length === 0) return;
        for await (const msg of client.fetch(todo, { source: true }, { uid: true })) {
          const uid = msg.uid;
          if (uid === undefined) {
            // 极端时序下 fetch 迭代器可能给出无 uid 的条目。不能 `delete(undefined)`
            // ——认领集合里躺着的是真实 uid，删不掉会永远挡住该邮件。
            // 但也不能放行：没有 uid 就无法记账，重连后会再次被认领，必须挡下。
            logger.warn(`[${acc.name}] fetch 迭代器返回无 uid 条目，已跳过（认领集合保留真实 uid）`);
            continue;
          }
          try {
            const parsed = await simpleParser(msg.source);
            const subject = parsed.subject || '';
            const body = parsed.text || stripHtml(parsed.html || '');
            const hit = extractCode(subject, body, cfg.extract);
            state.mark(acc.id, uid); // 无论是否命中都记账，避免重复扫描
            if (hit && meetsConfidence(hit, cfg.minConfidence)) deliver(acc, hit, subject, parsed);
            else if (hit) logger.info(`[${acc.name}] 命中 ${hit.code} 但置信度 ${hit.confidence.toFixed(2)} < minConfidence，跳过`);
            if (acc.markSeen ?? cfg.markSeen) {
              // 仅在用户显式开启时回写已读（默认不动邮箱）
              await client.messageFlagsAdd(uid, ['\\Seen'], { uid: true }).catch(() => {});
            }
          } catch (e) {
            logger.warn(`[${acc.name}] 解析 UID ${uid} 失败: ${e.message}`);
            state.mark(acc.id, uid); // 坏信不重试，避免死循环
          } finally {
            inFlight.delete(uid);
          }
        }
      } finally {
        draining = null;
      }
    })();
    return draining;
  }

  function deliver(acc2, hit, subject, parsed) {
    const from = parsed.from?.value?.[0]?.address || parsed.from?.text || '';
    // 最后一道闸：同一 (账号, 码) 在 90 秒内只投递一次。
    // UID 账本 + inFlight 已挡掉绝大多数重复，但 IDLE 事件与主循环在极端时序下
    // 仍可能让同一封信走两遍（实测 5 秒内重复复制同一码）。重复复制虽不致命，
    // 但会把用户剪贴板里的新内容覆盖成旧码，体验上等同于出错。
    const dedupKey = `${acc2.id}::${hit.code}`;
    const now = Date.now();
    const prev = recentDeliveries.get(dedupKey);
    if (prev && now - prev < 90_000) {
      logger.info(`[${acc2.name}] 验证码 ${hit.code} 已在 ${Math.round((now - prev) / 1000)}s 前投递过，跳过重复`);
      return;
    }
    recentDeliveries.set(dedupKey, now);
    if (recentDeliveries.size > 200) {
      for (const [k, t] of recentDeliveries) if (now - t > 600_000) recentDeliveries.delete(k);
    }

    let via = null;
    if (cfg.clipboard) via = copyToClipboard(hit.code);
    if (via && cfg.autoPaste) {
      // 复制后延迟再发 Ctrl+V：给焦点窗口一点就绪时间。
      // 粘贴实现会比对前后台窗口句柄，窗口被切走就不发（不再盲粘到别处）。
      // 外层延时与 sendPaste 内部延时必须同一个值：旧实现外层 200ms、内部 300ms，
      // 内部句柄比对发生在剪贴板还没"稳定"的窗口里，误判 focus-changed。
      const delay = Number(cfg.autoPasteDelayMs) || 300;
      setTimeout(() => {
        try {
          const r = sendPaste({ delayMs: delay });
          if (!r.sent) {
            logger.warn(`[${acc2.name}] 自动粘贴未执行（${r.reason}）：验证码 ${hit.code} 仍在剪贴板`);
          }
        } catch (e) {
          logger.warn(`[${acc2.name}] 自动粘贴异常：${e.message}`);
        }
      }, delay);
    }
    try {
      // v1.5.4：落盘前加密（DPAPI）。这文件原本是明文，同用户任何进程都能读。
      // 拿不到加密后端时退化为明文，但不额外制造新的明文暴露面。
      writeLastCode(hit.code);
    } catch { /* ignore */ }
    appendHistory({ code: hit.code, account: acc2.name, from, subject });
    pruneHistory();

    if (via) {
      logger.info(`✅ [${acc2.name}] 验证码 ${hit.code} → 剪贴板（${via}）｜${from}｜${subject.slice(0, 40)}`);
    } else if (cfg.clipboard) {
      logger.warn(`[${acc2.name}] 验证码 ${hit.code} 剪贴板写入失败，已加密留档（otp2clip history 可查）`);
    } else {
      logger.info(`[${acc2.name}] 验证码 ${hit.code}（剪贴板已禁用）｜${from}`);
    }
    if (cfg.notify) {
      // 文案必须与真实投递状态一致：剪贴板失败时说"已复制"是撒谎，
      // 用户会以为码已经在剪贴板里，转身去 Ctrl+V 粘到空的。
      if (via) notify('验证码已复制', `${hit.code}（${acc2.name}）`);
      else if (cfg.clipboard) notify('验证码已捕获', `${hit.code}（${acc2.name}，剪贴板写入失败，可用 otp2clip history 查看）`);
      else notify('验证码已捕获', `${hit.code}（${acc2.name}，剪贴板已禁用）`);
    }
  }

  let safetyTimer = null;
  try {
    await drain(); // 开机补漏：抓取所有未读
    hooks.onUp?.(); // 首轮 drain 跑通 = 凭证可用，这时才重置外层退避
    client.on('exists', () => { drain().catch(() => {}); }); // IDLE 推送 → 立刻抓

    if (supportsIdle) {
      // v1.5.4：兜底周期扫描。imapflow 的 IDLE 在 maxIdleTime 到期后是「库内部重启 IDLE」，
      // 不会把控制权交回这里；一旦服务器不推 EXISTS（实测 QQ 对同账号另一连接的 APPEND 就不推），
      // 主循环就再也走不到 drain，邮件会一直压在 INBOX 里。这里独立定时补扫，把"推送"当加速而非唯一途径。
      const safetyMs = (Number(cfg.pollFallbackSeconds) || 60) * 1000;
      safetyTimer = setInterval(() => {
        if (closed) return;
        drain().catch(() => {});
      }, safetyMs);
      safetyTimer.unref?.();

      for (;;) {
        await drain();
        // IDLE 到期或被推送后主动 NOOP 一次：既是心跳（防服务器静默踢线），
        // 也顺手确认连接仍可用，让 closed 检测更早生效。
        await client.idle().catch(() => {}); // 有新邮件或连接关闭才返回
        if (closed) throw new Error('连接已关闭');
        await client.noop().catch(() => {});
        await sleep(300);
      }
    } else {
      // 无 IDLE（如 Mail.ru）：退化为轮询
      logger.info(`[${acc.name}] 服务器不支持 IDLE，使用 ${cfg.pollFallbackSeconds}s 轮询`);
      for (;;) {
        await client.noop();
        await drain();
        if (closed) throw new Error('连接已关闭');
        await sleep(cfg.pollFallbackSeconds * 1000);
      }
    }
  } finally {
    if (safetyTimer) clearInterval(safetyTimer);
    try { lock.release(); } catch { /* ignore */ }
    await client.logout().catch(() => {});
  }
}

/** 单账号守护：断线指数退避重连，永不放弃 */
export async function runAccount(acc, cfg, { state, stopSignal }) {
  let wait = 5000;
  // session() 内部是死循环，只有断线才返回；连上即由 onUp 重置退避基数
  const hooks = { onUp: () => { wait = 5000; } };
  while (!stopSignal.stopped) {
    try {
      await session(acc, cfg, state, hooks);
      wait = 5000;
    } catch (e) {
      // QQ 等服务器对 IMAP 会话有 2 小时上限，到点必然断开并立刻重连成功。
      // 这类"预期内断开"降为 INFO，避免日志里满屏 WARN 让人误以为故障。
      const expected = e.message === '连接已关闭';
      const line = `[${acc.name}] 会话结束: ${e.message}，${Math.round(wait / 1000)}s 后重连`;
      if (expected) logger.info(line); else logger.warn(line);
      await sleep(wait);
      // 预期内断连（QQ 等 2 小时会话上限，重连必成功）不惩罚退避：
      // 旧实现对它也做 `wait * 2`，连续几次预期断连后退避涨到数分钟，恢复变慢。
      if (!expected) wait = Math.min(wait * 2, 5 * 60 * 1000);
    }
  }
}

/**
 * 真实登录验证（对齐 OTPeek/PhoneLinkCode 的"保存前验证"，差距 #10）。
 * 完整走一遍 IMAP 登录（含 OAuth2 刷新），成功才说明凭证可用。
 * @returns {Promise<{ok: boolean, err?: string, caps?: string}>}
 */
export async function probeLogin(acc, cfg = {}) {
  const auth = await buildAuth(acc).catch((e) => ({ __err: e.message }));
  if (auth.__err) return { ok: false, err: auth.__err };
  const client = new ImapFlow({
    host: acc.imap.host,
    port: acc.imap.port,
    secure: acc.imap.secure,
    auth,
    logger: false,
    socketTimeout: 20000,
    proxy: acc.proxy || cfg.proxy || undefined,
    tls: imapTlsOptions(acc, cfg),
  });
  try {
    await client.connect();
    await client.noop();
    const caps = [...client.capabilities].slice(0, 8).join(' ');
    await client.logout().catch(() => {});
    return { ok: true, caps };
  } catch (e) {
    try { await client.logout(); } catch { /* ignore */ }
    return { ok: false, err: e.message };
  }
}

/** 全部账号并行启动。返回 stop() */
export function runAll(cfg) {
  logger.setLogFile(cfg.logFile);
  const state = new StateStore();
  const stopSignal = { stopped: false };

  for (const acc of cfg.accounts) {
    runAccount(acc, cfg, { state, stopSignal }).catch((e) => {
      logger.error(`[${acc.name}] 退出: ${e.message}`);
    });
  }
  logger.info(`otp2clip 已启动，监听 ${cfg.accounts.length} 个账号：${cfg.accounts.map((a) => a.name).join('、')}`);

  return () => { stopSignal.stopped = true; };
}
