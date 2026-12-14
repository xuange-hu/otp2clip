/**
 * 配置回填：打码 secret 的身份匹配（v1.5.0 回归）。
 *
 * 事故模型：旧实现按数组下标把打码的 `••••••••` 换回原文 secret。
 * 用户在面板里删掉第一条账号后，第二条的 secret 会拿到第一条的值——
 * 静默串号，而且面板看不出异常（显示仍是打码）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { restoreMaskedSecrets, SECRET_MASK } from '../src/ui.js';

const raw = [
  { user: 'a@qq.com', secret: 'AAAA-with-qq-authcode' },
  { user: 'b@gmail.com', secret: 'sec:gmail-b' },
];

test('回填：顺序不变时正确还原', () => {
  const merged = [
    { user: 'a@qq.com', secret: SECRET_MASK },
    { user: 'b@gmail.com', secret: SECRET_MASK },
  ];
  const out = restoreMaskedSecrets(merged, raw);
  assert.equal(out[0].secret, 'AAAA-with-qq-authcode');
  assert.equal(out[1].secret, 'sec:gmail-b', 'sec: 引用必须原样保留，不能被展开成明文');
});

test('回填：删掉第一条后，第二条不能拿到第一条的凭证', () => {
  const merged = [{ user: 'b@gmail.com', secret: SECRET_MASK }];
  const out = restoreMaskedSecrets(merged, raw);
  assert.equal(out[0].secret, 'sec:gmail-b');
});

test('回填：顺序颠倒时按身份匹配而不是按下标', () => {
  const merged = [
    { user: 'b@gmail.com', secret: SECRET_MASK },
    { user: 'a@qq.com', secret: SECRET_MASK },
  ];
  const out = restoreMaskedSecrets(merged, raw);
  assert.equal(out[0].secret, 'sec:gmail-b');
  assert.equal(out[1].secret, 'AAAA-with-qq-authcode');
});

test('回填：找不到原账号时留空，不猜别人的凭证', () => {
  const merged = [{ user: 'attacker@evil.com', secret: SECRET_MASK }];
  const out = restoreMaskedSecrets(merged, raw);
  assert.equal(out[0].secret, undefined);
});

test('回填：用户改了名的同一账号改用 name 兜底匹配', () => {
  const raw2 = [{ name: '主邮箱', user: '', secret: 'REAL' }];
  const out = restoreMaskedSecrets([{ name: '主邮箱', user: '', secret: SECRET_MASK }], raw2);
  assert.equal(out[0].secret, 'REAL');
});

test('回填：新账号带的真实 secret 原样保留', () => {
  const out = restoreMaskedSecrets([{ user: 'new@qq.com', secret: 'brand-new-code' }], raw);
  assert.equal(out[0].secret, 'brand-new-code');
});