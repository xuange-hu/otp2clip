/**
 * 置信度分档（v1.5.4）：`minConfidence` 必须是真能筛的旋钮。
 *
 * 旧行为：任何 pattern 命中都返回 0.98，于是 minConfidence: 0.8 拦不住错误命中，
 * 这个"安全阀"形同虚设。现在按模式强度分档：
 *   P1 关键词紧邻在前 0.98 / P2 代码在前 0.95 / P3 通用键值 0.90 / P4 拉丁填充 0.95
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractCode, meetsConfidence } from '../src/extract.js';

test('P1 关键词在前：0.98', () => {
  const r = extractCode('', '您的登录验证码是 339553');
  assert.equal(r.code, '339553');
  assert.equal(r.confidence, 0.98);
});

test('P2 代码在前 + 关键词在后：0.95，可被 0.96 门槛筛掉', () => {
  const r = extractCode('', '482913 is your login code');
  assert.equal(r.code, '482913');
  assert.equal(r.confidence, 0.95);
  assert.equal(meetsConfidence(r, 0.96), false, '0.96 门槛应挡住 P2');
  assert.equal(meetsConfidence(r, 0.95), true);
});

test('P4 拉丁填充句式：0.95', () => {
  const r = extractCode('', 'G-482913 is your Google verification code');
  assert.ok(r);
  assert.equal(r.confidence, 0.95);
});

test('无关键词的孤立数字不提取（宁可漏，不可静默贴错）', () => {
  assert.equal(extractCode('', '482913'), null);
  assert.equal(extractCode('', 'Here is the number you need: 482913'), null);
});

test('minConfidence 关闭（0）时一律放行；空命中恒 false', () => {
  const r = extractCode('', '验证码 339553');
  assert.equal(meetsConfidence(r, 0), true);
  assert.equal(meetsConfidence(null, 0), false);
  assert.equal(meetsConfidence(null, 0.5), false);
});