import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractCode, stripHtml, looksLikeCode } from '../src/extract.js';

/**
 * v1.5.0 回归网：真实邮件模板。
 * 2026-12 实测事故：英文模板邮件里 `Your Discord verification code is: 482913`
 * 被取成 "Discord"（置信度 0.98），插进剪贴板的是个单词。
 * 这里按平台真实文案逐条钉死，防止形态闸被后人放开。
 */

const CASES = [
  // [说明, 主题, 正文, 期望码]
  ['Google 官方模板（码在关键词前面）', 'G-482913 is your Google verification code', 'G-482913 is your Google verification code. If you did not request it, ignore this email.', '482913'],
  ['GitHub（8 位，one-time password）', '[GitHub] Please verify your device', 'Your one-time password is: 12345678\n\nThis code expires in 15 minutes.', '12345678'],
  ['Apple ID（裸 code + is:）', 'Your Apple ID Code', 'Your Apple ID Code is: 482913. Don\'t share it with anyone.', '482913'],
  ['Microsoft（Use code N）', 'Microsoft account security code', 'Use code 4829137 to sign in to your Microsoft account.', '4829137'],
  ['Discord（code is: 带冒号）', 'Your Discord verification code', 'Your Discord verification code is: 482913. It expires in 10 minutes.', '482913'],
  ['Netflix（sign-in code）', 'Your sign-in code', 'Your sign-in code is 482913. Enter it to finish signing in.', '482913'],
  ['PayPal（security code）', 'Your PayPal security code', 'Your security code is 482913. Don\'t share this code with anyone.', '482913'],
  ['Binance（verification code）', 'Binance Verification Code', 'Your verification code is 482913. Never share this code with anyone.', '482913'],
  ['Amazon（OTP）', 'Amazon OTP', 'Your Amazon OTP is 482913. Do not share this OTP with anyone.', '482913'],
  ['Steam Guard（字母数字混排）', 'Steam Guard', 'Steam Guard code: K7F2M\n\nIf this wasn\'t you, change your password.', 'K7F2M'],
  ['德语（lautet 连接词）', 'Ihr Bestätigungscode', 'Ihr Bestätigungscode lautet 482913.', '482913'],
  ['法语（est 连接词）', 'Code de vérification', 'Votre code de vérification est 482913.', '482913'],
  // 中文：主题里"码在前 + 登录验证码"
  ['中文主题式（482913 是您的登录验证码）', '【验证】482913 是您的登录验证码', '', '482913'],
  ['中文身份验证码', '身份验证', '您的身份验证码为 482913，请勿转发。', '482913'],
  // 分段码（银行 / 券商）
  ['分段码：空格 3+3', '交易验证', '您正在进行支付，验证码 123 456，请勿泄露。', '123456'],
  ['分段码：短横线 4+4', '交易验证', '您的支付验证码是 1234-5678，5 分钟内有效。', '12345678'],
  // HTML 模板（去标签后关键词与码被标签分开）
  ['HTML 模板（Your verification code + h1 码）', '', stripHtml('<div>Your verification code</div><h1>482913</h1>'), '482913'],
];

for (const [name, subject, body, expect] of CASES) {
  test(`真实模板：${name}`, () => {
    const r = extractCode(subject, body);
    assert.ok(r, `${name} 应提取到 ${expect}，实际为 null`);
    assert.equal(r.code, expect);
    assert.ok(r.confidence >= 0.9, `置信度应 >= 0.9，实际 ${r.confidence}`);
  });
}

/** 纯字母单词一律不是验证码——这是 v1.5.0 的核心闸门 */
test('形态闸：纯字母单词不能当验证码', () => {
  for (const w of ['Discord', 'Your', 'Google', 'account', 'lautet', 'PayPal', 'Amazon']) {
    assert.equal(looksLikeCode(w), false, `${w} 不应通过形态闸`);
  }
  for (const w of ['482913', 'K7F2M', 'X7K2M9', '12345678']) {
    assert.equal(looksLikeCode(w), true, `${w} 应通过形态闸`);
  }
});

/**
 * 防误报不能因为补了裸 code 关键词而退化：
 * promo code / zip code / order code 在 P1/P3 与打分兜底两条路径上都要被拦住。
 */
test('补裸 code 后：非验证码语境仍全部拒绝', () => {
  const negatives = [
    'Use promo code SAVE20 for 20% off your order.',
    'Your package is on the way to ZIP code 94107.',
    'Your tracking code: 123456 has been shipped.',
    'Order code: 998877 is your receipt number.',
    'Payment code: 556677 has been processed',
    'error code: 0x80070005, please retry',
    'serial code: AB123456',
    'card code: 411111 is saved',
    'total amount code: 250000',
    '运费券 code: FREESHIP 已到账',
  ];
  for (const text of negatives) {
    assert.equal(extractCode('', text), null, `误报：${text}`);
  }
});

/** 英文模板不能因为"没有中文关键词"就整封漏检 */
test('漏检回归：国际平台模板必须全部命中', () => {
  const samples = [
    'Your Apple ID Code is: 482913',
    'Use code 4829137 to sign in to your Microsoft account.',
    'Your one-time password is: 12345678',
    'G-482913 is your Google verification code',
  ];
  for (const s of samples) {
    assert.ok(extractCode('', s), `漏检：${s}`);
  }
});

/** 用户自定义正则不受形态闸限制（用户自己负责） */
test('extraPatterns 捕获非数字码时不被内部闸门拦下', () => {
  const r = extractCode('', '你的提货口令 ABCDEF 请牢记', { extraPatterns: [/提货口令\s*([A-Z]{6})/] });
  assert.equal(r && r.code, 'ABCDEF');
});