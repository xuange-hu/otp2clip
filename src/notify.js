/**
 * 可选桌面通知（复制成功提示）。全部静默失败。
 */
import { spawn } from 'node:child_process';

// 通知是"尽力而为"的旁路：绝不能用 spawnSync——Windows 分支的脚本内
// Start-Sleep 5 会让每次调用阻塞投递线程约 5 秒，验证码投递管线被通知拖死。
// spawn 分离自持，进程立即返回。
function run(cmd, args) {
  try {
    spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref?.();
  } catch { /* ignore */ }
}

export function notify(title, message) {
  if (process.platform === 'win32') {
    const ps = [
      '-NoProfile', '-Command',
      `Add-Type -AssemblyName System.Windows.Forms; ` +
      `$n=New-Object System.Windows.Forms.NotifyIcon; ` +
      `$n.Icon=[System.Drawing.SystemIcons]::Information; $n.Visible=$true; ` +
      `$n.ShowBalloonTip(4000, '${String(title).replace(/'/g, "''")}', '${String(message).replace(/'/g, "''")}', 'Info'); ` +
      `Start-Sleep -Seconds 5; $n.Dispose()`,
    ];
    run('powershell.exe', ps);
    return;
  }
  if (process.platform === 'darwin') {
    run('osascript', ['-e', `display notification "${String(message).replace(/"/g, '\\"')}" with title "${String(title).replace(/"/g, '\\"')}"`]);
    return;
  }
  run('notify-send', [title, message]);
}
