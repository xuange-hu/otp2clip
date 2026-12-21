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
import { fileURLToPath } from 'node:url';

const HOME_DIR = path.join(os.homedir(), '.otp2clip');
const PS1_PATH = path.join(HOME_DIR, 'tray.ps1');

const TRAY_PS1 = `# otp2clip tray - generated, safe to delete
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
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

# v1.5.5: history.jsonl is DPAPI-encrypted on disk since v1.5.4. Reading the raw
# last line would copy ciphertext ("enc:dpapi:...") into the clipboard, so the
# copy action must go through the CLI, which decrypts first. Same for the
# balloon text - showing ciphertext confuses everyone.
function Get-LatestCode {
  if ((Test-Path '__NODE__') -and (Test-Path '__CLI__')) {
    $out = & '__NODE__' '__CLI__' history --hours 72 --limit 1 --raw 2>$null
    if ($LASTEXITCODE -eq 0 -and $out) { return $out }
  }
  return $null
}

$miCopy.Add_Click({
  try {
    $code = Get-LatestCode
    if ($code) {
      Set-Clipboard -Value $code
      $icon.ShowBalloonTip(2000, 'otp2clip', ('Copied: ' + $code), 'Info')
    } else {
      $icon.ShowBalloonTip(2000, 'otp2clip', 'No code yet (or decryption failed)', 'Info')
    }
  } catch { }
})
$miDir.Add_Click({ Start-Process explorer.exe $dir })
$miExit.Add_Click({ $icon.Visible = $false; $icon.Dispose(); [System.Windows.Forms.Application]::Exit() })

$script:lastCode = ''
$timer = New-Object System.Windows.Forms.Timer
# 取码必须走 CLI（留档已加密），每次 tick 就是一个 node 进程。2 秒一次
# = 每分钟 30 个进程，开销大且剪贴板操作互相抢占；验证码是低频事件，
# 5 秒的感知延迟完全可接受。
$timer.Interval = 5000
$timer.Add_Tick({
  try {
    $code = Get-LatestCode
    if ($code -and $code -ne $script:lastCode) {
      $script:lastCode = $code
      $icon.ShowBalloonTip(4000, 'otp2clip', ('Code copied: ' + $code), 'Info')
    }
  } catch { }
})
$timer.Start()
[System.Windows.Forms.Application]::Run()
`;

/**
 * 生成托盘脚本时把 node 与 CLI 的绝对路径写进去（托盘进程由命令拉起，
 * 没有工作目录可依赖）。与 hotkey.js 同一套渲染逻辑。
 */
function renderTrayScript() {
  const cliPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'otp2clip.js');
  const node = process.execPath.replace(/'/g, "''");
  const cli = cliPath.replace(/'/g, "''");
  return TRAY_PS1.replace('__NODE__', node).replace('__CLI__', cli);
}

export function startTray() {
  if (process.platform !== 'win32') {
    return {
      ok: false,
      hint: '托盘常驻目前仅支持 Windows。macOS/Linux 桌面通知已由 notify: true 覆盖。',
    };
  }
  fs.mkdirSync(HOME_DIR, { recursive: true });
  fs.writeFileSync(PS1_PATH, '\uFEFF' + renderTrayScript(), 'utf8');
  const child = spawn('powershell.exe',
    ['-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', PS1_PATH],
    { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  return { ok: true, ps1: PS1_PATH, pid: child.pid };
}

export { PS1_PATH };
