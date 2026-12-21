/**
 * 留档加密/解密/清理的回归测试（v1.5.4）。
 * 用 OTP2CLIP_HISTORY_FILE 指向临时文件，绝不动真实 ~/.otp2clip/history.jsonl。
 */
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendHistory, readHistory, clearHistory, isUnusable } from '../src/history.js';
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

test('isUnusable：解密失败的条目必须被识别为"没有码"', () => withTempHistory(() => {
  // 回归：decryptItems 把解不开的码替换成占位符后，cmdHistory --raw 旧实现
  // 会把占位符当验证码输出（exit 0），托盘/热键也会把中文提示粘进输入框。
  // 手工塞一条"密文解不开"的记录（模拟 DPAPI 换了用户/机器后读旧留档）。
  const file = process.env.OTP2CLIP_HISTORY_FILE;
  const bad = { code: 'enc:dpapi:AAAA-not-a-real-blob', subject: 'enc:dpapi:AAAA', ts: new Date().toISOString() };
  fs.appendFileSync(file, JSON.stringify(bad) + '\n', 'utf8');
  const [item] = readHistory({ maxAgeHours: 1, limit: 1 });
  assert.ok(item, '条目应被读出');
  assert.equal(item.code.includes('无法解密'), true, '解不开的码变成占位符');
  assert.equal(isUnusable(item), true, '占位符条目必须被 isUnusable 拦下');
  // 正常条目不受影响
  appendHistory({ code: '482913', subject: 's' });
  const [good] = readHistory({ maxAgeHours: 1, limit: 1 });
  assert.equal(isUnusable(good), false, '正常条目不算 unusable');
}));

test('留档：一条坏记录不得连坐整批好码（v1.6.0 回归）', () => withTempHistory((file) => {
  // 回归：v1.6.0 的 decryptItems 只要任意一个字段解密失败，就把所有条目都打上
  // __undecryptable——一条换机后解不开的旧留档会连坐，解密成功的最新好码
  // 也被 CLI --raw / 托盘 / 热键判为"没有码"，功能整体瘫痪。
  appendHistory({ code: '111111', subject: '第一条' });
  const bad = { code: 'enc:dpapi:AAAA-not-a-real-blob', subject: 'enc:dpapi:AAAA', ts: new Date().toISOString() };
  fs.appendFileSync(file, JSON.stringify(bad) + '\n', 'utf8');
  const items = readHistory({ maxAgeHours: 1, limit: 5 });
  const good = items.find((it) => it.code === '111111');
  assert.ok(good, '好码必须被读出');
  assert.equal(isUnusable(good), false, '解密成功的条目绝不能被坏记录连坐');
  const badItem = items.find((it) => it.code.includes('无法解密'));
  assert.ok(badItem, '坏记录仍被识别为占位符');
  assert.equal(isUnusable(badItem), true, '坏记录自己必须被判为 unusable');
}));