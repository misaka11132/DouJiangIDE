// SPDX-License-Identifier: GPL-3.0-or-later
import { strict as assert } from 'node:assert';
import {
  serialBytes,
  DEFAULT_SERIAL_PREFS,
  normalizeSerialPrefs,
  formatSerialBytes,
  formatSerialLogExport,
} from '../web/files.js';
import {
  HISTORY_VERSION,
  createHistory,
  diffLines,
  packAndWriteDraft,
  utf8Bytes,
} from '../web/history.js';

// 1. Serial formatting, export, and parameter memory sanitization
assert.deepEqual([...serialBytes('A5 5A', 'hex', 'none')], [0xa5, 0x5a]);
assert.deepEqual([...serialBytes('AT', 'utf-8', 'crlf')], [65, 84, 13, 10]);
assert.deepEqual([...serialBytes('测试', 'gbk', 'lf')], [178, 226, 202, 212, 10]);
assert.equal(formatSerialBytes(Uint8Array.of(0x00, 0x0a, 0xff), 'hex'), '00 0A FF');
assert.equal(formatSerialBytes(Uint8Array.of(65, 0, 66), 'utf-8'), 'A␀B');
assert.equal(formatSerialBytes(Uint8Array.of(214, 208, 206, 196), 'gbk'), '中文');

