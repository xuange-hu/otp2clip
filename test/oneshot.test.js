import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pickLatest } from '../src/oneshot.js';
import { acquireLock } from '../src/lock.js';

test('pickLatest: 取日期最新的命中', () => {
  const hits = [
    { code: '111111', date: new Date('2026-12-01T10:00:00Z') },
    { code: '333333', date: new Date('2026-12-01T12:00:00Z') },
    { code: '222222', date: new Date('2026-12-01T11:00:00Z') },
  ];
  assert.equal(pickLatest(hits).code, '333333');
});

test('pickLatest: 空/null 输入返回 null', () => {
  assert.equal(pickLatest([]), null);
  assert.equal(pickLatest(null), null);
});

test('pickLatest: 缺 date 的条目按 0 处理', () => {
  const hits = [{ code: 'AAAAAA' }, { code: 'BBBBBB', date: new Date('2026-01-01') }];
  assert.equal(pickLatest(hits).code, 'BBBBBB');
});

// 单测绝不能碰真实的 ~/.otp2clip/otp2clip.lock：
// 开发机上守护进程通常正在运行，真实锁会让这些用例必然失败。
const TMP_LOCK = path.join(os.tmpdir(), `otp2clip-test-lock-${process.pid}.lock`);
process.env.OTP2CLIP_LOCK_FILE = TMP_LOCK;

test('acquireLock: 双开被拒，release 后可再获取', () => {
  try { fs.unlinkSync(TMP_LOCK); } catch { /* ignore */ }
  const release = acquireLock();
  assert.throws(() => acquireLock(), /已在运行/);
  release();
  const release2 = acquireLock();
  assert.ok(typeof release2 === 'function');
  release2();
});

test('acquireLock: 陈旧锁（死 PID）可被接管', () => {
  fs.mkdirSync(path.dirname(TMP_LOCK), { recursive: true });
  // 999999 是不可能存活的 PID（Windows PID 上限远小于它按 32 位循环，此值高频安全）
  fs.writeFileSync(TMP_LOCK, '999999999', 'utf8');
  const release = acquireLock();
  assert.ok(typeof release === 'function');
  release();
  try { fs.unlinkSync(TMP_LOCK); } catch { /* ignore */ }
});
