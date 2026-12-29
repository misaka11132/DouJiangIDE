// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
import { zipSync, deflateSync, strToU8 } from '../web/node_modules/fflate/esm/index.mjs';

if (typeof globalThis.DOMParser === 'undefined') {
  globalThis.DOMParser = class {
    parseFromString(text) {
      const files = [...text.matchAll(/<FilePath>([^<]+)<\/FilePath>/g)].map((m) => ({
        querySelector: (s) => (s === 'FilePath' ? { textContent: m[1] } : null),
      }));
      const dev = text.match(/<Device>([^<]+)<\/Device>/)?.[1] || 'C51';
      return {
        querySelector: (s) =>
          s === 'parsererror'
            ? null
            : s === 'Target'
              ? {
                  querySelectorAll: (q) => (q === 'File' ? files : []),
                  querySelector: (q) => (q === 'Device' ? { textContent: dev } : null),
                }
              : null,
      };
    }
  };
}
import {
  validPath,
  validSource,
  compileFiles,
  checkCompileScope,
  encode,
  decode,
  inspectZip,
  readFolders,
  archive,
  workspaceArchive,
  safeAssets,
} from '../web/files.js';

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

// Minimal raw ZIP builder for crafting security boundary fixtures (traversal,
// symlinks, encrypted flags, forged uncompressedSize bombs, legacy GBK names).
function makeZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;
  for (const e of entries) {
    const nameBytes = e.nameBytes || strToU8(e.name);
    const flags = e.flags ?? (e.nameBytes ? 0 : 0x0800);
    const method = e.method ?? 0;
    const raw = e.raw || new Uint8Array();
    const comp = e.comp || (method === 8 ? deflateSync(raw, { level: 9 }) : raw);
    const declaredSize = e.declaredSize ?? raw.length;
    const crc = e.crc ?? crc32(raw);
    const madeBy = e.madeBy ?? 20;
    const extAttr = e.extAttr ?? 0;

    const lfh = new Uint8Array(30 + nameBytes.length);
    const ldv = new DataView(lfh.buffer);
    ldv.setUint32(0, 0x04034b50, true);
    ldv.setUint16(4, 20, true);
    ldv.setUint16(6, flags, true);
    ldv.setUint16(8, method, true);
    ldv.setUint32(14, crc, true);
    ldv.setUint32(18, comp.length, true);
    ldv.setUint32(22, declaredSize, true);
    ldv.setUint16(26, nameBytes.length, true);
    lfh.set(nameBytes, 30);

    const cdh = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(cdh.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, madeBy, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, flags, true);
    cdv.setUint16(10, method, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, comp.length, true);
    cdv.setUint32(24, declaredSize, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint32(38, extAttr, true);
    cdv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);

    localParts.push(lfh, comp);
    cdParts.push(cdh);
    offset += lfh.length + comp.length;
  }
  const cdSize = cdParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(8, entries.length, true);
  edv.setUint16(10, entries.length, true);
  edv.setUint32(12, cdSize, true);
  edv.setUint32(16, offset, true);

  const total = offset + cdSize + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of [...localParts, ...cdParts, eocd]) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

// 1. UTF-8 / BOM / GBK / corrupt bytes & mixed-encoding round-trip
const bomUtf8 = Uint8Array.of(0xef, 0xbb, 0xbf, ...strToU8('中文BOM说明'));
const decBom = decode(bomUtf8);
assert.equal(decBom.s, '中文BOM说明');
assert.equal(decBom.gbk, false);
assert.equal(decBom.bom, true);

const gbkBytes = encode('中文GBK注释', true);
const decGbk = decode(gbkBytes);
assert.equal(decGbk.s, '中文GBK注释');
assert.equal(decGbk.gbk, true);

assert.throws(() => encode('emoji🚀不能写GBK', true), /GBK 不支持/);
assert.throws(() => decode(Uint8Array.of(0x81, 0x7f)), /无法按 UTF-8 或 GBK/);