const exported = formatSerialLogExport(
  [
    { type: 'tx', bytes: Uint8Array.of(0x00, 0x01), time: '10:00:01', format: 'hex' },
    { type: 'rx', bytes: Uint8Array.of(79, 75), time: '10:00:02', format: 'utf-8' },
  ],
  { baud: 115200, bits: 8, parity: 'N', stop: 1, rxMode: 'utf-8', rx: 2, tx: 2, exportedAt: '2026-12-29 10:00:05' },
);
assert.match(exported, /# 豆浆IDE 串口日志/);
assert.match(exported, /# 参数: 115200 8N1 · 接收显示: UTF-8/);
assert.match(exported, /# 统计: RX 2 B · TX 2 B · 记录 2 帧/);
assert.match(exported, /\[10:00:01\] TX \[HEX\] 00 01/);
assert.match(exported, /\[10:00:02\] RX \[UTF-8\] OK/);

const normalized = normalizeSerialPrefs({
  baud: 115200,
  bits: 7,
  parity: 'E',
  stop: 2,
  rxMode: 'gbk',
  txMode: 'utf-8',
  ending: 'crlf',
  stamp: false,
  follow: false,
  interval: 250,
  cycle: true,
  open: true,
  paused: true,
  presets: [
    { text: '00 01', format: 'hex', ending: 'none' },
    { text: '00 01', format: 'hex', ending: 'none' }, // duplicate
    { text: '   ', format: 'utf-8', ending: 'lf' }, // blank ignored
    { text: 'AT+RST', format: 'utf-8', ending: 'crlf' },
  ],
});
assert.equal(normalized.baud, 115200);
assert.equal(normalized.bits, 7);
assert.equal(normalized.parity, 'E');
assert.equal(normalized.stop, 2);
assert.equal(normalized.rxMode, 'gbk');
assert.equal(normalized.txMode, 'utf-8');
assert.equal(normalized.ending, 'crlf');
assert.equal(normalized.stamp, false);
assert.equal(normalized.follow, false);
assert.equal(normalized.interval, 250);
assert.equal('cycle' in normalized, false);
assert.equal('open' in normalized, false);
assert.equal('paused' in normalized, false);
assert.equal(normalized.presets.length, 2);

const badPrefs = normalizeSerialPrefs({ baud: 999999, bits: 9, parity: 'X', stop: 3, interval: 5, rxMode: 'bad' });
assert.deepEqual(badPrefs, { ...DEFAULT_SERIAL_PREFS, presets: [] });
console.log('PASS dev.8 serial formatting, log export, and safe preference persistence');

// 2. Local file history isolation (same-name files across projects/subdirs)
let fakeNow = 1700000000000;
const hist = createHistory(null, { now: () => (fakeNow += 1000) });
const cA1 = 'void main(){ P2 = 0xFE; }\n';
const cA2 = 'void main(){ P2 = 0xFD; }\n';
const cB1 = 'void main(){ P1 = 0xAA; }\n';
assert.equal(hist.capture('ProjA/main.c', cA1, 'init').saved, true);
assert.equal(hist.capture('ProjA/main.c', cA1, 'auto').saved, false); // dedupe identical
assert.equal(hist.capture('ProjA/main.c', cA2, 'save').saved, true);
assert.equal(hist.capture('ProjB/main.c', cB1, 'save').saved, true);
assert.equal(hist.capture('Root/lab1/main.c', '// lab1', 'auto').saved, true);
assert.equal(hist.capture('Root/lab2/main.c', '// lab2', 'auto').saved, true);

assert.equal(hist.list('ProjA/main.c').length, 2);
assert.equal(hist.list('ProjB/main.c').length, 1);
assert.equal(hist.list('ProjA/main.c')[0].content, cA2);
assert.equal(hist.list('ProjB/main.c')[0].content, cB1);
assert.equal(hist.list('Root/lab1/main.c')[0].content, '// lab1');
assert.equal(hist.list('Root/lab2/main.c')[0].content, '// lab2');
console.log('PASS dev.8 project & file history isolation for same-name files');

// 3. Restore automatically backs up current unsaved content before restoring
const v1Entry = hist.list('ProjA/main.c').find((e) => e.content === cA1);
const cA3Current = 'void main(){ P2 = 0x55; /* unsaved */ }\n';
const restored = hist.restore('ProjA/main.c', v1Entry.id, cA3Current);
assert.equal(restored.content, cA1);
assert.equal(restored.backup.saved, true);
assert.equal(restored.backup.entry.reason, 'before-restore');
assert.equal(restored.backup.entry.content, cA3Current);
assert.equal(hist.list('ProjA/main.c')[0].reason, 'before-restore');
assert.equal(hist.list('ProjA/main.c')[0].content, cA3Current);
// Can roll forward back to the pre-restore backup
const rollback = hist.restore('ProjA/main.c', restored.backup.entry.id, cA1);
assert.equal(rollback.content, cA3Current);
assert.equal(rollback.backup.entry.content, cA1);
console.log('PASS dev.8 automatic pre-restore backup and rollback');

// 4. Rename and prefix migration
assert.equal(hist.rename('ProjA/main.c', 'ProjA/led.c'), true);
assert.equal(hist.list('ProjA/main.c').length, 0);
assert.equal(hist.list('ProjA/led.c').length, 4);
assert.equal(hist.renamePrefix('Root/', 'Training/'), 2);
assert.equal(hist.list('Root/lab1/main.c').length, 0);
assert.equal(hist.list('Training/lab1/main.c')[0].content, '// lab1');
assert.equal(hist.list('Training/lab2/main.c')[0].content, '// lab2');
assert.equal(hist.removePrefix('Training/'), 2);
assert.equal(hist.list('Training/lab1/main.c').length, 0);
console.log('PASS dev.8 file/folder rename and delete history migration');

// 5. Legacy format migration & corrupt entry resilience
const migratedArray = createHistory(
  [
    { key: 'Old/main.c', text: '// legacy array', time: fakeNow - 1000 },
    { key: 'bad_no_slash', text: 'skip', time: fakeNow },
    null,
    { key: 'Old/main.c', content: 12345 },
  ],
  { now: () => fakeNow },
);
assert.equal(migratedArray.list('Old/main.c').length, 1);
assert.equal(migratedArray.list('Old/main.c')[0].content, '// legacy array');
assert.equal(migratedArray.serialize().v, HISTORY_VERSION);

const migratedSnap = createHistory(
  { snapshots: { 'Old2/app.c': [{ text: '// old snap', time: fakeNow - 2000, reason: 'unknown_r' }] } },
  { now: () => fakeNow },
);
assert.equal(migratedSnap.list('Old2/app.c').length, 1);
assert.equal(migratedSnap.list('Old2/app.c')[0].reason, 'auto');
console.log('PASS dev.8 legacy history format migration and corrupt entry guard');

// 6. Capacity limits: maxSingleBytes, maxPerFile, maxAgeMs, total maxBytes
let t = 1700000000000;
const capped = createHistory(null, {
  maxBytes: 250,
  maxPerFile: 3,
  maxSingleBytes: 150,
  maxAgeMs: 10000,
  now: () => t,
});
assert.equal(capped.capture('A/big.c', 'x'.repeat(200), 'auto').reason, 'too-large');
for (let i = 1; i <= 5; i++) {
  t += 1000;
  capped.capture('A/main.c', `// v${i} ` + 'a'.repeat(40), 'auto', { ts: t });
}
assert.ok(capped.list('A/main.c').length <= 3);
assert.ok(capped.stats().totalBytes <= 250);
// Add newer entries in another file -> oldest global entries evicted first
for (let i = 1; i <= 4; i++) {
  t += 1000;
  capped.capture('B/main.c', `// b${i} ` + 'b'.repeat(60), 'auto', { ts: t });
}
assert.ok(capped.stats().totalBytes <= 250);
assert.ok(capped.list('B/main.c').length >= 1);
// Age expiration cleanup
t += 20000;
const pruned = capped.prune(t);
assert.ok(pruned.removed > 0);
assert.equal(capped.stats().totalCount, 0);
console.log('PASS dev.8 single-file, per-file, total-byte and age-based pruning');

// 7. Line diff (normal LCS + large fallback)
const diff = diffLines('a\nb\nc', 'a\nB\nc\nd');
assert.deepEqual(
  diff.map((r) => r.op + r.text),
  [' a', '-b', '+B', ' c', '+d'],
);
const bigA = Array.from({ length: 220 }, (_, i) => 'line ' + i).join('\n');
const bigB = Array.from({ length: 220 }, (_, i) => (i === 100 ? 'CHANGED' : 'line ' + i)).join('\n');
const bigDiff = diffLines(bigA, bigB);
assert.ok(bigDiff.some((r) => r.op === '-' && r.text === 'line 100'));
assert.ok(bigDiff.some((r) => r.op === '+' && r.text === 'CHANGED'));
console.log('PASS dev.8 line diff and large-file fallback');

// 8. Quota-exceeded draft packing: trims recent/history first, never loses current workspace
const bigHist = createHistory(null, { maxBytes: 262144 });
for (let i = 0; i < 15; i++) bigHist.capture('P/main.c', `// snap ${i}\n` + 'A'.repeat(2000), 'auto', { ts: t + i * 1000 });
const baseDraft = {
  folders: [{ name: 'P', files: { 'main.c': 'void main(){ /* MUST_SURVIVE */ }' }, active: 'main.c', chip: 0xf002 }],
  current: 'P',
  activeKey: 'P/main.c',
  tabs: ['P/main.c'],
  unsaved: ['P/main.c'],
  sessionClean: false,
  views: { 'P/main.c': [0, 0, 0, 0] },
};
let stored = '';
const quotaLimit = 2000;
const res = packAndWriteDraft(baseDraft, {
  recent: [{ id: 'old', snapshot: { pad: 'R'.repeat(5000) } }],
  history: bigHist,
  write: (s) => {
    if (utf8Bytes(s) > quotaLimit) throw new Error('QuotaExceededError');
    stored = s;
  },
});
assert.equal(res.ok, true);
assert.equal(res.trimmed, true);
assert.ok(stored.includes('MUST_SURVIVE'));
const parsedStored = JSON.parse(stored);
assert.equal(parsedStored.folders[0].files['main.c'], 'void main(){ /* MUST_SURVIVE */ }');
assert.equal(parsedStored.recent.length, 0);
// In-memory history was NOT destroyed by serialization trimming!
assert.equal(bigHist.list('P/main.c').length, 15);

// Total quota failure must return ok: false without corrupting previous stored value
const prevStored = stored;
const failRes = packAndWriteDraft(baseDraft, {
  recent: [],
  history: bigHist,
  write: () => {
    throw new Error('QuotaExceededError');
  },
});
assert.equal(failRes.ok, false);
assert.equal(stored, prevStored);
console.log('PASS dev.8 quota-exceeded progressive trimming preserves current workspace without data loss');
