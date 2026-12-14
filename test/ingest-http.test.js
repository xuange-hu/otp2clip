/**
 * 短信桥接（8787）HTTP 面回归：未配 token 时也必须挡住网页可伪造的简单请求。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { startIngest } from '../src/ingest.js';

async function withServer(opts, fn) {
  const server = startIngest({ port: 0, ...opts });
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address();
  try {
    return await fn(port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function post(port, { body, headers = {}, path = '/' } = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers,
    body,
    // fetch 会自带 Host；伪造 Host 用 undici 的 headers 会被忽略，所以只测 Origin/CT 组合
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

test('未配 token：text/plain 被 415 拒绝（网页可伪造的简单请求）', async () => {
  await withServer({ token: null }, async (port) => {
    const r = await post(port, { body: '验证码 123456', headers: { 'Content-Type': 'text/plain' } });
    assert.equal(r.status, 415);
    assert.match(r.json.error, /application\/json/);
    assert.match(r.json.hint, /curl/);
  });
});

test('未配 token：application/json 正常放行', async () => {
  await withServer({ token: null }, async (port) => {
    const r = await post(port, {
      body: JSON.stringify({ text: '您的验证码是 339553' }),
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.code, '339553');
  });
});

test('外站 Origin 一律 403（即使 JSON）', async () => {
  await withServer({ token: null }, async (port) => {
    const r = await post(port, {
      body: JSON.stringify({ text: '验证码 123456' }),
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    });
    assert.equal(r.status, 403);
    assert.equal(r.json.error, 'origin not allowed');
  });
});

test('配了 token：缺 token → 401，带对 → 200', async () => {
  await withServer({ token: 's3cret' }, async (port) => {
    const bad = await post(port, { body: '验证码 123456', headers: { 'Content-Type': 'text/plain' } });
    assert.equal(bad.status, 401);

    const good = await post(port, {
      body: '验证码 123456',
      headers: { 'Content-Type': 'text/plain', 'X-Otp2Clip-Token': 's3cret' },
    });
    assert.equal(good.status, 200);
    assert.equal(good.json.code, '123456');
  });
});

test('健康检查可用，非 POST 拒绝', async () => {
  await withServer({ token: null }, async (port) => {
    const health = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(health.status, 200);
    const r = await fetch(`http://127.0.0.1:${port}/`, { method: 'GET' });
    assert.equal(r.status, 405);
  });
});