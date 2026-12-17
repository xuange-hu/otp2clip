/**
 * 凭证加密存储（对齐 PhoneLinkCode DPAPI / OTPeek Keychain 的做法）。
 *
 * 平台后端：
 *   win32  → DPAPI（PowerShell ProtectedData，CurrentUser 作用域）
 *   darwin → macOS Keychain（security add/find-generic-password）
 *   linux  → 明文文件 + 0600 权限（无桌面钥匙串时的兜底，doctor 会提示）
 *
 * 存储位置：~/.otp2clip/secrets.json
 * config.json 里 secret 字段可引用："secret": "sec:qq-mail"（指向本店的 qq-mail 条目）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as logger from './log.js';

/** 存储路径在调用时解析：允许测试通过 OTP2CLIP_SECRETS_FILE 隔离，避免污染真实密钥库 */
function secretsFile() {
  return process.env.OTP2CLIP_SECRETS_FILE || path.join(os.homedir(), '.otp2clip', 'secrets.json');
}
export const SECRETS_FILE = path.join(os.homedir(), '.otp2clip', 'secrets.json');
const SERVICE = 'otp2clip';

function loadStore() {
  try { return JSON.parse(fs.readFileSync(secretsFile(), 'utf8')); } catch { return {}; }
}

function saveStore(store) {
  const file = secretsFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // 原子写（tmp + rename）：secrets.json 是全量覆盖写，守护进程与 CLI 并发
  // setSecret 时非原子写会互相截断对方的 JSON，半个文件让两边都读不出东西。
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  try { fs.renameSync(tmp, file); } catch { /* Windows 目标被占用时降级直写 */ fs.writeFileSync(file, JSON.stringify(store, null, 2), 'utf8'); }
  try { fs.chmodSync(file, 0o600); } catch { /* Windows 无 POSIX 权限 */ }
}

function b64(s) { return Buffer.from(s, 'utf8').toString('base64'); }
function unb64(s) { return Buffer.from(s, 'base64').toString('utf8'); }

/** win32 DPAPI：密文绑定当前 Windows 用户（stdin/stdout 走 base64 避开控制台编码问题） */
function dpapiProtect(plain) {
  const ps = `Add-Type -AssemblyName System.Security;` +
    `$b=[Convert]::FromBase64String([Console]::In.ReadToEnd());` +
    `$e=[Security.Cryptography.ProtectedData]::Protect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);` +
    `[Console]::Out.Write([Convert]::ToBase64String($e));`;
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    input: b64(plain), encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 20,
  });
  return out.trim();
}

function dpapiUnprotect(blob) {
  const ps = `Add-Type -AssemblyName System.Security;` +
    `$b=[Convert]::FromBase64String([Console]::In.ReadToEnd());` +
    `$d=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);` +
    `[Console]::Out.Write([Convert]::ToBase64String($d));`;
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    input: blob.trim(), encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 20,
  });
  return unb64(out.trim());
}

/** macOS Keychain */
function keychainSet(name, value) {
  // 不再"先删后写"：旧实现 delete 成功后若 add 失败（钥匙串锁定 / CI 无解锁的
  // 登录钥匙串），旧条目已被删掉、新值又没写进去——凭证永久丢失。现在直接 add -U
  // （-U 本身就是覆盖写）：add 失败时旧条目完好无损，setSecret 捕获异常后退回
  // 0600 文件，用户最多换存储位置，不会丢凭证。
  // 超时是必须的：钥匙串被锁或弹不出对话框时，security 会一直等，进程跟着挂死
  // （CI 上表现为 job 永远 in_progress）。
  execFileSync('security', ['add-generic-password', '-s', SERVICE, '-a', name, '-w', value, '-U'], { stdio: 'ignore', timeout: 5000 });
}

/**
 * 当前钥匙串能不能写。macOS 的 GitHub runner 没有解锁的登录钥匙串，
 * `security add-generic-password` 会直接失败——这是环境限制，不是产品缺陷，
 * doctor 和测试都需要能区分"钥匙串坏了"和"这台机器没有钥匙串"。
 */
export function keychainWritable() {
  if (process.platform !== 'darwin') return false;
  const probe = `otp2clip-probe-${process.pid}`;
  try {
    execFileSync('security', ['add-generic-password', '-s', SERVICE, '-a', probe, '-w', 'x', '-U'], { stdio: 'ignore', timeout: 5000 });
    try { execFileSync('security', ['delete-generic-password', '-s', SERVICE, '-a', probe], { stdio: 'ignore', timeout: 5000 }); } catch { /* ignore */ }
    return true;
  } catch {
    return false;
  }
}

function keychainGet(name) {
  const out = execFileSync('security', ['find-generic-password', '-s', SERVICE, '-a', name, '-w'], { encoding: 'utf8' });
  return out.trim();
}

export function backend() {
  if (process.platform === 'win32') return 'dpapi';
  if (process.platform === 'darwin') return 'keychain';
  return 'plaintext-file';
}

/**
 * 写入/更新一个凭证条目。
 * @param {string} name  条目名（config.json 里用 "sec:<name>" 引用）
 * @param {string} value 授权码 / 应用密码
 * @param {{pin?: string}} [opts] pin 时先派生混淆（弱保护，防随手翻文件）
 */
