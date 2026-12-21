/**
 * 全局快捷键自动输入（对齐 OpenOTP ⌃⌥V，差距 #11，opt-in）。
 *
 * Windows 实现：生成 PowerShell 守护脚本（RegisterHotKey Ctrl+Alt+V），
 * 按键时从 history.jsonl 取最近一个验证码 → 写剪贴板 → 向焦点窗口发 Ctrl+V。
 * 邮件到达即自动粘贴走 config.autoPaste；本模块负责"随时手动唤起再粘一次"。
 * macOS/Linux 不做全局热键注入（原生工具链差异大），命令给出替代指引。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const HOME_DIR = path.join(os.homedir(), '.otp2clip');
const PS1_PATH = path.join(HOME_DIR, 'hotkey.ps1');

// PS 5.1 默认按 ANSI 解析无 BOM 脚本——写 UTF-8 BOM 保证中文字符串不乱码
const HOTKEY_PS1 = `# otp2clip hotkey daemon (Ctrl+Alt+V) — generated, safe to delete
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class OtpHotkey {
  [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);
  [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr hWnd, int id);
  [StructLayout(LayoutKind.Sequential)]
  public struct MSG { public IntPtr hWnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int ptX; public int ptY; }
  [DllImport("user32.dll")] public static extern bool PeekMessage(out MSG m, IntPtr hWnd, uint min, uint max, uint remove);
  [DllImport("user32.dll")] public static extern bool TranslateMessage(ref MSG m);
  [DllImport("user32.dll")] public static extern IntPtr DispatchMessage(ref MSG m);
}
"@

$node = '__NODE__'
$cli = '__CLI__'
function Paste-LastCode {
  try {
    # v1.5.4：留档是加密的（enc:dpapi:...），必须让 CLI 解密后再取，
    # 绝不能直接读 history.jsonl 末行——那会把密文粘到输入框里。
    $code = $null
    if ((Test-Path $node) -and (Test-Path $cli)) {
      $code = (& $node $cli history --hours 72 --limit 1 --raw 2>$null) -join ''
      if ($LASTEXITCODE -ne 0) { $code = $null }
    }
    if (-not $code) { return }
    Set-Clipboard -Value $code
    Start-Sleep -Milliseconds 120
    [System.Windows.Forms.SendKeys]::SendWait("^v")
  } catch { }
}

# MOD_CONTROL=2 + MOD_ALT=1 = 3 ; VK 'V' = 0x56
$regOk = [OtpHotkey]::RegisterHotKey([IntPtr]::Zero, 1, 3, 0x56)
if (-not $regOk) {
  # 静默失败最坑：热键被别的程序占用时守护照常跑、Ctrl+Alt+V 却毫无反应。
  # 弹一次提示让用户知道，而不是让功能悄悄消失。
  Add-Type -AssemblyName System.Windows.Forms
  $n = New-Object System.Windows.Forms.NotifyIcon
  $n.Icon = [System.Drawing.SystemIcons]::Warning
  $n.Visible = $true
  $n.ShowBalloonTip(5000, 'otp2clip', 'Ctrl+Alt+V 热键注册失败（可能被其他程序占用）。请关闭占用程序后重试 otp2clip hotkey install', 'Warning')
  Start-Sleep -Seconds 6
  $n.Dispose()
  exit 1
}
$msg = New-Object OtpHotkey+MSG
while ($true) {
  while ([OtpHotkey]::PeekMessage([ref]$msg, [IntPtr]::Zero, 0, 0, 1)) {
    if ($msg.message -eq 0x0312) { Paste-LastCode }
    [void][OtpHotkey]::TranslateMessage([ref]$msg)
    [void][OtpHotkey]::DispatchMessage([ref]$msg)
  }
  Start-Sleep -Milliseconds 50
}
`;

/** 渲染热键脚本：把当前 node 与 CLI 的绝对路径写进去（热键进程由启动项拉起，没有工作目录可依赖） */
export function renderHotkeyScript() {
  const cliPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'otp2clip.js');
  return HOTKEY_PS1
    .replace('__NODE__', process.execPath.replace(/'/g, "''"))
    .replace('__CLI__', cliPath.replace(/'/g, "''"));
}

export function installHotkey() {
  if (process.platform !== 'win32') {
    return {
      ok: false,
      hint: '全局热键守护目前仅支持 Windows。macOS 可用系统「快捷指令」绑 ⌘V；Linux 可用 xbindkeys 调 otp2clip get --raw。',
    };
  }
  fs.mkdirSync(HOME_DIR, { recursive: true });
  fs.writeFileSync(PS1_PATH, '\uFEFF' + renderHotkeyScript(), 'utf8');
  const startup = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
    'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
  fs.mkdirSync(startup, { recursive: true });
  const batPath = path.join(startup, 'otp2clip-hotkey.bat');
  fs.writeFileSync(batPath,
    `@echo off\r\npowershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "${PS1_PATH}"\r\n`, 'utf8');
  // 立即拉起一次。
  // 注意：守护脚本是 `while ($true)` 常驻进程——绝不能用 spawnSync 拉起，
  // 它会一直等守护退出，`otp2clip hotkey install` 直接永久卡死。
  // 用 spawn + detached + unref：进程自持，命令立即返回。
  try {
    spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', PS1_PATH],
      { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch { /* ignore */ }
  return { ok: true, installed: [PS1_PATH, batPath] };
}

export function uninstallHotkey() {
  const removed = [];
  const startup = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
    'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
  const batPath = path.join(startup, 'otp2clip-hotkey.bat');
  for (const p of [batPath, PS1_PATH]) {
    try { fs.unlinkSync(p); removed.push(p); } catch { /* 不存在 */ }
  }
  // 结束守护进程
  try {
    spawnSync('powershell.exe', ['-NoProfile', '-Command',
      "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -match 'hotkey.ps1' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"],
    { timeout: 8000, windowsHide: true });
  } catch { /* ignore */ }
  return { removed };
}

export { PS1_PATH };
