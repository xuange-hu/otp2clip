/**
 * v1.3.0 增补能力单测：CSV 导入 / 置信度门槛 / 短信摄入口。
 */
import test from 'node:test';
import assert from 'node:assert';
import { parseAccountsCsv, importAccountsToConfig } from '../src/accounts.js';
import { meetsConfidence, extractCode } from '../src/extract.js';
import { handleIngestText } from '../src/ingest.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('CSV 导入：表头解析 + 别名列 + 引号', () => {
  const csv = 'provider,user,secret,name\n'
    + 'qq,123456789@qq.com,authcodeA,主邮箱\n'
    + 'gmail,me@gmail.com,"app,pass",\n';
  const accs = parseAccountsCsv(csv);
  assert.equal(accs.length, 2);
  assert.equal(accs[0].provider, 'qq');
  assert.equal(accs[0].user, '123456789@qq.com');
  assert.equal(accs[0].secret, 'authcodeA');
  assert.equal(accs[0].name, '主邮箱');
  assert.equal(accs[1].secret, 'app,pass'); // 引号内逗号
});

test('CSV 导入：email/password 别名表头', () => {
  const csv = 'email,password\nme@163.com,pw163\n';
  const accs = parseAccountsCsv(csv);
  assert.equal(accs[0].user, 'me@163.com');
  assert.equal(accs[0].secret, 'pw163');
});

test('CSV 导入：缺 user 列报错', () => {
  assert.throws(() => parseAccountsCsv('provider,secret\nqq,abc'), /user/);
});

test('CSV 导入：引号内换行不被物理行切断', () => {
  // 状态机解析器：quoted 字段里的 \n 是字段内容，不是记录边界
  const csv = 'provider,user,secret\nqq,a@x.com,"line1\nline2"\n';
  const accs = parseAccountsCsv(csv);
  assert.equal(accs.length, 1, '两行物理文本只应产出一条账号');
  assert.equal(accs[0].secret, 'line1\nline2', '换行应保留在 secret 里');
  assert.equal(accs[0].user, 'a@x.com');
});

test('CSV 导入：引号内 CRLF 换行去掉 \\r', () => {
  // Excel 导出常见：quoted 字段里是 \r\n，若不归一化 \r 会混进 secret
  const csv = 'provider,user,secret\r\nqq,a@x.com,"line1\r\nline2"\r\n';
  const accs = parseAccountsCsv(csv);
  assert.equal(accs.length, 1);
  assert.equal(accs[0].secret, 'line1\nline2', '引号内 CRLF 应归一成 LF');
});

test('CSV 导入：CRLF 行尾 + 末尾无换行', () => {
  const csv = 'provider,user,secret\r\nqq,a@x.com,s1\r\ngmail,b@y.com,';
  const accs = parseAccountsCsv(csv);
  assert.equal(accs.length, 2);
  assert.equal(accs[1].secret, undefined, '空 secret 归一成 undefined（与其它空字段一致）');
});

test('CSV 导入：config.json 损坏时拒绝覆盖，不得一键清空', () => {
  // 回归：损坏的配置直接 `cfg = {}` 后写回，proxy / minConfidence / extract
  // 等全部设置被静默清空，用户毫无察觉。文件存在但 JSON 不合法 → 必须报错。
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'otp2clip-test-'));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, '{ this is not valid json', 'utf8');
  assert.throws(
    () => importAccountsToConfig([{ user: 'a@x.com', secret: 's1' }], file, { encrypt: false }),
    /损坏/,
    '损坏的 config.json 必须拒绝导入',
  );
  // 原文件内容不被改写
  assert.equal(fs.readFileSync(file, 'utf8'), '{ this is not valid json', '损坏文件必须保持原样');
});

test('CSV 导入：原子写，不留 .tmp 残留', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'otp2clip-test-'));
  const file = path.join(dir, 'config.json');
  importAccountsToConfig([{ user: 'a@x.com', secret: 's1' }], file, { encrypt: false });
  assert.equal(fs.existsSync(file + '.tmp'), false, '原子写不得留下 tmp 文件');
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')), '写入内容必须是完整 JSON');
});

test('CSV 导入：合并进 config.json 不重复', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'otp2clip-test-'));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ accounts: [{ user: 'a@x.com', secret: 'old' }] }), 'utf8');
  const r = importAccountsToConfig(
    [{ user: 'a@x.com', secret: 'new', provider: 'qq' }, { user: 'b@x.com', secret: 's2' }],
    file,
    { encrypt: false }, // 这条用例只验证合并语义，显式关掉加密以免依赖密钥库后端
  );
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(r.added, 1);
  assert.equal(r.updated, 1);
  assert.equal(cfg.accounts.length, 2);
  assert.equal(cfg.accounts[0].secret, 'new'); // 同 user 更新凭证
});

test('CSV 导入：默认把凭证写进密钥库，config 只留 sec: 引用', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'otp2clip-enc-'));
  const file = path.join(dir, 'config.json');
  const storeFile = path.join(dir, 'secrets.json');
  process.env.OTP2CLIP_SECRETS_FILE = storeFile;
  try {
    const r = importAccountsToConfig([{ user: 'c@x.com', secret: 'plain-cred', provider: 'qq' }], file);
    assert.equal(r.encrypted, 1);
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(cfg.accounts[0].secret, 'sec:acct-c@x.com', 'config 里只能是 sec: 引用');
    const store = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
    assert.ok(store['acct-c@x.com'], '凭证应写入密钥库');
    assert.equal(JSON.stringify(store).includes('plain-cred'), false, '密钥库里不能存明文');
  } finally {
    delete process.env.OTP2CLIP_SECRETS_FILE;
  }
});

test('meetsConfidence：门槛过滤', () => {
  const hit = { code: '123456', confidence: 0.6 };
  assert.equal(meetsConfidence(hit, 0), true);
  assert.equal(meetsConfidence(hit, 0.5), true);
  assert.equal(meetsConfidence(hit, 0.7), false);
  assert.equal(meetsConfidence(null, 0), false);
});

test('minConfidence 联动：低置信 score 命中被门槛拦下', () => {
  // 兜底打分路径的置信度是 0.5~0.85；pattern 路径 ≥0.9
  const soft = extractCode('', '动态验证，编号 445566，用它完成登录。', {});
  if (soft) {
    assert.equal(meetsConfidence(soft, 0.9), soft.confidence >= 0.9);
  }
  const hard = extractCode('', '您的验证码是 445566', {});
  assert.ok(hard);
  assert.equal(meetsConfidence(hard, 0.9), true);
});

test('ingest：文本提取 + 空文本拒绝', () => {
  const r = handleIngestText('【短信】您的验证码是 654321，5 分钟内有效');
  assert.equal(r.ok, true);
  assert.equal(r.hit.code, '654321');
  const bad = handleIngestText('');
  assert.equal(bad.ok, false);
  const none = handleIngestText('这是一条普通短信，没有任何码');
  assert.equal(none.ok, true);
  assert.equal(none.hit, null);
});
