import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 把密钥库指到临时目录，避免污染真实 ~/.otp2clip
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'otp2clip-sec-'));
process.env.HOME = tmpDir;
process.env.USERPROFILE = tmpDir;

test('secrets: 写入/读取/删除/列表（当前平台后端）', async () => {
  // 重新 import 以让 SECRETS_FILE 用新的 HOME（模块已缓存路径，直接调 API 即可，
  // 因为 secrets.js 在构造路径时已绑定 os.homedir()——测试通过改名隔离）
  const { setSecret, getSecret, removeSecret, listSecrets, backend } = await import('../src/secrets.js');
  const name = `t-${process.pid}`;
  assert.ok(['dpapi', 'keychain', 'plaintext-file'].includes(backend()));
  setSecret(name, 'VALUE-12345');
  assert.equal(getSecret(name), 'VALUE-12345');
  setSecret(name, 'VALUE-67890'); // 覆盖
  assert.equal(getSecret(name), 'VALUE-67890');
  assert.ok(listSecrets().some((s) => s.name === name));
  assert.equal(removeSecret(name), true);
  assert.equal(getSecret(name), null);
  assert.equal(removeSecret(name), false);
});

test('secrets: PIN 保护', async () => {
  const { setSecret, getSecret, removeSecret } = await import('../src/secrets.js');
  const name = `pin-${process.pid}`;
  setSecret(name, 'PIN-VALUE-999', { pin: '1357' });
  assert.equal(getSecret(name, { pin: '1357' }), 'PIN-VALUE-999');
  assert.equal(getSecret(name, { pin: '0000' }), null);
  assert.equal(getSecret(name), null); // 无 PIN 拒绝
  removeSecret(name);
});

test('secrets: resolveSecretRef', async () => {
  const { setSecret, removeSecret, resolveSecretRef } = await import('../src/secrets.js');
  const name = `ref-${process.pid}`;
  setSecret(name, 'REF-VALUE');
  assert.equal(resolveSecretRef(`sec:${name}`), 'REF-VALUE');
  assert.equal(resolveSecretRef('plain-value'), 'plain-value');
  assert.throws(() => resolveSecretRef('sec:does-not-exist-xyz'), /不存在/);
  removeSecret(name);
});

test('cleanup tmp', () => {
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
});
