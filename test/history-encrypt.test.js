/**
 * 留档加密/解密/清理的回归测试（v1.5.1）。
 * 用 OTP2CLIP_HISTORY_FILE 指向临时文件，绝不动真实 ~/.otp2clip/history.jsonl。
 */
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendHistory, readHistory, clearHistory } from '../src/history.js';
import { backend } from '../src/secrets.js';

function withTempHistory(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'otp2clip-hist-'));
  const file = path.join(dir, 'history.jsonl');
  process.env.OTP2CLIP_HISTORY_FILE = file;
  try { return fn(file); } finally { delete process.env.OTP2CLIP_HISTORY_FILE; }
}

test('留档：DPAPI 环境下写入即加密，读出来仍是明文', () => withTempHistory((file) => {
  appendHistory({ code: '482913', account: 'a@x.com', from: 'no-reply@x.com', subject: '登录验证码' });
  const raw = fs.readFileSync(file, 'utf8');
  const line = JSON.parse(raw.trim());
  if (backend() === 'dpapi') {
    assert.ok(line.code.startsWith('enc:'), 'code 必须加密落盘');
    assert.equal(raw.includes('482913'), false, '文件里不能出现明文码值');
    assert.equal(raw.includes('登录验证码'), false, '主题也必须加密');
  } else {
    // 没有加密后端（Linux 无钥匙串）时按设计退回明文
    assert.equal(line.code, '482913');
  }
  const [item] = readHistory({ maxAgeHours: 1, limit: 1 });
  assert.equal(item.code, '482913', '读取端必须还原成明文');
}));

test('留档：raw 模式不解密（供高频轮询）', () => withTempHistory(() => {
  appendHistory({ code: '135790', subject: 's' });
  const [rawItem] = readHistory({ maxAgeHours: 1, limit: 1, raw: true });
  const [plainItem] = readHistory({ maxAgeHours: 1, limit: 1 });
  assert.equal(plainItem.code, '135790');
  if (backend() === 'dpapi') assert.ok(rawItem.code.startsWith('enc:'), 'raw 模式应保留密文');
}));

test('留档：clearHistory 清空文件', () => withTempHistory((file) => {
  appendHistory({ code: '246810', subject: 's' });
  assert.ok(fs.existsSync(file));
  assert.equal(clearHistory(), true);
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(readHistory({ maxAgeHours: 1 }), []);
}));