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

/**
 * 解析可用的 node.exe 路径。
 * 关键：不要把版本号写死。WorkBuddy 自带 node 在 versions/<ver>/ 下，
 * Node 一升级（22.22.2-6 → 22.23.4-6）旧路径就消失，守护进程直接 80070002 起不来。
 * 候选顺序：环境变量 → versions/current 指针解析 → process.execPath → PATH 里的 node。
 */
function resolveNodeCandidates() {
  const list = [];
  const push = (p) => { if (p && !list.includes(p)) list.push(p); };

  if (process.env.OTP2CLIP_NODE) push(process.env.OTP2CLIP_NODE);
  push(process.execPath);

  // WorkBuddy 托管 node：versions/current 是个只存版本号的指针文件
  const versionsDir = path.join(os.homedir(), '.workbuddy', 'binaries', 'node', 'versions');
  try {
    const cur = fs.readFileSync(path.join(versionsDir, 'current'), 'utf8').trim();
    if (cur) push(path.join(versionsDir, cur, 'node.exe'));
  } catch { /* 非托管环境，忽略 */ }
  // 兜底：versions 下按名字倒序取最新的一个（版本号自然排序对 22.x 足够）
  try {
    const dirs = fs.readdirSync(versionsDir)
      .filter((d) => /^\d+\.\d+\.\d+/.test(d))
      .sort((a, b) => {
        const pa = a.split(/[.-]/).map(Number);
        const pb = b.split(/[.-]/).map(Number);
        for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
          if ((pa[i] || 0) !== (pb[i] || 0)) return (pb[i] || 0) - (pa[i] || 0);
        }
        return 0;
      });
    for (const d of dirs) push(path.join(versionsDir, d, 'node.exe'));
  } catch { /* ignore */ }

  return list.filter((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
}

/** VBS 里用一串候选路径 + 存在性检查，避免写死单一版本 */
function vbsNodePicker(candidates) {
  const arr = candidates.length ? candidates : [process.execPath];
  const quoted = arr.map((p) => `"${p.replace(/"/g, '""')}"`).join(', ');
  return [
    `' pick the first existing node.exe (survives Node upgrades)`,
    `cands = Array(${quoted})`,
    `nodeExe = ""`,
    `For Each c In cands`,
    `  If nodeExe = "" Then`,
    `    If CreateObject("Scripting.FileSystemObject").FileExists(c) Then nodeExe = c`,
    `  End If`,
    `Next`,
    `If nodeExe = "" Then`,
    `  MsgBox "otp2clip: no node.exe found. Reinstall Node or run otp2clip install-service again.", 48, "otp2clip"`,
    `  WScript.Quit 1`,
    `End If`,
  ].join('\r\n');
}

function win() {
  const startup = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
    'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
  const vbsPath = path.join(PROJECT_ROOT, 'scripts', 'otp2clip-hidden.vbs');
  const batPath = path.join(startup, 'otp2clip-startup.bat');

  fs.mkdirSync(path.join(PROJECT_ROOT, 'scripts'), { recursive: true });
  // 直接由 WScript.Shell.Run 启动 node（不经 cmd，避免 cmd /c 引号剥离问题）；
  // 注释用纯 ASCII，VBS 按 ANSI 读取，非 ASCII 注释会乱码。
  const candidates = resolveNodeCandidates();
  fs.writeFileSync(vbsPath,
    `' otp2clip hidden daemon (auto-restart on crash)\r\n` +
    `Set sh = CreateObject("WScript.Shell")\r\n` +
    vbsNodePicker(candidates) + '\r\n' +
    `script = "${BIN.replace(/"/g, '""')}"\r\n` +
    `Do\r\n  sh.Run """" & nodeExe & """" & " """ & script & """ run", 0, True\r\n  WScript.Sleep 5000\r\nLoop\r\n`,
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
  const NODE = resolveNodeCandidates()[0] || process.execPath;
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
  const NODE = resolveNodeCandidates()[0] || process.execPath;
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

/**
 * 自愈：若已安装的 Windows 守护 VBS 里的候选 node 路径全部失效
 * （典型场景：Node 升级，22.22.2-6 → 22.23.4-6，旧路径消失导致 80070002），
 * 就地用当前可用路径重写。返回是否发生了修复。
 */
export function healDaemonVbs() {
  if (process.platform !== 'win32') return false;
  const vbsPath = path.join(PROJECT_ROOT, 'scripts', 'otp2clip-hidden.vbs');
  if (!fs.existsSync(vbsPath)) return false;

  const content = fs.readFileSync(vbsPath, 'utf8');
  // 提取 cands = Array("a", "b") 里的所有候选
  const m = content.match(/cands\s*=\s*Array\(([^)]*)\)/);
  const listed = m
    ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1])
    : [];
  const anyAlive = listed.some((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
  if (anyAlive && listed.length > 0) return false; // 还有可用路径，无需修

  const candidates = resolveNodeCandidates();
  if (candidates.length === 0) return false;
  win(); // 用最新候选整体重写 VBS + 启动 bat
  return true;
}
