import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

// 跨版本跑测试：npm test 原来写的是带 glob 的 --test 参数，而那种写法只有 Node 22+
// 会自己展开；在 18/20 上它被当成一个不存在的文件名，CI 直接 "Could not find ..."。
// 这里自己列文件再显式传给测试运行器，三个大版本行为一致，Windows 也不依赖 shell 展开。

const files = readdirSync('test')
  .filter((f) => f.endsWith('.test.js'))
  .sort()
  .map((f) => `test/${f}`);

if (files.length === 0) {
  console.error('没有找到任何测试文件');
  process.exit(1);
}

const r = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
process.exit(r.status ?? 1);