// Mixed UTF-8 MD + GBK C in one archive preserves each encoding on export
const mixedFolder = {
  name: '混合编码',
  files: {
    'main.c': '#include <reg52.h>\n// 中文GBK\nvoid main(void){while(1){}}\n',
    '说明(1).md': '# 中文说明 🚀\n\n支持 emoji 与表格。\n',
    'notes.txt': '纯文本笔记\n',
    'cfg.json': '{"chip":"STC89C52RC"}\n',
    'boot.asm': 'ORG 0000H\nSJMP $\nEND\n',
  },
  encodings: { 'main.c': 'gbk', '说明(1).md': 'utf-8', 'notes.txt': 'utf-8', 'cfg.json': 'utf-8', 'boot.asm': 'utf-8' },
  gbk: true,
  chip: 0xf002,
};
const png1x1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
mixedFolder.assets = { 'img/示例图.png': png1x1 };
const packedMixed = archive(mixedFolder, 8192, '', false);
const infoMixed = inspectZip(packedMixed);
assert.equal(infoMixed.entries.length, 7); // 5 text + 1 image + 1 uvproj
assert.equal(infoMixed.entries.find((e) => e.name === 'main.c').encoding, 'GBK');
assert.equal(infoMixed.entries.find((e) => e.name === '说明(1).md').encoding, 'UTF-8');
assert.equal(infoMixed.entries.find((e) => e.name === 'img/示例图.png').encoding, 'IMG');
const reimported = readFolders([{ name: '混合编码.zip', data: packedMixed }], false, false, {
  title: '混合编码',
  items: infoMixed.items,
})[0].project;
assert.match(reimported.files['说明(1).md'], /🚀/);
assert.match(reimported.files['main.c'], /中文GBK/);
assert.equal(reimported.encodings['main.c'], 'gbk');
assert.equal(reimported.encodings['说明(1).md'], 'utf-8');
assert.equal(reimported.assets['img/示例图.png'], png1x1);
console.log('PASS UTF-8/BOM/GBK round-trip, mixed-encoding preservation and safe PNG asset');

// 2. Multi-format validation & compileFiles isolation
for (const ok of ['main.c', 'led.h', '说明(1).md', '笔记.txt', 'config.json', 'boot.asm', '子目录/实验一(说明).md'])
  assert.ok(validPath(ok), ok);
for (const bad of ['evil.exe', 'index.html', 'a.js', 'pic.svg', '../main.c', 'a/../../b.c', 'a\\b.c', 'a.', 'a '])
  assert.ok(!validPath(bad) && !validSource.test(bad), bad);

const cf = compileFiles(mixedFolder.files);
assert.deepEqual(Object.keys(cf), ['main.c']);
checkCompileScope(mixedFolder.files);
// safeAssets rejects SVG/HTML/external URLs
assert.equal(
  safeAssets({
    'bad.svg': 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    'x.png': 'https://evil.example/x.png',
    '../a.png': png1x1,
  }),
  undefined,
);
console.log('PASS multi-format validation, compileFiles isolation and SVG/URL asset rejection');

// 3. Multi-project Chinese workspace ZIP export/import
const wsZip = workspaceArchive(
  [
    mixedFolder,
    { name: '实验二', files: { 'main.c': 'void main(void){}\n', 'README.md': '# 二\n' }, gbk: false, chip: 0xf002 },
  ],
  () => 8192,
);
const wsInfo = inspectZip(wsZip);
assert.equal(wsInfo.projectCount, 2);
const wsProjects = readFolders([{ name: 'ws.zip', data: wsZip }], false, false, {
  title: 'ws',
  items: wsInfo.items,
});
assert.equal(wsProjects.length, 2);
console.log('PASS multi-project Chinese workspace ZIP round-trip');

