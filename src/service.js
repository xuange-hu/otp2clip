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

/**
 * Windows 守护 VBS 源码（自寻址版，v1.5.0）。
 *
 * 旧版本把 `versions\<ver>\node.exe` 写死进脚本，Node 一升级路径就消失
 * （真实事故：22.22.2-6 被清理后，ui-hidden.vbs 再也没能启动过面板）。
 * 现在脚本运行时自己找 node：系统安装 → 托管运行时的 current 指针 →
 * 任意版本目录 → PATH。项目根目录也由 ScriptFullName 推导，不写死用户名。
 *
 * 注释保持纯 ASCII：VBS 按 ANSI 读取，非 ASCII 注释会乱码。
 */
function vbsDaemonSource() {
  return [
    "' otp2clip hidden daemon (auto-restart, self-locating node)",
    "' v1.5.1: Node discovery is version-independent on purpose.",
    "' Writing versions\\<ver>\\node.exe into this file used to break the daemon the",
    "' moment Node was upgraded (the old path simply disappears). Instead we probe",
    "' the system install, the managed runtime's \"current\" pointer, then PATH.",
    'Option Explicit',
    'Dim fso, sh, nodeExe, scriptPath, rootDir, versDir, ptr, cur, p, folder',
    'Dim f, e, out, lines, oneLine, t0, failCount, rc',
    '',
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    'Set sh = CreateObject("WScript.Shell")',
    '',
    "' this file lives in <project>\\scripts\\, entry point is <project>\\bin\\otp2clip.js",
    'rootDir = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))',
    'scriptPath = rootDir & "\\bin\\otp2clip.js"',
    '',
    'nodeExe = ""',
    "' 1) machine-wide Node.js install",
    'p = sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\\nodejs\\node.exe"',
    'If fso.FileExists(p) Then nodeExe = p',
    'If nodeExe = "" Then',
    '  p = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\\Programs\\nodejs\\node.exe"',
    '  If fso.FileExists(p) Then nodeExe = p',
    'End If',
    "' 2) managed runtimes: follow versions\\current, then scan any version folder",
    'If nodeExe = "" Then',
    '  versDir = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\\.workbuddy\\binaries\\node\\versions"',
    '  ptr = versDir & "\\current"',
    '  If fso.FileExists(ptr) Then',
    '    Set f = fso.OpenTextFile(ptr, 1)',
    '    cur = Trim(f.ReadAll)',
    '    f.Close',
    '    If fso.FileExists(versDir & "\\" & cur & "\\node.exe") Then nodeExe = versDir & "\\" & cur & "\\node.exe"',
    '  End If',
    '  If nodeExe = "" And fso.FolderExists(versDir) Then',
    '    For Each folder In fso.GetFolder(versDir).SubFolders',
    '      If nodeExe = "" Then',
    '        If fso.FileExists(folder.Path & "\\node.exe") Then nodeExe = folder.Path & "\\node.exe"',
    '      End If',
    '    Next',
    '  End If',
    'End If',
    "' 3) whatever node.exe is on PATH",
    'If nodeExe = "" Then',
    '  On Error Resume Next',
    '  Set e = sh.Exec("cmd /c where node")',
    '  out = e.StdOut.ReadAll',
    '  On Error GoTo 0',
    '  For Each oneLine In Split(out, vbCrLf)',
    '    oneLine = Trim(oneLine)',
    '    If nodeExe = "" Then',
    '      If oneLine <> "" Then',
    '        If fso.FileExists(oneLine) Then nodeExe = oneLine',
    '      End If',
    '    End If',
    '  Next',
    'End If',
    '',
    'If nodeExe = "" Then',
    '  MsgBox "otp2clip: no node.exe found." & vbCrLf & vbCrLf & _',
    '    "Install Node.js 18+ from https://nodejs.org, then run:" & vbCrLf & _',
    '    "    node bin\\otp2clip.js install-service", 48, "otp2clip"',
    '  WScript.Quit 1',
    'End If',
    '',
    "' restart loop: exit code 0 means a stop was requested -> quit instead of restarting.",
    "' Otherwise 5s restart; after 10 consecutive fast failures back off to 60s so a",
    "' broken config cannot spin the CPU and flood the log every 5 seconds.",
    'failCount = 0',
    'Do',
    '  t0 = Timer',
    '  rc = sh.Run("""" & nodeExe & """ """ & scriptPath & """ run", 0, True)',
    '  If rc = 0 Then',
    "'   graceful stop (otp2clip stop) or Ctrl+C: leave the loop, no restart",
    '    Exit Do',
    '  End If',
    '  If Timer - t0 < 5 Then',
    '    failCount = failCount + 1',
    '  Else',
    '    failCount = 0',
    '  End If',
    '  If failCount >= 10 Then',
    '    WScript.Sleep 60000',
    '    failCount = 0',
    '  Else',
    '    WScript.Sleep 5000',
    '  End If',
    'Loop',
    '',
  ].join('\r\n');
}

function win() {
  const startup = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
    'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
  const vbsPath = path.join(PROJECT_ROOT, 'scripts', 'otp2clip-hidden.vbs');
  const batPath = path.join(startup, 'otp2clip-startup.bat');

  fs.mkdirSync(path.join(PROJECT_ROOT, 'scripts'), { recursive: true });
  // 直接由 WScript.Shell.Run 启动 node（不经 cmd，避免 cmd /c 引号剥离问题）。
  // 路径全部在 VBS 内部自寻址，这里不嵌入用户名/版本号。
  fs.writeFileSync(vbsPath, vbsDaemonSource(), 'utf8');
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
  // v1.5.0 起的守护脚本运行时自寻址 node 路径，不再需要外部重写
  if (content.includes('self-locating node')) return false;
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
