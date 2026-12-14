import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 把密钥库指到临时目录，避免污染真实 ~/.otp2clip
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'otp2clip-sec-'));
process.env.HOME = tmpDir;
process.env.USERPROFILE = tmpDir;

/**
 * macOS 上钥匙串可能根本不可用（CI runner 没有解锁的登录钥匙串，
 * ssh 会话里也一样）。这时不是代码错了，是这台机器给不了 backend，
 * 三个用例统一 skip 并说明原因，而不是把矩阵刷红。
 */
const keychainBlocked = process.platform === 'darwin' && (await (await import('../src/secrets.js')).keychainWritable()) === false;
const skipReason = '钥匙串不可写（CI runner 无解锁的登录钥匙串）';

test('secrets: 写入/读取/删除/列表（当前平台后端）', { skip: keychainBlocked ? skipReason : false }, async () => {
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

test('secrets: PIN 保护', { skip: keychainBlocked ? skipReason : false }, async () => {
  const { setSecret, getSecret, removeSecret } = await import('../src/secrets.js');
  const name = `pin-${process.pid}`;
  setSecret(name, 'PIN-VALUE-999', { pin: '1357' });
  assert.equal(getSecret(name, { pin: '1357' }), 'PIN-VALUE-999');
  assert.equal(getSecret(name, { pin: '0000' }), null);
  assert.equal(getSecret(name), null); // 无 PIN 拒绝
  removeSecret(name);
});

test('secrets: resolveSecretRef', { skip: keychainBlocked ? skipReason : false }, async () => {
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
