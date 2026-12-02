/**
 * 开机自启 / 常驻服务安装：
 *   Windows → 启动文件夹 bat + 隐藏 VBS 守护（崩溃自动重启）
 *   macOS   → LaunchAgent（launchd）
 *   Linux   → systemd user unit
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(HERE, '..');
const BIN = path.join(PROJECT_ROOT, 'bin', 'otp2clip.js');
const NODE = process.execPath;

function win() {
  const startup = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
    'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
  const vbsPath = path.join(PROJECT_ROOT, 'scripts', 'otp2clip-hidden.vbs');
  const batPath = path.join(startup, 'otp2clip-startup.bat');

  fs.mkdirSync(path.join(PROJECT_ROOT, 'scripts'), { recursive: true });
  // 直接由 WScript.Shell.Run 启动 node（不经 cmd，避免 cmd /c 引号剥离问题）；
  // 注释用纯 ASCII，VBS 按 ANSI 读取，非 ASCII 注释会乱码。
  fs.writeFileSync(vbsPath,
    `' otp2clip hidden daemon (auto-restart on crash)\r\n` +
    `Set sh = CreateObject("WScript.Shell")\r\n` +
    `nodeExe = """${NODE}"""\r\n` +
    `script = """${BIN}"""\r\n` +
    `Do\r\n  sh.Run nodeExe & " " & script & " run", 0, True\r\n  WScript.Sleep 5000\r\nLoop\r\n`,
    'utf8');
  fs.mkdirSync(startup, { recursive: true });
  fs.writeFileSync(batPath,
    `@echo off\r\nwscript.exe "${vbsPath}"\r\n`, 'utf8');
  return { installed: [vbsPath, batPath] };
}

function winUninstall() {
  const startup = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
    'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
  const removed = [];
  for (const p of [path.join(startup, 'otp2clip-startup.bat'), path.join(PROJECT_ROOT, 'scripts', 'otp2clip-hidden.vbs')]) {
    try { fs.unlinkSync(p); removed.push(p); } catch { /* ignore */ }
  }
  return { removed };
}

function darwin() {
  const plistDir = path.join(os.homedir(), 'Library', 'LaunchAgents');
  const plistPath = path.join(plistDir, 'com.otp2clip.watch.plist');
  fs.mkdirSync(plistDir, { recursive: true });
  fs.writeFileSync(plistPath, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.otp2clip.watch</string>
  <key>ProgramArguments</key><array><string>${NODE}</string><string>${BIN}</string><string>run</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${path.join(os.homedir(), '.otp2clip', 'launchd.out.log')}</string>
  <key>StandardErrorPath</key><string>${path.join(os.homedir(), '.otp2clip', 'launchd.err.log')}</string>
</dict></plist>`, 'utf8');
  return {
    installed: [plistPath],
    hint: `执行 \`launchctl load -w ${plistPath}\` 立即生效（macOS 12+ 可用 \`launchctl bootstrap gui/$(id -u) ${plistPath}\`）`,
  };
}

function darwinUninstall() {
  const plistPath = path.join(os.homedir(), 'Library', 'LaunchAgents', 'com.otp2clip.watch.plist');
  try { fs.unlinkSync(plistPath); return { removed: [plistPath] }; } catch { return { removed: [] }; }
}

function linux() {
  const unitDir = path.join(os.homedir(), '.config', 'systemd', 'user');
  const unitPath = path.join(unitDir, 'otp2clip.service');
  fs.mkdirSync(unitDir, { recursive: true });
  fs.writeFileSync(unitPath, `[Unit]
Description=otp2clip - copy email OTP codes to clipboard
After=network-online.target

[Service]
ExecStart=${NODE} ${BIN} run
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
`, 'utf8');
  return {
    installed: [unitPath],
    hint: '执行 `systemctl --user daemon-reload && systemctl --user enable --now otp2clip` 立即生效',
  };
}

function linuxUninstall() {
  const unitPath = path.join(os.homedir(), '.config', 'systemd', 'user', 'otp2clip.service');
  try { fs.unlinkSync(unitPath); return { removed: [unitPath], hint: '执行 `systemctl --user daemon-reload` 刷新' }; } catch { return { removed: [] }; }
}

export function installService() {
  if (process.platform === 'win32') return win();
  if (process.platform === 'darwin') return darwin();
  return linux();
}

export function uninstallService() {
  if (process.platform === 'win32') return winUninstall();
  if (process.platform === 'darwin') return darwinUninstall();
  return linuxUninstall();
}
