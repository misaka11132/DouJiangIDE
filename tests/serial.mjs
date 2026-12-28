import { serialBytes, encode, decode, readProject } from '../web/files.js';
import { strict as assert } from 'node:assert';
assert.deepEqual([...serialBytes('00 01', 'hex', 'none')], [0, 1]);
assert.deepEqual([...serialBytes('0001', 'hex', 'none')], [0, 1]);
assert.deepEqual([...serialBytes('00 01', 'utf-8', 'crlf')], [48, 48, 32, 48, 49, 13, 10]);
assert.deepEqual([...serialBytes('中文', 'gbk', 'lf')], [214, 208, 206, 196, 10]);
for (const text of ['0', '0 1', '0g', '00 F', 'AA'.repeat(513), ''])
  assert.throws(() => serialBytes(text, 'hex', 'none'));
assert.equal(decode(encode('中文注释', true)).s, '中文注释');
assert.throws(() => encode('🧰', true));
assert.throws(() => readProject([{ name: '../a.c', data: Uint8Array.of(43) }]));
console.log('PASS raw serial, HEX rejection, UTF-8, GBK and line endings');
