import test from 'node:test';
import assert from 'node:assert/strict';
import { copyDetailed, copyToClipboard, clipboardAvailable } from '../src/clipboard.js';

test('剪贴板：空内容不写，直接说明原因', () => {
  const r = copyDetailed('');
  assert.equal(r.ok, false);
  assert.equal(r.via, null);
  assert.equal(r.reason, 'empty');
});

test('剪贴板：ok / via / reason 三者永远自洽', () => {
  const r = copyDetailed('880011');
  assert.equal(r.ok, r.via !== null);
  if (r.ok) assert.equal(r.reason, null);
  else assert.ok(['no-backend', 'write-failed'].includes(r.reason), '失败原因必须可诊断');
  assert.equal(typeof clipboardAvailable(), 'boolean');
  assert.equal(copyToClipboard(''), null, '空内容不返回后端名');
});
