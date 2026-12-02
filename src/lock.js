/**
 * 单实例锁：同一账号配置下只允许一个 otp2clip run 在后台，
 * 防止双开导致同一验证码被重复投递/互相覆盖剪贴板。
 * 锁文件记 PID；进程消失后锁自动失效（陈旧锁可被覆盖）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LOCK_DIR = path.join(os.homedir(), '.otp2clip');
const LOCK_FILE = path.join(LOCK_DIR, 'otp2clip.lock');
let acquired = false; // 本进程内只允许一次

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * 获取锁。已有存活实例（含本进程内重复获取）时抛错。
 * @returns {() => void} release 函数（进程退出时也会自动释放）
 */
export function acquireLock() {
  if (acquired) throw new Error('otp2clip 已在运行（本进程内重复获取锁）');
  fs.mkdirSync(LOCK_DIR, { recursive: true });
  let old = null;
  try {
    old = Number(fs.readFileSync(LOCK_FILE, 'utf8').trim());
  } catch { /* 无锁文件 */ }
  if (old && Number.isInteger(old) && alive(old) && old !== process.pid) {
    throw new Error(`otp2clip 已在运行（pid ${old}）。取一次性验证码请用 \`otp2clip get\``);
  }
  fs.writeFileSync(LOCK_FILE, String(process.pid), 'utf8');
  acquired = true;
  const release = () => {
    acquired = false;
    try {
      if (fs.readFileSync(LOCK_FILE, 'utf8').trim() === String(process.pid)) fs.unlinkSync(LOCK_FILE);
    } catch { /* ignore */ }
  };
  process.on('exit', release);
  return release;
}
