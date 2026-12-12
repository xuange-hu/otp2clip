/**
 * 控制面板 API 测试（本地回环 HTTP）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startUiServer } from '../src/ui.js';
import { clipboardAvailable } from '../src/clipboard.js';

function get(port, p) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => resolve({ status: res.statusCode, body: d, json: () => JSON.parse(d) }));
    }).on('error', reject);
  });
}

function req(port, p, method, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : '';
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { 'Content-Type': 'application/json' } }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => resolve({ status: res.statusCode, json: () => JSON.parse(d || '{}') }));
    });
    r.on('error', reject);
    r.end(data);
  });
}

test('ui server: status + providers + extract + copy', async () => {
  const { server, port } = await startUiServer({ port: 0 });
  try {
    const root = await get(port, '/');
    assert.equal(root.status, 200);
    assert.ok(root.body.includes('otp2clip'));

    const st = await get(port, '/api/status');
    assert.equal(st.status, 200);
    const s = st.json();
    assert.ok('version' in s);
    assert.ok('ok' in s);

    const pv = await get(port, '/api/providers');
    assert.equal(pv.status, 200);
    const providers = pv.json().providers;
    assert.ok(providers.some((p) => p.key === 'qq'));
    assert.ok(providers.some((p) => p.key === 'gmail'));

    const ex = await req(port, '/api/extract', 'POST', { text: '您的验证码是 882154' });
    assert.equal(ex.status, 200);
    assert.equal(ex.json().hit?.code, '882154');

    const cp = await req(port, '/api/copy', 'POST', { code: '882154' });
    assert.equal(cp.status, 200);
    // CI 的 ubuntu / macOS runner 未必装了 xclip / wl-copy，
    // 此时接口应正常返回 ok:false，而不是把测试拖红。
    if (clipboardAvailable()) assert.equal(cp.json().ok, true);
    else assert.equal(cp.json().ok, false);

    const nf = await get(port, '/api/nope');
    assert.equal(nf.status, 404);
  } finally {
    server.close();
  }
});

test('ui server: history endpoint shape', async () => {
  const { server, port } = await startUiServer({ port: 0 });
  try {
    const h = await get(port, '/api/history?hours=1&limit=5');
    assert.equal(h.status, 200);
    assert.ok(Array.isArray(h.json().items));
  } finally {
    server.close();
  }
});

test('ui server: path traversal blocked', async () => {
  const { server, port } = await startUiServer({ port: 0 });
  try {
    const r = await get(port, '/../../package.json');
    assert.ok(r.status === 404 || r.status === 403);
  } finally {
    server.close();
  }
});
