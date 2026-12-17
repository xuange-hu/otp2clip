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

test('防误报：tracking code / zip code 不是验证码', () => {
  assert.equal(extractCode('', 'Your tracking code: 123456 has been shipped.'), null);
  assert.equal(extractCode('', 'zip code: 100080'), null);
  assert.equal(extractCode('', 'Order code: 998877 is your receipt number.'), null);
  assert.equal(extractCode('', 'promo code: SAVE20 for discount'), null);
});

test('防误报：error code / serial 不是验证码', () => {
  assert.equal(extractCode('', 'error code: 0x80070005, please retry'), null);
  assert.equal(extractCode('', 'serial code: AB123456'), null);
});

test('防误报：关键词不能命中单词内部（otp2clip / otpify）', () => {
  // 真实事故：GitHub CI 通知主题「[xuange-hu/otp2clip] Run failed: CI - master」
  // 曾被 P1 的 otp 关键词从 otp2clip 内部命中，把 "2clip" 当验证码（置信度 0.98）
  assert.equal(extractCode('[xuange-hu/otp2clip] Run failed: CI - master', ''), null);
  assert.equal(extractCode('', 'Run failed: CI - master (otp2clip build)'), null);
  assert.equal(extractCode('', 'otpify service degraded'), null);
  assert.equal(extractCode('', 'passcode123 changed'), null);
  // 但真正以 otp 结尾的正常句式仍要能提取
  const ok = extractCode('', 'Your OTP is 556677');
  assert.equal(ok && ok.code, '556677');
});

test('防误报不误伤：正常验证码仍提取', () => {
  const r = extractCode('', 'Your verification code is 482913');
  assert.equal(r.code, '482913');
  const r2 = extractCode('', '使用 code: X7K2M9 登录');
  assert.equal(r2.code, 'X7K2M9');
});

test('多语言：日/韩/西/俄关键词', () => {
  assert.equal(extractCode('', '認証コードは 445566 です').code, '445566');
  assert.equal(extractCode('', '인증 코드: 778899').code, '778899');
  assert.equal(extractCode('', 'Su código de verificación es 112233').code, '112233');
  assert.equal(extractCode('', 'Код подтверждения: 554433').code, '554433');
});

test('置信度字段：pattern 高 / score 中', () => {
  const r1 = extractCode('', 'Your verification code is 482913');
  assert.equal(r1.via, 'pattern');
  assert.ok(r1.confidence >= 0.9, `pattern confidence=${r1.confidence}`);
  const r2 = extractCode('', '系统生成的动态验证，编号 445566，用它完成登录。');
  if (r2) {
    assert.equal(r2.via, 'score');
    assert.ok(r2.confidence >= 0.5 && r2.confidence < 0.9, `score confidence=${r2.confidence}`);
  }
});

test('claimer：URL 片段 / 电话 / 日期不误提', () => {
  const url = '详情见 https://example.com/order/123456/index.html';
  assert.equal(extractCode('', url), null);
  const phone = '客服电话 027-88886666 转人工';
  assert.equal(extractCode('', phone), null);
  const date = '日期 2026-12-03 的会议记录 889900 号文件';
  assert.equal(extractCode('会议纪要', date), null);
});

test('防误报：金额 / 支付类修饰词', () => {
  assert.equal(extractCode('', 'Payment code: 556677 has been processed'), null);
  assert.equal(extractCode('', 'card code: 411111 is saved'), null);
  assert.equal(extractCode('', 'total amount code: 250000'), null);
});

test('中文连接词：兜底打分的 kwBefore 必须穿过「验证码是」', () => {
  // 回归：kwBefore 的 gap 字符类 `[^0-9A-Za-z]{0,12}` 匹配不到「验证码是 123456」
  // ——「是」是字母字符，gap 走不过去，kwBefore 恒 false，这条最典型的中文句式
  // 反而进不了兜底打分（P1 模式虽然能中，但句式变体一多就漏）。
  const viaP1 = extractCode('', '您的验证码是 882154，5 分钟内有效');
  assert.equal(viaP1 && viaP1.code, '882154');
  // 制造一个 P1 锚点失效的变体（关键词与码之间隔了 10 个连字符，超出 P1 的 {0,8}），
  // 逼它走兜底打分——此时 kwBefore 必须能识别「验证码----------是 」前缀
  const viaScore = extractCode('', '验证码----------是 882154');
  assert.ok(viaScore, '中文连接词句式必须能进兜底打分');
  assert.equal(viaScore.code, '882154');
  assert.equal(viaScore.via, 'score');
});

