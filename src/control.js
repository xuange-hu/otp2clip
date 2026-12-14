/**
 * 控制面：`otp2clip stop` / `otp2clip rescan`。
 *
 * 设计说明（踩过的坑都写在这里）：
 *
 * 1) 为什么停服用"哨兵文件"而不是扫进程 / 杀父进程
 *    - 拉起守护的是一个 `Do...Loop` 的 wscript。直接杀 node，5 秒后会被重新拉起来。
 *    - 想找出那个 wscript，只能枚举进程命令行（WMI）。实测在本机：node 子进程里起
 *      `powershell.exe` 跑 `Get-CimInstance Win32_Process` 会卡到 20 秒超时（按名字过滤也一样），
 *      于是停服要么极慢、要么识别不到。
 *    - 更糟的一次：按"命令行里带 otp2clip"扫，把我自己的宿主 shell 也杀了，会话直接断线。
 *    现在改成：`stop` 写一个哨兵文件 → 守护进程每秒查一次 → 读到就优雅退出（退出码 0）
 *    → VBS 看到 0 就结束循环，不再拉起。全程不猜 PID、不碰别人的进程。
 *
 * 2) 旧版 VBS 不认识退出码 0，会照旧重启。`stop` 会在超时后如实说明，并提示
 *    `otp2clip install-service` 重写脚本（或 `--force` 强制结束）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const HOME_DIR = path.join(os.homedir(), '.otp2clip');

export function lockPath() {
  return process.env.OTP2CLIP_LOCK_FILE || path.join(HOME_DIR, 'otp2clip.lock');
}

export function statePath() {
  return process.env.OTP2CLIP_STATE_FILE || path.join(HOME_DIR, 'state.json');
}

/** 守护进程轮询的"请退出"哨兵文件 */
export function stopRequestPath() {
  return process.env.OTP2CLIP_STOP_FILE || path.join(HOME_DIR, 'stop-request');
}

export function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function readLockPid() {
  try {
    const pid = Number(fs.readFileSync(lockPath(), 'utf8').trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function clearStopRequest() {
  try { fs.unlinkSync(stopRequestPath()); } catch { /* ignore */ }
}

/** 守护进程侧：收到退出请求时取出并删掉哨兵，返回 true 表示该退出了 */
export function consumeStopRequest() {
  const f = stopRequestPath();
  try {
    if (!fs.existsSync(f)) return false;
    const raw = fs.readFileSync(f, 'utf8').trim();
    fs.unlinkSync(f);
    // 带目标 PID 时只认自己，避免多实例场景下互相顶掉
    if (raw) {
      const target = Number(raw.split(/\s+/)[0]);
      if (Number.isInteger(target) && target > 0 && target !== process.pid) {
        // 不是发给我的：把文件放回去，等真正的目标来取
        try { fs.writeFileSync(f, raw, 'utf8'); } catch { /* ignore */ }
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 停掉守护进程：写哨兵 → 等它自己退 → 清理锁。
 * @returns {Promise<{stopped: boolean, pid: number|null, via: string, reason?: string, hint?: string}>}
 */
export async function stopDaemon({ timeoutMs = 10000, force = false } = {}) {
  const pid = readLockPid();
  if (!pid || !isAlive(pid)) {
    clearStopRequest();
    try { fs.unlinkSync(lockPath()); } catch { /* ignore */ }
    return { stopped: false, pid: pid || null, via: 'none', reason: '没有在运行的守护进程' };
  }

  // 1) 优雅退出
  try {
    fs.mkdirSync(path.dirname(stopRequestPath()), { recursive: true });
    fs.writeFileSync(stopRequestPath(), `${pid} ${new Date().toISOString()} ${process.pid}\n`, 'utf8');
  } catch (e) {
    return { stopped: false, pid, via: 'none', reason: `无法写入停止请求: ${e.message}` };
  }

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && isAlive(pid)) {
    await new Promise((r) => setTimeout(r, 200));
  }
  if (!isAlive(pid)) {
    clearStopRequest();
    try {
      if (fs.readFileSync(lockPath(), 'utf8').trim() === String(pid)) fs.unlinkSync(lockPath());
    } catch { /* ignore */ }
    return { stopped: true, pid, via: 'graceful' };
  }

  // 2) 优雅失败：给它一点面子，但绝不静默假装成功
  const baseHint = '守护进程没有响应停止请求。若拉起脚本是旧版（忽略退出码 0），'
    + '执行 `otp2clip install-service` 重写脚本后再试；或加 `--force` 强制结束。';

  if (!force) {
    clearStopRequest();
    return { stopped: false, pid, via: 'timeout', reason: '等待优雅退出超时', hint: baseHint };
  }

  // 3) 强制：只结束这一个 PID（不扫别的进程，避免误伤），随后让拉起脚本自己接管
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000 });
    } else {
      process.kill(pid, 'SIGKILL');
    }
  } catch { /* ignore */ }
  await new Promise((r) => setTimeout(r, 800));
  const gone = !isAlive(pid);
  if (gone) {
    clearStopRequest();
    try {
      if (fs.readFileSync(lockPath(), 'utf8').trim() === String(pid)) fs.unlinkSync(lockPath());
    } catch { /* ignore */ }
    return {
      stopped: true,
      pid,
      via: 'force',
      hint: '已强制结束进程；旧版拉起脚本可能在 5 秒后把它重新启动，建议执行 `otp2clip install-service`。',
    };
  }
  clearStopRequest();
  return { stopped: false, pid, via: 'force', reason: '强制结束失败（可能需要管理员权限）' };
}

/**
 * 清空去重账本，让时间窗内的旧邮件重新被扫一遍。
 * 守护进程在跑时必须拒绝：它内存里的账本会在下一次 mark/save 时覆盖掉刚清空的文件。
 * @param {{account?: string, all?: boolean}} opts
 */
export function rescanState({ account = null, all = false } = {}) {
  const pid = readLockPid();
  if (pid && isAlive(pid)) {
    return { ok: false, reason: `守护进程正在运行（pid ${pid}），请先执行 otp2clip stop` };
  }
  const file = statePath();
  let data = { accounts: {} };
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8')) || { accounts: {} };
  } catch {
    return { ok: true, cleared: [], note: '账本不存在，无需清理' };
  }
  data.accounts = data.accounts || {};
  const cleared = [];
  for (const [id, v] of Object.entries(data.accounts)) {
    if (!all && account && id !== account) continue;
    const n = Array.isArray(v?.uids) ? v.uids.length : (Array.isArray(v) ? v.length : 0);
    // 保留 uidValidity：它记录的是服务器侧文件夹身份，清掉会让下次连接误判"重建"而重复投递
    const validity = v?.uidValidity ?? null;
    data.accounts[id] = { uidValidity: validity, uids: [] };
    cleared.push({ id, uids: n });
  }
  if (cleared.length === 0) {
    return { ok: true, cleared, note: account ? `账本中没有账号 ${account}` : '账本为空' };
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)), 'utf8');
  return { ok: true, cleared };
}