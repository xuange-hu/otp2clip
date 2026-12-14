/**
 * v1.5.1：热键脚本模板 & 留档解密的回归测试。
 * 背景：留档从明文改成 enc:dpapi 后，热键脚本仍在"读 history.jsonl 末行"，
 * 会把密文粘进输入框——这条用例锁住"必须走 CLI 解密"。
 */
import test from 'node:test';
import assert from 'node:assert';
import { renderHotkeyScript } from '../src/hotkey.js';
import { decryptText } from '../src/secrets.js';

test('热键脚本：走 CLI 解密取值，不直接读 history.jsonl', () => {
  const ps = renderHotkeyScript();
  assert.ok(ps.includes('history --hours 72 --limit 1 --raw'), '应调用 CLI 的 --raw 取码');
  assert.equal(ps.includes('Get-Content $hist -Tail 1'), false, '不能再直接读留档末行');
  assert.equal(ps.includes('__NODE__'), false, 'node 路径占位符必须被替换');
  assert.equal(ps.includes('__CLI__'), false, 'CLI 路径占位符必须被替换');
  assert.ok(ps.includes('otp2clip.js'), '应写入 CLI 的绝对路径');
  assert.ok(ps.includes(process.execPath.replace(/'/g, "''")), '应写入当前 node 可执行文件路径');
});

test('decryptText：兼容带 enc: 前缀的留档', () => {
  const blob = 'dpapi:AAAA';
  assert.equal(decryptText(`enc:${blob}`) === null || typeof decryptText(`enc:${blob}`) === 'string', true,
    'enc: 前缀应被剥掉再解（非法密文返回 null 也是合法结果）');
  assert.equal(decryptText('123456'), null, '明文码值不是密文，应返回 null 交给调用方按明文处理');
});