/**
 * 自动粘贴（对齐 OpenOTP 的 ⌃⌥V 自动输入，opt-in）。
 * 复制进剪贴板后，向当前焦点窗口发送 Ctrl+V，把验证码直接“打进”输入框。
 * 默认关闭（config.autoPaste=true 才启用）——误粘贴风险由用户自行权衡。
 * 全部静默失败：注入不可用时不影响剪贴板主链路。
 */
import { spawnSync } from 'node:child_process';

function run(cmd, args, timeout = 5000) {
  try {
    return spawnSync(cmd, args, { timeout, windowsHide: true });
  } catch {
    return null;
  }
}

/** 向焦点窗口发送一次粘贴键。返回是否发出成功。 */
export function sendPaste() {
  if (process.platform === 'win32') {
    const r = run('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait("^v")',
    ]);
    return !!r && r.status === 0;
  }
  if (process.platform === 'darwin') {
    const r = run('osascript', ['-e', 'tell application "System Events" to keystroke "v" using command down']);
    return !!r && r.status === 0;
  }
  // Linux: xdotool 优先，xte 兜底
  let r = run('xdotool', ['key', 'ctrl+v']);
  if (r && r.status === 0) return true;
  r = run('xte', ['keydown Control_L', 'key v', 'keyup Control_L']);
  return !!r && r.status === 0;
}
