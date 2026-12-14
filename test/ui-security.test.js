/**
 * 控制面板来源校验（v1.5.0 安全回归）。
 *
 * 事故背景：旧版只有一行注释声称有 CSRF 防护，实际没有任何校验。
 * 实测 `POST /api/copy` 带 `Content-Type: text/plain` 返回 200 并改写了剪贴板
 * ——任意网页都能这么干（text/plain 属于"简单请求"，不触发 CORS 预检）。
 * 这里把三道闸钉死，防止以后被"简化"掉。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startUiServer } from '../src/ui.js';

function send(port, { path: p = '/api/copy', method = 'POST', body = '', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    r.on('error', reject);
    r.end(body);
  });
}

test('面板安全：跨站简单请求（text/plain）必须被拒', async () => {
  const { server, port } = await startUiServer({ port: 0 });
  try {
    const r = await send(port, {
      body: JSON.stringify({ code: 'CSRF-PROBE-1' }),
      headers: { 'Content-Type': 'text/plain' },
    });
    assert.equal(r.status, 415, '非 JSON Content-Type 的写请求应被 415 拒绝');
  } finally {
    server.close();
  }
});

test('面板安全：非本机 Origin 必须被拒', async () => {
  const { server, port } = await startUiServer({ port: 0 });
  try {
    const r = await send(port, {
      body: JSON.stringify({ code: 'CSRF-PROBE-2' }),
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example.com' },
    });
    assert.equal(r.status, 403);
    assert.match(r.body, /origin not allowed/);
  } finally {
    server.close();
  }
});

test('面板安全：DNS rebinding（伪造 Host）必须被拒', async () => {
  const { server, port } = await startUiServer({ port: 0 });
  try {
    const r = await send(port, {
      path: '/api/history?limit=1',
      method: 'GET',
      headers: { Host: `evil.example.com:${port}` },
    });
    assert.equal(r.status, 403, 'Host 不是回环地址时应拒绝，防止 rebinding 读取验证码历史');
  } finally {
    server.close();
  }
});

test('面板安全：本机来源 + JSON 的正常写操作仍然可用', async () => {
  const { server, port } = await startUiServer({ port: 0 });
  try {
    const r = await send(port, {
      body: JSON.stringify({ code: '882154' }),
      headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
    });
    assert.equal(r.status, 200);
    const payload = JSON.parse(r.body);
    // 这条用例守的是闸门（本机 Origin + JSON 被放行），不是剪贴板后端：
    // 无头 CI 上写不进去时 ok 必须是 false 而不是假装成功，且 via/ok 不能自相矛盾。
    assert.equal(payload.ok, Boolean(payload.via), 'ok 必须与 via 一致');
    if (!payload.ok) assert.ok(payload.reason, '失败要给出原因');
  } finally {
    server.close();
  }
});