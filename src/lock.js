/**
 * 单实例锁：同一账号配置下只允许一个 otp2clip run 在后台，
 * 防止双开导致同一验证码被重复投递/互相覆盖剪贴板。
 * 锁文件记 PID；进程消失后锁自动失效（陈旧锁可被覆盖）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LOCK_DIR = path.join(os.homedir(), '.otp2clip');
let acquired = false; // 本进程内只允许一次

/**
 * 锁文件路径。支持 OTP2CLIP_LOCK_FILE 覆盖——单测必须用它指向临时文件，
 * 否则"守护进程正在运行"这一最正常的状态会让 acquireLock 测试直接变红。
 */
function lockFile() {
  return process.env.OTP2CLIP_LOCK_FILE || path.join(LOCK_DIR, 'otp2clip.lock');
}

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
  const file = lockFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let old = null;
  try {
    old = Number(fs.readFileSync(file, 'utf8').trim());
  } catch { /* 无锁文件 */ }
  if (old && Number.isInteger(old) && alive(old) && old !== process.pid) {
    throw new Error(`otp2clip 已在运行（pid ${old}）。取一次性验证码请用 \`otp2clip get\``);
  }
  fs.writeFileSync(file, String(process.pid), 'utf8');
  acquired = true;
  const release = () => {
    acquired = false;
    try {
      if (fs.readFileSync(file, 'utf8').trim() === String(process.pid)) fs.unlinkSync(file);
    } catch { /* ignore */ }
  };
  process.on('exit', release);
  return release;
}
