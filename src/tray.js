/**
 * 系统托盘常驻（对齐 OpenOTP/OTPeek/PhoneLinkCode 的托盘体验，差距 #12）。
 * Windows：PowerShell NotifyIcon 托盘——新验证码到达时气泡提示，
 * 右键菜单：复制最新验证码 / 打开数据目录 / 退出。
 * macOS/Linux：桌面通知已由 notify.js 覆盖，此命令给出替代指引。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const HOME_DIR = path.join(os.homedir(), '.otp2clip');
const PS1_PATH = path.join(HOME_DIR, 'tray.ps1');

const TRAY_PS1 = `# otp2clip tray — generated, safe to delete
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$hist = Join-Path $env:USERPROFILE '.otp2clip\\history.jsonl'
$dir  = Join-Path $env:USERPROFILE '.otp2clip'

$icon = New-Object System.Windows.Forms.NotifyIcon
$icon.Icon = [System.Drawing.SystemIcons]::Information
$icon.Text = 'otp2clip - email OTP to clipboard'
$icon.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$miCopy = $menu.Items.Add('Copy latest code')
$miDir  = $menu.Items.Add('Open data folder')
$miExit = $menu.Items.Add('Exit')
$icon.ContextMenuStrip = $menu

$miCopy.Add_Click({
  try {
    $line = Get-Content $hist -Tail 1 -ErrorAction Stop
    $item = $line | ConvertFrom-Json
    if ($item.code) {
      Set-Clipboard -Value $item.code
      $icon.ShowBalloonTip(2000, 'otp2clip', ('Copied: ' + $item.code), 'Info')
    }
  } catch { }
})
$miDir.Add_Click({ Start-Process explorer.exe $dir })
$miExit.Add_Click({ $icon.Visible = $false; $icon.Dispose(); [System.Windows.Forms.Application]::Exit() })

$script:lastTs = ''
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 2000
$timer.Add_Tick({
  try {
    $line = Get-Content $hist -Tail 1 -ErrorAction Stop
    $item = $line | ConvertFrom-Json
    if ($item.ts -and $item.ts -ne $script:lastTs) {
      $script:lastTs = $item.ts
      if ($script:lastTs -ne '') {
        $icon.ShowBalloonTip(4000, 'otp2clip', ('Code copied: ' + $item.code), 'Info')
      }
    }
  } catch { }
})
$timer.Start()
[System.Windows.Forms.Application]::Run()
`;

export function startTray() {
  if (process.platform !== 'win32') {
    return {
      ok: false,
      hint: '托盘常驻目前仅支持 Windows。macOS/Linux 桌面通知已由 notify: true 覆盖。',
    };
  }
  fs.mkdirSync(HOME_DIR, { recursive: true });
  fs.writeFileSync(PS1_PATH, '\uFEFF' + TRAY_PS1, 'utf8');
  const child = spawn('powershell.exe',
    ['-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', PS1_PATH],
    { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  return { ok: true, ps1: PS1_PATH, pid: child.pid };
}

export { PS1_PATH };
