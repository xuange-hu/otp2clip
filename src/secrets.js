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

export const SECRETS_FILE = path.join(os.homedir(), '.otp2clip', 'secrets.json');
const SERVICE = 'otp2clip';

function loadStore() {
  try { return JSON.parse(fs.readFileSync(SECRETS_FILE, 'utf8')); } catch { return {}; }
}

function saveStore(store) {
  fs.mkdirSync(path.dirname(SECRETS_FILE), { recursive: true });
  fs.writeFileSync(SECRETS_FILE, JSON.stringify(store, null, 2), 'utf8');
  try { fs.chmodSync(SECRETS_FILE, 0o600); } catch { /* Windows 无 POSIX 权限 */ }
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
  execFileSync('security', ['delete-generic-password', '-s', SERVICE, '-a', name], { stdio: 'ignore' });
  execFileSync('security', ['add-generic-password', '-s', SERVICE, '-a', name, '-w', value, '-U'], { stdio: 'ignore' });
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
    keychainSet(`${SERVICE}:${name}`, payload);
    store[name] = { be, pinned };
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
