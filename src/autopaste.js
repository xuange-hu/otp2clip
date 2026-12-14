/**
 * 自动粘贴（对齐 OpenOTP 的 ⌃⌥V 自动输入，opt-in）。
 * 复制进剪贴板后，向当前焦点窗口发送 Ctrl+V，把验证码直接“打进”输入框。
 * 默认关闭（config.autoPaste=true 才启用）。
 *
 * v1.5.4 起不再"盲发"：
 * 旧实现抓到什么窗口就往哪里粘 —— 200ms 内你一按 Alt+Tab，验证码就进了别人的输入框。
 * 现在 PowerShell 里先记下前台窗口句柄，短暂延时后比对：
 *   - 句柄变了 → 不发送，返回 { sent:false, reason:'focus-changed' }
 *   - 提权窗口（UIPI）→ SendKeys 抛错，返回 { sent:false, reason:'uipi' }
 * 这些情况由调用方写进日志/托盘提示，绝不再"静默当成成功"。
 */
import { spawnSync } from 'node:child_process';

function run(cmd, args, timeout = 8000) {
  try {
    return spawnSync(cmd, args, { timeout, windowsHide: true, encoding: 'utf8' });
  } catch {
    return null;
  }
}

const WIN_PS = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Otp2ClipWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
"@
$h0 = [Otp2ClipWin]::GetForegroundWindow()
Start-Sleep -Milliseconds __DELAY__
$h1 = [Otp2ClipWin]::GetForegroundWindow()
if ($h0 -ne $h1) { Write-Output "MISMATCH"; exit 3 }
try {
  [System.Windows.Forms.SendKeys]::SendWait("^v")
  Write-Output "SENT"
} catch {
  Write-Output ("FAILED: " + $_.Exception.GetType().Name)
  exit 4
}
`.trim();

/**
 * 向焦点窗口发送一次粘贴键。
 * @param {{delayMs?: number}} [opts]
 * @returns {{sent: boolean, reason: string}}
 */
export function sendPaste({ delayMs = 300 } = {}) {
  if (process.platform === 'win32') {
    const script = WIN_PS.replace('__DELAY__', String(Math.max(50, Number(delayMs) || 300)));
    const r = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
    if (!r) return { sent: false, reason: 'spawn-failed' };
    const out = String(r.stdout || '').trim();
    if (r.status === 0 && out.includes('SENT')) return { sent: true, reason: 'sent' };
    if (out.includes('MISMATCH')) return { sent: false, reason: 'focus-changed' };
    if (r.status === 4) return { sent: false, reason: 'uipi-or-injection-blocked' };
    return { sent: false, reason: `exit-${r.status}` };
  }

  if (process.platform === 'darwin') {
    const r = run('osascript', ['-e', 'tell application "System Events" to keystroke "v" using command down']);
    return r && r.status === 0 ? { sent: true, reason: 'sent' } : { sent: false, reason: 'osascript-failed' };
  }

  // Linux: xdotool 优先，xte 兜底
  let r = run('xdotool', ['key', 'ctrl+v']);
  if (r && r.status === 0) return { sent: true, reason: 'sent' };
  r = run('xte', ['keydown Control_L', 'key v', 'keyup Control_L']);
  return r && r.status === 0 ? { sent: true, reason: 'sent' } : { sent: false, reason: 'no-x11-tool' };
}