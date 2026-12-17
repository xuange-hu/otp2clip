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
    // 合并写依赖 setImmediate；进程退出时把没落盘的账 flush 掉，
    // 否则"投递成功→进程被 kill"之间窗口内的 mark 会丢，重启后重复投递。
    process.on('exit', () => { try { this.save(); } catch { /* ignore */ } });
  }

  #bucket(accountId) {
    if (!this.data.accounts[accountId]) this.data.accounts[accountId] = { uidValidity: null, uids: [] };
    return this.data.accounts[accountId];
  }

  /** UIDVALIDITY 变化时清空记账，防止 UID 复用吞掉新邮件 */
  ensureValidity(accountId, uidValidity) {
    const b = this.#bucket(accountId);
    if (uidValidity == null) return;
    // 统一按字符串比较：imapflow 给的是 BigInt，落盘后读回是字符串，
    // 直接用 !== 会 1n !== "1" 恒成立 → 每次启动都误清账本并重投一遍。
    const v = String(uidValidity);
    if (b.uidValidity == null) {
      b.uidValidity = v;
      this.save();
      return;
    }
    if (String(b.uidValidity) !== v) {
      b.uids = [];
      b.uidValidity = v;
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
    // 同步落盘：调用方（watcher drain、测试）都依赖"mark 完即可读到"的持久化契约。
    // 批量补取时的写放大（每 uid 一次全量重写）实测可忽略——账本上限 500 UID，
    // 全文约 10KB，50 封一批也就 500KB 顺序写。
    this.save();
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      // uidValidity 来自 imapflow，可能是 BigInt —— JSON.stringify 直接抛错
      // （Do not know how to serialize a BigInt），会让账本永远写不进去、
      // 去重失效、同一封邮件被反复投递。统一把 BigInt 序列化为字符串。
      const json = JSON.stringify(this.data, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
      fs.writeFileSync(this.file, json, 'utf8');
    } catch (e) {
      // 去重账本写失败会导致同一封邮件被反复投递（重复复制验证码）。
      // 不再静默吞掉：记一次可见告警，便于诊断（沙箱/权限/磁盘满等）。
      if (!this._saveWarned) {
        this._saveWarned = true;
        process.stderr.write(`[state] 去重账本写入失败(${this.file}): ${e.code || e.message}\n`);
      }
    }
  }
}
