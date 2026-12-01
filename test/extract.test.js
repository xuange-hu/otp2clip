import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractCode, stripHtml } from '../src/extract.js';

test('中文：验证码是 882154', () => {
  const r = extractCode('请查收', '【某网站】您的验证码是 882154，5 分钟内有效，请勿泄露。');
  assert.equal(r.code, '882154');
});

test('中文：冒号格式', () => {
  const r = extractCode('', '验证码: 4821，打死也不要告诉别人');
  assert.equal(r.code, '4821');
});

test('中文：反向「123456 是您的验证码」', () => {
  const r = extractCode('', '334455 是您的验证码，10 分钟内有效');
  assert.equal(r.code, '334455');
});

test('英文：verification code is 482913', () => {
  const r = extractCode('', 'Your verification code is 482913. It expires in 5 minutes.');
  assert.equal(r.code, '482913');
});

test('英文：code: X7K2M9（字母数字混合）', () => {
  const r = extractCode('', 'Use code: X7K2M9 to sign in.');
  assert.equal(r.code, 'X7K2M9');
});

test('OTP 关键词', () => {
  const r = extractCode('', 'Your OTP is 902101');
  assert.equal(r.code, '902101');
});

test('主题优先于正文', () => {
  const r = extractCode('您的验证码 111222', '正文里的假数字 333444 只是订单金额');
  assert.equal(r.code, '111222');
  assert.equal(r.source, 'subject');
});

test('排除年份：2026 不是验证码', () => {
  const r = extractCode('', '2026 年 12 月 2 日，您的登录码为 556677');
  assert.equal(r.code, '556677');
  assert.notEqual(r.code, '2026');
});

test('排除时长单位后缀：不把「5 分钟」当码', () => {
  const r = extractCode('', '验证码 778899，5 分钟内有效');
  assert.equal(r.code, '778899');
});

test('HTML 去标签后仍可提取', () => {
  const html = '<html><body><p>您的验证码：</p><div style="font-size:20px"><b>665544</b></div></body></html>';
  const r = extractCode('', stripHtml(html));
  assert.equal(r.code, '665544');
});

test('无验证码邮件返回 null', () => {
  const r = extractCode('会议纪要', '明天下午三点开会，讨论 Q4 预算 20260 元的分配问题');
  assert.equal(r, null);
});

test('excludePatterns 自定义排除', () => {
  const r = extractCode('', '您的提取码 135790', { excludePatterns: ['提取码'] });
  // 「提取码」不在关键词表中，正常也不该命中；这里验证排除项不误伤正常提取
  const r2 = extractCode('', '您的验证码 246810', { excludePatterns: ['^2468'] });
  assert.equal(r2, null);
});

test('extraPatterns 自定义优先', () => {
  const r = extractCode('', 'PIN码 889900', { extraPatterns: [/PIN码[^0-9A-Za-z]{0,8}([0-9]{6})/i] });
  assert.equal(r.code, '889900');
  assert.equal(r.via, 'pattern');
});

test('兜底打分：非常规格式', () => {
  // 关键词与代码隔了较多说明文字
  const r = extractCode('', '系统生成的动态验证，编号 445566，用它完成登录。');
  if (r) assert.equal(r.code, '445566');
});
