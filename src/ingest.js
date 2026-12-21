/**
 * 手机短信桥接（对齐 PhoneLinkCode/ClipSync 的跨端能力，#13）。
 *
 * 思路：otp2clip 不做 Android App，而是提供本机回环 HTTP 摄入口——
 * 任何能把短信/通知转发成 HTTP 请求的手机端（Tasker、IFTTT、Join、
 * 「短信转发器」类 App、自写脚本）POST 到 127.0.0.1:8787，
 * 短信文本就进入与邮件验证码完全相同的提取→剪贴板→留档管线。
 *
 * 安全边界（v1.5.4 收紧）：
 * - 只绑定 127.0.0.1，且校验 Host 头（挡 DNS rebinding）
 * - 拒绝任何带外站 Origin 的请求（浏览器跨站必带 Origin）
 * - 配置了 token 就必须带 token；**没配 token 时要求 Content-Type: application/json**
 *   ——浏览器发 JSON 会触发预检而本站不返回 CORS 头，因此网页无法伪造；
 *   而 Tasker / curl / 自写脚本加个 header 就能用。
 */
import http from 'node:http';
import { extractCode } from './extract.js';
import * as logger from './log.js';

/** 纯函数：文本 → 提取结果（供单测与 HTTP 层共用） */
export function handleIngestText(text, extractOpts = {}) {
  if (!text || typeof text !== 'string') return { ok: false, error: 'empty text', hit: null };
  const hit = extractCode('', text, extractOpts);
  return { ok: true, hit, error: null };
}

/**
 * 启动摄入服务（仅 127.0.0.1）。
 * @param {{port?: number, token?: string|null, extractOpts?: object,
 *          deliver?: (hit, text) => void}} opts
 * @returns {http.Server}
 */
export function startIngest({ port = 8787, token = null, extractOpts = {}, deliver = null } = {}) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    // Host 校验：只认回环地址。少了这道闸，DNS rebinding 可以把任意域名解析到
    // 127.0.0.1 再来读接口。
    const host = String(req.headers.host || '').toLowerCase();
    const hostname = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
    if (host && !['127.0.0.1', 'localhost', '::1'].includes(hostname)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'host not allowed' }));
      return;
    }

    // 挡掉浏览器发起的跨站 POST：浏览器的跨源请求一定带 Origin，
    // 而 Tasker / curl / 自写转发器不会带。少了这道闸，
    // 任意网页都能往 8787 灌一段"验证码"，把你的剪贴板内容做掉。
    const origin = req.headers.origin;
    if (origin) {
      let ok = false;
      try {
        const u = new URL(origin);
        ok = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(u.hostname.toLowerCase());
      } catch { ok = false; }
      if (!ok) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'origin not allowed' }));
        return;
      }
    }
    if (req.method === 'GET' && url.pathname.startsWith('/health')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, service: 'otp2clip-ingest' }));
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'POST only' }));
      return;
    }
    let body = '';
    let tooLarge = false;
    req.on('data', (c) => {
      body += c;
      if (body.length > 64 * 1024) {
        tooLarge = true;
        // 不 destroy：destroy 后 socket 已断，下面的 413 根本写不回客户端，
        // 转发器只能干等到连接超时。停止收数据即可，响应照发。
        req.pause();
      }
    });
    req.on('end', () => {
      if (tooLarge) {
        // 旧实现 destroy 后不再响应，客户端一直等到超时——给一个明确的 413。
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'body too large (max 64KB)' }));
        return;
      }
      const reqToken = req.headers['x-otp2clip-token'] || url.searchParams.get('token');
      if (token && reqToken !== token) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'bad token' }));
        return;
      }
      // 没配 token 时的兜底：要求 application/json。
      // 理由：浏览器要发 JSON 必须先预检（OPTIONS），本服务不返回 CORS 头 → 网页发不进来；
      // 而 text/plain / form-urlencoded 是"简单请求"，网页可以直接发，必须挡掉。
      if (!token) {
        const ct = String(req.headers['content-type'] || '').toLowerCase();
        if (!ct.startsWith('application/json')) {
          res.writeHead(415, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            ok: false,
            error: 'content-type must be application/json when no ingestToken is set',
            hint: 'curl -X POST http://127.0.0.1:8787 -H "Content-Type: application/json" -d "{\\"text\\":\\"您的验证码是 123456\\"}"',
          }));
          return;
        }
      }
      let text = body;
      try {
        const j = JSON.parse(body);
        if (j && typeof j.text === 'string') text = j.text;
      } catch { /* 原始文本体 */ }
      const r = handleIngestText(text, extractOpts);
      if (r.hit && deliver) {
        try { deliver(r.hit, text); } catch { /* 投递失败不影响响应 */ }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        code: r.hit ? r.hit.code : null,
        confidence: r.hit ? r.hit.confidence : null,
      }));
    });
  });
  server.listen(port, '127.0.0.1', () => {
    if (!token) {
      logger.warn('短信桥接未配置 ingestToken：已要求 JSON Content-Type 作为兜底，'
        + '建议在 config.json 里设置 ingestToken 并在转发器里带上 X-Otp2Clip-Token。');
    }
  });
  return server;
}