// 4. Legacy GBK filename without UTF-8 flag bit 11
const gbkNameZip = makeZip([
  { nameBytes: encode('实验说明.txt', true), flags: 0, raw: strToU8('hello') },
]);
assert.equal(inspectZip(gbkNameZip).entries[0].name, '实验说明.txt');
console.log('PASS legacy GBK ZIP filename decoded safely');

// 5. Security boundary rejections
for (const badPath of [
  '../evil.c',
  'a/../../evil.c',
  '/etc/passwd.c',
  '\\windows\\a.c',
  'a\\b.c',
  'C:\\a.c',
  'a//b.c',
  'a/./b.c',
  'a\x00b.c',
  '../../evil.exe',
]) {
  assert.throws(() => inspectZip(makeZip([{ name: badPath, raw: strToU8('x') }])), /ZIP/, badPath);
}

// Forged originalSize zip bomb (> 512 KiB actual deflate output, header claims 10 bytes)
const bombRaw = new Uint8Array(600000).fill(65);
assert.throws(
  () => inspectZip(makeZip([{ name: 'bomb.txt', method: 8, raw: bombRaw, declaredSize: 10 }])),
  /压缩炸弹|超限/,
);

// Total decompressed size > 2 MiB
const chunk450k = new Uint8Array(460000).fill(66);
assert.throws(
  () =>
    inspectZip(
      makeZip(
        Array.from({ length: 5 }, (_, i) => ({
          name: 'f' + i + '.txt',
          method: 8,
          raw: chunk450k,
        })),
      ),
    ),
  /2 MiB/,
);

// Too many files (> 384)
assert.throws(
  () =>
    inspectZip(
      makeZip(Array.from({ length: 385 }, (_, i) => ({ name: 'f' + i + '.txt', raw: strToU8('a') }))),
    ),
  /384/,
);

// Duplicate case-insensitive filename
assert.throws(
  () => inspectZip(makeZip([{ name: 'main.c', raw: strToU8('a') }, { name: 'MAIN.C', raw: strToU8('b') }])),
  /重复/,
);

// File vs directory collision
assert.throws(
  () => inspectZip(makeZip([{ name: 'a/b.c', raw: strToU8('x') }, { name: 'a/b.c/c.c', raw: strToU8('y') }])),
  /重名/,
);

// UNIX symlink entry
assert.throws(
  () =>
    inspectZip(
      makeZip([{ name: 'link.c', raw: strToU8('/etc/passwd'), madeBy: 3 << 8, extAttr: 0o120777 << 16 }]),
    ),
  /符号链接/,
);

// Encrypted entry
assert.throws(
  () => inspectZip(makeZip([{ name: 'secret.c', raw: strToU8('a'), flags: 0x0801 }])),
  /加密/,
);

// Corrupt / truncated ZIP
assert.throws(() => inspectZip(Uint8Array.of(1, 2, 3, 4)), /ZIP/);

// Unsupported & HEX entries skipped and surfaced in preview warnings
const withHex = zipSync({
  'main.c': strToU8('void main(void){}\n'),
  'old.hex': strToU8(':00000001FF\n'),
  'ignore.exe': strToU8('MZ'),
  '__MACOSX/._main.c': strToU8('junk'),
});
const withHexInfo = inspectZip(withHex);
assert.equal(withHexInfo.entries.length, 1);
assert.deepEqual(withHexInfo.hexFiles, ['old.hex']);
assert.equal(withHexInfo.skipped.length, 3);
assert.ok(withHexInfo.warnings.some((w) => w.includes('HEX')));

// External HEX remains byte-for-byte unchanged
const rawHex = ':03000000020000FB\r\n:00000001FF\r\n';
const direct = readFolders([{ name: 'ext.hex', data: strToU8(rawHex) }]);
assert.equal(direct[0].hex, rawHex);
console.log('PASS all ZIP security boundaries, skipped warnings and unchanged external HEX');