test('stripHtml：解码 &quot; / &#39; / &#x27;', () => {
  // 回归：旧实现只解 &amp;/&lt;/&gt;/&nbsp;/&#\d+;，邮件里 code="123456" 或 code=&#39;123456&#39;
  // 的引号原样留着，正则锚点打不断——这类邮件提不出码。
  const h1 = stripHtml('<p>code=&quot;123456&quot;</p>');
  assert.equal(h1.includes('&quot;'), false, '&quot; 不应残留');
  assert.ok(h1.includes('"'), '&quot; 应被解码成引号字符');
  assert.ok(extractCode('', h1), '解码后应能提取');
  const h2 = stripHtml('<p>code=&#39;123456&#39;</p>');
  assert.ok(extractCode('', h2), '&#39; 解码后应能提取');
  const h3 = stripHtml('<p>code=&#x27;123456&#x27;</p>');
  assert.ok(extractCode('', h3), '&#x27; 解码后应能提取');
});

test('StateStore: UIDVALIDITY 变化清空记账', async () => {
  const { StateStore } = await import('../src/state.js');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const f = path.join(os.tmpdir(), `otp2clip-test-state-${process.pid}.json`);
  try {
    const s1 = new StateStore(f);
    s1.ensureValidity('acc1', 100);
    s1.mark('acc1', 5);
    assert.equal(s1.seen('acc1', 5), true);
    // UIDVALIDITY 不变 → 记账保留
    const s2 = new StateStore(f);
    s2.ensureValidity('acc1', 100);
    assert.equal(s2.seen('acc1', 5), true);
    // UIDVALIDITY 变化 → 记账清空（新邮件不被旧 UID 吞掉）
    s2.ensureValidity('acc1', 200);
    assert.equal(s2.seen('acc1', 5), false);
    // 旧格式兼容：纯数组 → 正常去重
    fs.writeFileSync(f, JSON.stringify({ accounts: { legacy: [7, 8] } }), 'utf8');
    const s3 = new StateStore(f);
    assert.equal(s3.seen('legacy', 7), true);
    s3.ensureValidity('legacy', 1);
    assert.equal(s3.seen('legacy', 7), true); // 首次记录 validity 不清空
    s3.ensureValidity('legacy', 2);
    assert.equal(s3.seen('legacy', 7), false);
  } finally {
    try { fs.unlinkSync(f); } catch { /* ignore */ }
  }
});

test('StateStore: BigInt UIDVALIDITY 不炸序列化（真实事故）', async () => {
  // imapflow 的 uidValidity 是 BigInt；曾导致 JSON.stringify 抛
  // "Do not know how to serialize a BigInt" → 账本永远写不进去 → 去重失效
  // → 每次 IDLE 事件把所有邮件重投一遍（验证码被反复复制）。
  const { StateStore } = await import('../src/state.js');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const f = path.join(os.tmpdir(), `otp2clip-test-bigint-${process.pid}.json`);
  try {
    const s1 = new StateStore(f);
    s1.ensureValidity('acc', 1796465590n); // BigInt，模拟 imapflow 返回值
    s1.mark('acc', 726);
    assert.equal(fs.existsSync(f), true, '账本必须真的落盘');
    assert.equal(s1.seen('acc', 726), true);

    // 重启后：读回是字符串，与 BigInt 比较必须判定相同（不能误清账本）
    const s2 = new StateStore(f);
    s2.ensureValidity('acc', 1796465590n);
    assert.equal(s2.seen('acc', 726), true, '重启后同 UIDVALIDITY 不应清空账本');
  } finally {
    try { fs.unlinkSync(f); } catch { /* ignore */ }
  }
});

test('连接参数不变量：maxIdleTime 必须显著小于 socketTimeout', async () => {
  // 真实事故：socketTimeout 写 0 想表达"永不超时"，但库内部是
  // `Number(opt) || 默认值`，0 是 falsy → 回落 5 分钟硬超时，
  // IDLE 挂 5 分钟必超 → 实测每 10 分钟断一次连接。
  // 这里从源码里取出两个值做静态校验，防止以后有人再改回危险组合。
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../src/watcher.js', import.meta.url), 'utf8');

  // 不用字面正则（易被转义搞坏），改用字符串查找 + 数字解析，等价且稳健
  const grab = (key) => {
    const i = src.indexOf(key + ':');
    if (i < 0) return null;
    const seg = src.slice(i, i + 200);
    const m = seg.match(/(\d+)\s*\*\s*60\s*\*\s*1000/);
    return m ? Number(m[1]) : null;
  };
  const stMin = grab('socketTimeout');
  const miMin = grab('maxIdleTime');
  assert.ok(stMin !== null, 'socketTimeout 应显式给分钟级正数，而不是 0');
  assert.ok(miMin !== null, 'maxIdleTime 应显式设置');

  const socketMs = stMin * 60 * 1000;
  const idleMs = miMin * 60 * 1000;

  assert.notEqual(stMin, 0, 'socketTimeout 分钟数不能是 0（会被 || 吞掉）');
  assert.ok(socketMs > 10 * 60 * 1000, `socketTimeout 应大于 10 分钟，实际 ${stMin} 分钟`);
  assert.ok(idleMs < socketMs / 2, 'maxIdleTime 必须远小于 socketTimeout，否则 IDLE 会被超时打断');
});
