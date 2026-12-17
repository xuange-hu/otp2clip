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
  // 原子创建（O_EXCL）：旧实现是"读-判-写"三步，两个进程同时看到无锁文件时
  // 会双双写入，锁形同虚设（双开 → 同一验证码重复投递、互相覆盖剪贴板）。
  // 文件已存在时先判陈旧（持有进程已死则清掉重试），否则报错。
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = fs.openSync(file, 'wx');
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      acquired = true;
      const release = () => {
        acquired = false;
        try {
          if (fs.readFileSync(file, 'utf8').trim() === String(process.pid)) fs.unlinkSync(file);
        } catch { /* ignore */ }
      };
      process.on('exit', release);
      return release;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      // 锁文件在：检查持有者是否还活着
      let old = null;
      try {
        old = Number(fs.readFileSync(file, 'utf8').trim());
      } catch { /* 读失败按"有锁"处理 */ }
      if (old && Number.isInteger(old) && alive(old) && old !== process.pid) {
        throw new Error(`otp2clip 已在运行（pid ${old}）。取一次性验证码请用 \`otp2clip get\``);
      }
      // 陈旧锁或读失败：清掉再来一次
      try { fs.unlinkSync(file); } catch { /* 竞争失败，下轮再试 */ }
    }
  }
  throw new Error('otp2clip 锁获取失败（多次竞争未成功）');
}
