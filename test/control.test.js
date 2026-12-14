/**
 * 控制面回归：优雅停止（哨兵文件）、账本清理、守护在跑时的拒绝。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'otp2clip-ctl-'));
process.env.OTP2CLIP_STATE_FILE = path.join(tmp, 'state.json');
process.env.OTP2CLIP_LOCK_FILE = path.join(tmp, 'otp2clip.lock');
process.env.OTP2CLIP_STOP_FILE = path.join(tmp, 'stop-request');

const {
  rescanState, stopDaemon, readLockPid, consumeStopRequest, stopRequestPath,
} = await import('../src/control.js');
const { imapTlsOptions, isInsecureTls } = await import('../src/tls.js');

test('stop：没有锁文件时安全返回"没在运行"，并清掉陈旧锁', async () => {
  fs.writeFileSync(process.env.OTP2CLIP_LOCK_FILE, '999999', 'utf8'); // 不存在的 PID
  assert.equal(readLockPid(), 999999);
  const r = await stopDaemon({ timeoutMs: 500 });
  assert.equal(r.stopped, false);
  assert.match(r.reason, /没有在运行/);
  assert.equal(fs.existsSync(process.env.OTP2CLIP_LOCK_FILE), false, '陈旧锁应被清理');
});

test('stop：哨兵文件带目标 PID，只有该进程会认领', () => {
  fs.writeFileSync(stopRequestPath(), `${process.pid} ${new Date().toISOString()} 1\n`, 'utf8');
  assert.equal(consumeStopRequest(), true, '发给自己的请求应被认领');
  assert.equal(fs.existsSync(stopRequestPath()), false, '认领后文件应被删除');
});

test('stop：别人的请求不会被自己消费，且文件保留', () => {
  fs.writeFileSync(stopRequestPath(), '424242 2026-01-01T00:00:00Z 1\n', 'utf8');
  assert.equal(consumeStopRequest(), false);
  assert.ok(fs.existsSync(stopRequestPath()));
  fs.unlinkSync(stopRequestPath());
});

test('stop：守护不响应时不假装成功（等超时并给出提示）', async () => {
  // 找一个真实存活但不理哨兵的进程，冒充"旧版守护"
  const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},30000)'], { stdio: 'ignore' });
  fs.writeFileSync(process.env.OTP2CLIP_LOCK_FILE, String(child.pid), 'utf8');
  const r = await stopDaemon({ timeoutMs: 600 });
  assert.equal(r.stopped, false);
  assert.match(r.reason, /超时/);
  assert.match(r.hint, /install-service|--force/);
  child.kill();
  fs.unlinkSync(process.env.OTP2CLIP_LOCK_FILE);
});

test('rescan：清 UID 但保留 uidValidity（否则下次连接会判定文件夹重建、重复投递）', () => {
  fs.writeFileSync(process.env.OTP2CLIP_STATE_FILE, JSON.stringify({
    accounts: { 'a@qq.com': { uidValidity: '1793542739', uids: [716, 717, 718] } },
  }), 'utf8');
  const r = rescanState({ all: true });
  assert.equal(r.ok, true);
  assert.deepEqual(r.cleared, [{ id: 'a@qq.com', uids: 3 }]);
  const after = JSON.parse(fs.readFileSync(process.env.OTP2CLIP_STATE_FILE, 'utf8'));
  assert.deepEqual(after.accounts['a@qq.com'].uids, []);
  assert.equal(after.accounts['a@qq.com'].uidValidity, '1793542739');
});

test('rescan：守护进程在跑（锁里是活 PID）时拒绝，避免被内存账本覆盖', () => {
  fs.writeFileSync(process.env.OTP2CLIP_LOCK_FILE, String(process.pid), 'utf8');
  const r = rescanState({ all: true });
  assert.equal(r.ok, false);
  assert.match(r.reason, /先执行/);
  fs.unlinkSync(process.env.OTP2CLIP_LOCK_FILE);
});

test('rescan：指定账号只清那一个', () => {
  fs.writeFileSync(process.env.OTP2CLIP_STATE_FILE, JSON.stringify({
    accounts: {
      'a@qq.com': { uidValidity: '1', uids: [1, 2] },
      'b@gmail.com': { uidValidity: '2', uids: [9] },
    },
  }), 'utf8');
  rescanState({ account: 'b@gmail.com' });
  const after = JSON.parse(fs.readFileSync(process.env.OTP2CLIP_STATE_FILE, 'utf8'));
  assert.deepEqual(after.accounts['a@qq.com'].uids, [1, 2], '未指定的账号不能被清');
  assert.deepEqual(after.accounts['b@gmail.com'].uids, []);
});

test('TLS：默认严格校验，必须显式打开才放宽', () => {
  assert.deepEqual(imapTlsOptions({}, {}), { rejectUnauthorized: true });
  assert.deepEqual(imapTlsOptions({ allowInvalidCert: true }, {}), { rejectUnauthorized: false });
  assert.deepEqual(imapTlsOptions({}, { allowInvalidCert: true }), { rejectUnauthorized: false });
  // 账号级显式 false 优先于全局 true
  assert.deepEqual(imapTlsOptions({ allowInvalidCert: false }, { allowInvalidCert: true }), { rejectUnauthorized: true });
  assert.equal(isInsecureTls({}, {}), false);
  assert.equal(isInsecureTls({ allowInvalidCert: true }, {}), true);
});