/**
 * 极简日志：控制台 + 可选文件（自动截断）。
 */
import fs from 'node:fs';
import path from 'node:path';

const MAX_BYTES = 2 * 1024 * 1024;
let logFile = null;

export function setLogFile(p) {
  logFile = p || null;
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
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > MAX_BYTES) {
      const tail = fs.readFileSync(logFile, 'utf8').split(/\r?\n/).slice(-500).join('\n');
      fs.writeFileSync(logFile, tail + '\n', 'utf8');
    }
    fs.appendFileSync(logFile, line + '\n', 'utf8');
  } catch { /* 日志失败不影响主流程 */ }
}

export const info = (m) => log('INFO', m);
export const warn = (m) => log('WARN', m);
export const error = (m) => log('ERROR', m);
