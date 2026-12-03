/**
 * 手机短信桥接（对齐 PhoneLinkCode/ClipSync 的跨端能力，#13）。
 *
 * 思路：otp2clip 不做 Android App，而是提供本机回环 HTTP 摄入口——
 * 任何能把短信/通知转发成 HTTP 请求的手机端（Tasker、IFTTT、Join、
 * 「短信转发器」类 App、自写脚本）POST 到 127.0.0.1:8787，
 * 短信文本就进入与邮件验证码完全相同的提取→剪贴板→留档管线。
 *
 * 安全边界：只绑定 127.0.0.1（不对外网开放）；可选 token 鉴权。
 */
import http from 'node:http';
import { extractCode } from './extract.js';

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
    req.on('data', (c) => {
      body += c;
      if (body.length > 64 * 1024) req.destroy();
    });
    req.on('end', () => {
      const reqToken = req.headers['x-otp2clip-token'] || url.searchParams.get('token');
      if (token && reqToken !== token) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'bad token' }));
        return;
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
  server.listen(port, '127.0.0.1');
  return server;
}