export function setSecret(name, value, opts = {}) {
  if (!name || !value) throw new Error('setSecret 需要 name 和 value');
  let payload = value;
  if (opts.pin) payload = `${opts.pin.length}:${opts.pin}${value}`;
  const store = loadStore();
  const be = backend();
  const pinned = Boolean(opts.pin);
  if (be === 'dpapi') {
    store[name] = { v: dpapiProtect(payload), be, pinned };
  } else if (be === 'keychain') {
    try {
      keychainSet(`${SERVICE}:${name}`, payload);
      store[name] = { be, pinned };
    } catch (e) {
      // 钥匙串写不进去（ssh 会话、未解锁的登录钥匙串）不该让整个工具瘫掉：
      // 退回 0600 文件并把降级说出来，用户至少知道自己的凭证存在哪。
      logger.warn(`钥匙串不可用（${e.message.split('\n')[0]}），凭证改存 ~/.otp2clip/secrets.json（0600）`);
      store[name] = { v: b64(payload), be: 'plaintext-file', pinned };
    }
  } else {
    store[name] = { v: b64(payload), be, pinned }; // 0600 文件兜底
  }
  saveStore(store);
  return { name, be };
}

export function getSecret(name, opts = {}) {
  const store = loadStore();
  const entry = store[name];
  if (!entry) return null;
  if (entry.pinned && !opts.pin) return null; // PIN 条目必须带 PIN 访问
  let payload;
  if (entry.be === 'dpapi') payload = dpapiUnprotect(entry.v);
  else if (entry.be === 'keychain') payload = keychainGet(`${SERVICE}:${name}`);
  else payload = unb64(entry.v);
  if (entry.pinned) {
    const m = payload.match(/^(\d+):/);
    if (!m) return null;
    const len = Number(m[1]);
    const pin = payload.slice(m[0].length, m[0].length + len);
    if (pin !== opts.pin) return null;
    return payload.slice(m[0].length + len);
  }
  return payload;
}

export function removeSecret(name) {
  const store = loadStore();
  if (!store[name]) return false;
  if (store[name].be === 'keychain') {
    try { execFileSync('security', ['delete-generic-password', '-s', SERVICE, '-a', `${SERVICE}:${name}`], { stdio: 'ignore' }); } catch { /* ignore */ }
  }
  delete store[name];
  saveStore(store);
  return true;
}

export function listSecrets() {
  const store = loadStore();
  return Object.entries(store).map(([name, e]) => ({ name, be: e.be || 'unknown' }));
}

/** config.json 的 "sec:<name>" 解析；普通字符串原样返回 */
export function resolveSecretRef(value, opts = {}) {
  if (typeof value === 'string' && value.startsWith('sec:')) {
    const name = value.slice(4);
    const s = getSecret(name, opts);
    if (s === null) throw new Error(`凭证引用 sec:${name} 在密钥库中不存在（先运行 otp2clip secret set ${name}）`);
    return s;
  }
  return value;
}

/**
 * 通用"短文本加密"（历史留档用）。
 * 没有可用后端（Linux 无钥匙串）时返回 null，调用方自行决定是否退回明文。
 *
 * DPAPI 每次调用要起一个 PowerShell（约 1 秒），所以读侧提供批量接口：
 * 一条命令解多段，避免 20 条历史触发 20 次进程启动。
 */
export function encryptText(plain) {
  const be = backend();
  if (be === 'dpapi') return `dpapi:${dpapiProtect(String(plain))}`;
  if (be === 'keychain') {
    // Keychain 不放短文本（会污染钥匙串），历史留档在 macOS 上退回明文 + 0600
    return null;
  }
  return null;
}

export function decryptText(blob) {
  const s = String(blob || '').replace(/^enc:/, '');
  if (!s.startsWith('dpapi:')) return null;
  try {
    return dpapiUnprotect(s.slice(6));
  } catch {
    return null;
  }
}

/** 批量解密（一次 PowerShell 调用）。返回与入参等长的数组，失败位置为 null。 */
export function decryptTextMany(blobs) {
  const list = (blobs || []).map((b) => String(b || ''));
  const out = new Array(list.length).fill(null);
  if (backend() !== 'dpapi') return out;
  const idx = [];
  const payload = [];
  list.forEach((b, i) => {
    const s = b.replace(/^enc:/, '');
    if (s.startsWith('dpapi:')) { idx.push(i); payload.push(s.slice(6)); }
  });
  if (payload.length === 0) return out;
  const ps = 'Add-Type -AssemblyName System.Security;' +
    "$lines=[Console]::In.ReadToEnd() -split \"`n\";" +
    'foreach ($l in $lines) {' +
    '  $l=$l.Trim(); if (-not $l) { continue }' +
    '  try {' +
    '    $b=[Convert]::FromBase64String($l);' +
    '    $d=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);' +
    '    [Console]::Out.WriteLine([Convert]::ToBase64String($d))' +
    '  } catch { [Console]::Out.WriteLine("") }' +
    '}';
  try {
    const res = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      input: payload.join('\n'), encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 20,
    });
    const lines = res.split(/\r?\n/);
    idx.forEach((target, k) => {
      const line = (lines[k] || '').trim();
      out[target] = line ? unb64(line) : null;
    });
  } catch {
    // 整批失败：保持全 null，调用方用占位符
  }
  return out;
}
