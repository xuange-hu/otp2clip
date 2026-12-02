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
    const r = spawnSync(cmd, args, { input, encoding: 'utf8', timeout: 5000, windowsHide: true });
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
  const value = String(text ?? '');
  if (!value) return null;
  if (process.platform === 'win32') return copyWin(value);
  if (process.platform === 'darwin') return run('pbcopy', [], value) ? 'pbcopy' : null;
  return copyLinux(value);
}

/** 当前平台是否具备剪贴板能力（doctor 用） */
export function clipboardAvailable() {
  return copyToClipboard('') !== null || probe();
}

function probe() {
  const candidates = process.platform === 'win32' ? ['clip.exe', 'powershell.exe']
    : process.platform === 'darwin' ? ['pbcopy']
      : ['wl-copy', 'xclip', 'xsel'];
  for (const c of candidates) {
    // clip.exe 不认 --version（且传空输入会清空剪贴板），改用 where 探测存在性
    const args = c === 'clip.exe' ? []
      : c === 'powershell.exe' ? ['-NoProfile', '-Command', 'exit']
        : ['--version'];
    const cmd = c === 'clip.exe' ? 'where.exe' : c;
    const finalArgs = c === 'clip.exe' ? ['clip.exe'] : args;
    if (run(cmd, finalArgs, c === 'clip.exe' ? undefined : '')) return true;
  }
  return false;
}
