/**
 * 已处理邮件 UID 去重（按账号隔离）。
 * 之所以不靠"标记已读"去重：工具承诺最小权限——默认不改动邮箱状态，
 * 全部去重在本地完成（BODY.PEEK 语义）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_DIR = path.join(os.homedir(), '.otp2clip');
const MAX_UIDS = 300;

export class StateStore {
  constructor(file = path.join(DEFAULT_DIR, 'state.json')) {
    this.file = file;
    this.data = { accounts: {} };
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (raw && typeof raw === 'object') this.data = { accounts: raw.accounts || {} };
    } catch { /* 首次运行 */ }
  }

  #bucket(accountId) {
    if (!this.data.accounts[accountId]) this.data.accounts[accountId] = [];
    return this.data.accounts[accountId];
  }

  seen(accountId, uid) {
    return this.#bucket(accountId).includes(uid);
  }

  mark(accountId, uid) {
    const b = this.#bucket(accountId);
    if (!b.includes(uid)) {
      b.push(uid);
      if (b.length > MAX_UIDS) b.splice(0, b.length - MAX_UIDS);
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
