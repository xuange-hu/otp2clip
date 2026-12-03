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
import { spawnSync } from 'node:child_process';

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

$hist = Join-Path $env:USERPROFILE '.otp2clip\\history.jsonl'
function Paste-LastCode {
  try {
    $line = Get-Content $hist -Tail 1 -ErrorAction Stop
    $item = $line | ConvertFrom-Json
    if ($item.code) {
      Set-Clipboard -Value $item.code
      Start-Sleep -Milliseconds 120
      [System.Windows.Forms.SendKeys]::SendWait("^v")
    }
  } catch { }
}

# MOD_CONTROL=2 + MOD_ALT=1 = 3 ; VK 'V' = 0x56
[void][OtpHotkey]::RegisterHotKey([IntPtr]::Zero, 1, 3, 0x56)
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

export function installHotkey() {
  if (process.platform !== 'win32') {
    return {
      ok: false,
      hint: '全局热键守护目前仅支持 Windows。macOS 可用系统「快捷指令」绑 ⌘V；Linux 可用 xbindkeys 调 otp2clip get --raw。',
    };
  }
  fs.mkdirSync(HOME_DIR, { recursive: true });
  fs.writeFileSync(PS1_PATH, '\uFEFF' + HOTKEY_PS1, 'utf8');
  const startup = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
    'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
  fs.mkdirSync(startup, { recursive: true });
  const batPath = path.join(startup, 'otp2clip-hotkey.bat');
  fs.writeFileSync(batPath,
    `@echo off\r\npowershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "${PS1_PATH}"\r\n`, 'utf8');
  // 立即拉起一次
  spawnSync('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', PS1_PATH],
    { detached: true, stdio: 'ignore', windowsHide: true }).unref?.();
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
