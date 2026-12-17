/**
 * 极简日志：控制台 + 可选文件（自动截断）。
 */
import fs from 'node:fs';
import path from 'node:path';

const MAX_BYTES = 2 * 1024 * 1024;
let logFile = null;
let writeCount = 0;

export function setLogFile(p) {
  logFile = p || null;
  writeCount = 0;
  if (logFile) {
    try { fs.mkdirSync(path.dirname(logFile), { recursive: true }); } catch { /* ignore */ }
  }
}

function stamp() {
  return new Date().toLocaleString('zh-CN', { hour12: false });
}

export function log(level, msg) {
  const line = `[${stamp()}] [${level}] ${msg}`;
  console.log(line);
  if (!logFile) return;
  try {
    // 截断检查每 50 次写做一次：旧实现每次写前都 statSync + 可能全量读+重写，
    // 2MB 之后的每条日志都是 O(n) 磁盘 IO，监听进程日志量上来后 CPU 明显被拖。
    writeCount += 1;
    if (writeCount % 50 === 1 && fs.existsSync(logFile) && fs.statSync(logFile).size > MAX_BYTES) {
      const tail = fs.readFileSync(logFile, 'utf8').split(/\r?\n/).slice(-500).join('\n');
      fs.writeFileSync(logFile, tail + '\n', 'utf8');
    }
    fs.appendFileSync(logFile, line + '\n', 'utf8');
  } catch { /* 日志失败不影响主流程 */ }
}

export const info = (m) => log('INFO', m);
export const warn = (m) => log('WARN', m);
export const error = (m) => log('ERROR', m);
