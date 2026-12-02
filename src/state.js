/**
 * 已处理邮件 UID 去重（按账号隔离），并跟踪 UIDVALIDITY。
 * 之所以不靠"标记已读"去重：工具承诺最小权限——默认不改动邮箱状态，
 * 全部去重在本地完成（BODY.PEEK 语义）。
 * UIDVALIDITY：邮箱服务器重建文件夹后 UID 会从头计数，若不检测会导致
 * 新邮件被旧 UID 记账"吞掉"——发现变化时清空该账号的记账。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_DIR = path.join(os.homedir(), '.otp2clip');
const MAX_UIDS = 500;

export class StateStore {
  constructor(file = path.join(DEFAULT_DIR, 'state.json')) {
    this.file = file;
    this.data = { accounts: {} };
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (raw && typeof raw === 'object') this.data = { accounts: raw.accounts || {} };
    } catch { /* 首次运行 */ }
    // 兼容旧格式（纯 UID 数组）→ 新格式 { uidValidity, uids }
    for (const [id, v] of Object.entries(this.data.accounts)) {
      if (Array.isArray(v)) this.data.accounts[id] = { uidValidity: null, uids: v };
    }
  }

  #bucket(accountId) {
    if (!this.data.accounts[accountId]) this.data.accounts[accountId] = { uidValidity: null, uids: [] };
    return this.data.accounts[accountId];
  }

  /** UIDVALIDITY 变化时清空记账，防止 UID 复用吞掉新邮件 */
  ensureValidity(accountId, uidValidity) {
    const b = this.#bucket(accountId);
    if (uidValidity == null) return;
    if (b.uidValidity == null) {
      b.uidValidity = uidValidity;
      this.save();
      return;
    }
    if (b.uidValidity !== uidValidity) {
      b.uids = [];
      b.uidValidity = uidValidity;
      this.save();
    }
  }

  seen(accountId, uid) {
    return this.#bucket(accountId).uids.includes(uid);
  }

  mark(accountId, uid) {
    const b = this.#bucket(accountId);
    if (!b.uids.includes(uid)) {
      b.uids.push(uid);
      if (b.uids.length > MAX_UIDS) b.uids.splice(0, b.uids.length - MAX_UIDS);
    }
    this.save();
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data), 'utf8');
    } catch { /* ignore */ }
  }
}
