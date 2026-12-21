/**
 * 跨平台剪贴板写入。零依赖：Windows 用 clip.exe / PowerShell，macOS 用 pbcopy，
 * Linux 依次尝试 wl-copy / xclip / xsel。全部静默失败返回 null。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function run(cmd, args, input) {
  try {
    // 4 秒而非 2 秒：spawnSync 超时会把"还在跑"的进程杀掉，剪贴板写入
    // 在慢系统 / 首次冷启动（进程尚未入内存）时完全可能超过 2 秒，超时即
    // 误判为失败，然后还会去试更慢的 PowerShell 兜底，雪上加霜。
    const r = spawnSync(cmd, args, { input, encoding: 'utf8', timeout: 4000, windowsHide: true });
    return !r.error && r.status === 0;
  } catch {
    return false;
  }
}

function copyWin(text) {
  if (run('clip.exe', [], text)) return 'clip.exe';
  const tmp = path.join(os.tmpdir(), `otp2clip-${process.pid}.txt`);
  try {
    fs.writeFileSync(tmp, text, 'utf8');
    const escaped = tmp.replace(/'/g, "''");
    const ok = run('powershell.exe', ['-NoProfile', '-Command',
      `Set-Clipboard -Value (Get-Content -Raw -Encoding UTF8 '${escaped}')`]);
    return ok ? 'powershell' : null;
  } catch {
    return null;
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
  }
}

function copyLinux(text) {
  if (run('wl-copy', [], text)) return 'wl-copy';
  if (run('xclip', ['-selection', 'clipboard'], text)) return 'xclip';
  if (run('xsel', ['--clipboard', '--input'], text)) return 'xsel';
  return null;
}

/**
 * 写入系统剪贴板。
 * @returns {string|null} 成功时返回使用的工具名，失败返回 null
 */
export function copyToClipboard(text) {
  return copyDetailed(text).via;
}

/**
 * 带原因的写入，供 HTTP 面板和 CLI 分辨"没装工具"与"装了但写不进去"。
 * 后者在服务器上很常见（X11 的 DISPLAY 指向一个已经死掉的 X server，
 * xclip 会一直等到超时），一句"复制失败"帮不上任何忙。
 * @returns {{ok: boolean, via: string|null, reason: string|null}}
 */
export function copyDetailed(text) {
  const value = String(text ?? '');
  if (!value) return { ok: false, via: null, reason: 'empty' };
  let via = null;
  if (process.platform === 'win32') via = copyWin(value);
  else if (process.platform === 'darwin') via = run('pbcopy', [], value) ? 'pbcopy' : null;
  else via = copyLinux(value);
  if (via) return { ok: true, via, reason: null };
  return { ok: false, via: null, reason: probe() ? 'write-failed' : 'no-backend' };
}

/** 当前平台是否具备剪贴板能力（doctor 用） */
export function clipboardAvailable() {
  return probe();
}

/**
 * 找可执行文件比"跑一次它"更准：`xclip --version` 在没有 X 显示时同样会失败，
 * 于是装了 xclip 的机器被判成没有剪贴板。which/where 只回答"在不在"。
 */
function exists(cmd) {
  const finder = process.platform === 'win32' ? 'where.exe' : 'which';
  return run(finder, [cmd]);
}

/**
 * 装了工具不等于能用：服务器的 xclip 二进制在，但没有 DISPLAY，
 * 写剪贴板一定失败。面板的"剪贴板可用"状态要回答的是"现在能不能写"。
 */
function probe() {
  if (process.platform === 'win32') return exists('clip.exe');
  if (process.platform === 'darwin') return exists('pbcopy');
  if (process.env.WAYLAND_DISPLAY && exists('wl-copy')) return true;
  if (process.env.DISPLAY && (exists('xclip') || exists('xsel'))) return true;
  return false;
}
