// SPDX-License-Identifier: GPL-3.0-or-later
// beta.1 cross-feature stress & regression suite (quantified scale & timing).
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

// Minimal DOM stub so workspace.js can import ui.js in pure Node.
globalThis.document = {
  body: { classList: { toggle() {}, add() {}, remove() {} } },
  addEventListener() {},
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: () => ({ style: {}, classList: { add() {}, toggle() {} }, append() {}, setAttribute() {} }),
};
globalThis.window = { addEventListener() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.DOMParser = class {
  parseFromString(xml) {
    const device = xml.match(/<Device>([^<]*)<\/Device>/)?.[1] || 'C51';
    const files = [...xml.matchAll(/<File>([\s\S]*?)<\/File>/g)].map((m) => {
      const fp = m[1].match(/<FilePath>([^<]*)<\/FilePath>/)?.[1] || '';
      const fn = m[1].match(/<FileName>([^<]*)<\/FileName>/)?.[1] || '';
      return {
        querySelector: (sel) =>
          sel === 'FilePath' ? { textContent: fp } : sel === 'FileName' ? { textContent: fn } : null,
      };
    });
    return {
      querySelector: (sel) => {
        if (sel === 'parsererror') return /<parsererror/i.test(xml) ? {} : null;
        if (sel === 'Target') {
          return {
            querySelectorAll: (s) => (s === 'File' ? files : []),
            querySelector: (s) => (s === 'Device' ? { textContent: device } : null),
          };
        }
        return null;
      },
    };
  }
};

const { inspectZip, readFolders, workspaceArchive, checkSpace } =
  await import(pathToFileURL(path.join(ROOT, 'web/files.js')).href);
const { createHistory, diffLines, packAndWriteDraft } =
  await import(pathToFileURL(path.join(ROOT, 'web/history.js')).href);
const { lintScope } = await import(pathToFileURL(path.join(ROOT, 'web/checker.js')).href);
const { parseDiagnostic } = await import(pathToFileURL(path.join(ROOT, 'web/diagnostics.js')).href);
const { detectProjects, resolveProjectScope, scopeFiles, decodeWorkspace, searchWorkspace } =
  await import(pathToFileURL(path.join(ROOT, 'web/workspace.js')).href);

const ts = require(path.join(ROOT, 'tests/node_modules/typescript'));
function loadTs(rel, imports = {}) {
  const src = fs.readFileSync(path.join(ROOT, 'entry/src/main/ets', rel), 'utf8');
  const out = ts.transpileModule(src, {
    compilerOptions: { target: ts.ScriptTarget.ES2021, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInThisContext('(function(exports,require){' + out + '\n})', { filename: rel })(exports, (id) => {
    if (!(id in imports)) throw Error('missing ' + id);
    return imports[id];
  });
  return exports;
}
const H = loadTs('isp/Hex.ts');
const S = loadTs('isp/Stc.ts', { './Hex': H });

async function timed(label, fn) {
  const t0 = performance.now();
  const detail = await fn();
  console.log(`PASS ${label} (${(performance.now() - t0).toFixed(1)} ms) :: ${detail}`);
}

await timed('beta.1 large 8-level Chinese workspace ZIP round-trip', async () => {
  const projects = 12;
  const folders = [];
  let totalFiles = 0;
  let totalChars = 0;
  const deepDir = '第一层/第二层/第三层/第四层/第五层/第六层/第七层';
  for (let p = 0; p < projects; p++) {
    const name = `实训课程_${String(p + 1).padStart(2, '0')}`;
    const files = {
      'main.c': `#include <reg52.h>\n#include "${deepDir}/配置_${p}.h"\nsbit LED${p} = P2^${p % 8};\nvoid main(void) { LED${p} = VAL_${p}; while (1) {} }\n`,
      [`${deepDir}/配置_${p}.h`]: `#ifndef CFG_${p}_H\n#define CFG_${p}_H\n#define VAL_${p} 0\n#endif\n`,
    };
    const encodings = { 'main.c': p % 3 === 0 ? 'gbk' : 'utf-8', [`${deepDir}/配置_${p}.h`]: p % 3 === 0 ? 'gbk' : 'utf-8' };
    for (let m = 0; m < 23; m++) {
      const ext = m < 10 ? 'c' : m < 18 ? 'h' : m < 20 ? 'md' : m === 20 ? 'txt' : m === 21 ? 'json' : 'asm';
      files[`模块${m}/子目录A/子目录B/文件_${m}.${ext}`] =
        ext === 'c'
          ? `// 中文注释 ${p}-${m}\nunsigned char fn_${p}_${m}(void) { return ${m}; }\n`
          : ext === 'h'
            ? `#define H_${p}_${m} ${m}\n`
            : ext === 'md'
              ? `# 实训说明 ${p}-${m}\n`
              : `// 文本笔记 ${p}-${m}\n`;
    }
    for (const v of Object.values(files)) totalChars += v.length;
    totalFiles += Object.keys(files).length;
    folders.push({ name, files, active: 'main.c', chip: 0xf002, compat: true, gbk: p % 3 === 0, encodings });
  }
  checkSpace(folders);
  const t0 = performance.now();
  const packed = workspaceArchive(folders, (id) => S.getChip(id).capacity);
  const tZip = (performance.now() - t0).toFixed(1);
  const t1 = performance.now();
  const info = inspectZip(packed);
  const tInsp = (performance.now() - t1).toFixed(1);
  assert.equal(info.fileCount, totalFiles + projects);
  assert.equal(info.projectCount, projects);
  const t2 = performance.now();
  const restored = readFolders([{ name: '实训工作区.zip', data: packed }], false, false, { title: '实训工作区', items: info.items });
  const tRead = (performance.now() - t2).toFixed(1);
  assert.equal(restored.length, projects);
  for (let p = 0; p < projects; p++) {
    assert.equal(restored[p].project.name, folders[p].name);
    assert.equal(Object.keys(restored[p].project.files).length, 25);
    assert.equal(restored[p].project.files['main.c'], folders[p].files['main.c']);
    if (p % 3 === 0) assert.equal(restored[p].project.gbk, true);
  }
  const t3 = performance.now();
  const hits = searchWorkspace(folders, '中文注释', 'content', 100);
  const tSearch = (performance.now() - t3).toFixed(1);
  assert.equal(hits.items.length, 100);
  assert.equal(hits.truncated, true);
  return `projects=${projects}, files=${totalFiles}, chars=${totalChars}, zipBytes=${packed.length}, zipMs=${tZip}, inspectMs=${tInsp}, readMs=${tRead}, searchMs=${tSearch}`;
});

await timed('beta.1 10-nested main.c scope isolation', async () => {
  const files = {};
  for (let i = 0; i < 10; i++) {
    const dir = `大类${Math.floor(i / 5)}/阶段${i % 2}/单元${i}/src`;
    files[`${dir}/main.c`] = `#include <reg52.h>\nvoid main(void) { P2 = 0x${(i + 1).toString(16)}; while(1){} }\n`;
    files[`${dir}/helper.h`] = `#define ID_${i} ${i}\n`;
  }
  const folder = { name: '综合实训包', files, active: '大类0/阶段0/单元0/src/main.c', chip: 0xf002, compat: true, gbk: false };
  const detected = detectProjects(folder);
  assert.equal(detected.length, 10);
  const scopes = new Set();
  for (let i = 0; i < 10; i++) {
    const r = resolveProjectScope(folder, `大类${Math.floor(i / 5)}/阶段${i % 2}/单元${i}/src/main.c`);
    scopes.add(r.scope);
    const sf = scopeFiles(folder, r.scope);
    assert.equal(Object.keys(sf).filter((k) => /main\.c$/i.test(k)).length, 1);
  }
  assert.equal(scopes.size, 10);
  return `projects=${detected.length}, uniqueScopes=${scopes.size}`;
});

await timed('beta.1 legacy draft upgrade + 600-capture history + quota trim', async () => {
  const w200 = decodeWorkspace(
    { project: { name: 'Old200', files: { 'main.c': 'void main(void){}\n' }, active: 'main.c', chip: 0xf002 } },
    S.getChip,
  );
  assert.equal(w200.folders.length, 1);
  const h = createHistory({ files: { 'A/main.c': [{ ts: Date.now() - 1000, content: '/* old */' }] } });
  const now = Date.now();
  for (let i = 0; i < 600; i++) {
    h.capture(`P${i % 30}/main.c`, `// v${i}\n` + 'unsigned char a = 1;\n'.repeat(40), i % 5 === 0 ? 'save' : 'auto', { ts: now + i * 10 });
  }
  const st = h.stats();
  assert.ok(st.totalBytes <= 262144);
  const sample = h.list('P0/main.c');
  const r = h.restore('P0/main.c', sample.at(-1).id, '// current\n', { ts: now + 99999 });
  assert.equal(r.backup.saved, true);
  assert.equal(h.rename('P0/main.c', 'P0_renamed/main.c'), true);
  assert.equal(h.list('P0/main.c').length, 0);
  const bigA = Array.from({ length: 400 }, (_, i) => `line_${i}`).join('\n');
  assert.equal(diffLines(bigA, bigA.replace('line_200', 'line_200_x')).filter((d) => d.op !== ' ').length, 2);
  let written = '';
  const pack = packAndWriteDraft(
    { folders: [{ name: 'Big', files: { 'main.c': 'a'.repeat(980000) } }] },
    {
      recent: [{ id: 'r1', snapshot: { folders: [{ name: 'R', files: { 'a.c': 'x'.repeat(200000) } }] } }],
      history: h,
      maxChars: 1050000,
      hardMaxChars: 1300000,
      write: (s) => {
        if (s.length > 1080000) throw Error('QuotaExceededError');
        written = s;
      },
    },
  );
  assert.equal(pack.ok, true);
  assert.equal(pack.trimmed, true);
  assert.equal(JSON.parse(written).folders[0].files['main.c'].length, 980000);
  return `totalBytes=${st.totalBytes}/${st.maxBytes}, entries=${st.totalCount}, trimmedLen=${written.length}`;
});

await timed('beta.1 Chinese diagnostics valid C51 & error coverage', async () => {
  const valid = [
    '#include <reg52.h>\nsbit LED = P2^0;\nvoid main(void) { LED = 0; while (1) {} }\n',
    '#include <reg52.h>\nsbit\n  A0 = P1^0,\n  A1 = P1^1;\nsfr\n  MY_REG = 0xE8;\nvoid main(void) { A0 = A1; MY_REG = 1; while (1) {} }\n',
    '#include <reg52.h>\nvolatile unsigned int cnt = 0;\nvoid t0_isr(void) interrupt(1) using(1) { cnt++; }\nvoid main(void) { ET0 = 1; EA = 1; while (1) {} }\n',
    '#include <reg52.h>\n#include <intrins.h>\n#include <absacc.h>\nvoid main(void) { unsigned char v = 1; _nop_(); v = _crol_(v, 1); XBYTE[0x1000] = v; while (1) {} }\n',
    '#include <reg52.h>\nunsigned char xdata buf[4] _at_ 0x0100;\nvoid main(void) { buf[0] = 0x55; while (1) {} }\n',
    '#include <reg52.h>\n/* bdata far alien；， */\nvoid main(void) { unsigned char x = 0x0F ^ 0x05; const char *s = "；，undefined_sym"; (void)x; (void)s; while (1) {} }\n',
  ];
  for (const code of valid) {
    const res = lintScope({ files: { 'main.c': code }, activeFile: 'main.c', compat: true });
    assert.equal(res.length, 0, 'false positive: ' + JSON.stringify(res));
  }
  const cases = [
    ["main.c:3: syntax error: token -> '}' ; column 1", 'SDCC_SYNTAX'],
    ["main.c:4: error 20: Undefined identifier 'LED1'", 'SDCC_UNDEF_ID'],
    ['main.c:1:21: fatal error: missing.h: No such file or directory', 'CPP_NO_FILE'],
    ["?ASlink-Warning-Undefined Global '_foo' referenced by module 'main.c'", 'LD_UNDEF'],
    ['?ASlink-Error-Multiple definition of _cnt', 'LD_MULTIDEF'],
    ['?ASlink-Error-Could not get 200 consecutive bytes in internal RAM for area DSEG', 'LD_RAM_FULL'],
    ['main.c (asm:17): <a> machine specific addressing error', 'ASM_ERROR'],
    ["main.c:2: error: invalid bit address 'P2^8' (无效的位地址 P2^8)", 'DEV5_ZH'],
    ['unrecognized message xyzzy', 'UNKNOWN'],
  ];
  for (const [raw, code] of cases) assert.equal(parseDiagnostic(raw).code, code);
  return `valid=${valid.length} (0 fp), errors=${cases.length}/${cases.length}`;
});

await timed('beta.1 zero-erase handshake on all 6 chips + ZIP security', async () => {
  const pkt = (data) => {
    const t = [0x68, 0, data.length + 5, ...data];
    const c = t.reduce((a, b) => a + b, 0) & 65535;
    return Uint8Array.from([0x46, 0xb9, ...t, c & 255, 0x16]);
  };
  for (const chip of S.CHIPS) {
    const s = new Array(53).fill(0);
    const ticks = Math.round((11059200 * 7) / (2400 * 12));
    for (let i = 1; i <= 15; i += 2) { s[i] = ticks >> 8; s[i + 1] = ticks & 255; }
    s[17] = 0x66; s[18] = 'C'.charCodeAt(0); s[19] = 0xfd; s[20] = chip.id >> 8; s[21] = chip.id & 255;
    let pending = [], erased = false;
    const io = {
      async setRate() {}, async evenParity() {},
      async receive() { return new Uint8Array(pending.splice(0, 16)); },
      async send(b) {
        if (b.length === 1 && b[0] === 0x7f) { pending = [...pkt(s)]; return; }
        if (b[5] === 0x84 || b[5] === 0x00) erased = true;
        if (b[5] !== 0x82) pending = [...pkt([b[5]])];
      },
    };
    const p = new S.Programmer(io, () => {}, chip.id, 2400, 2400, false, '', false, { entryMode: 'smart', coldVerified: false, autoRate: true });
    await p.run();
    assert.equal(erased, false);
    assert.equal(p.result().verified, true);
  }
  const { zipSync, strToU8 } = await import(pathToFileURL(path.join(ROOT, 'web/node_modules/fflate/esm/browser.js')).href);
  assert.throws(() => inspectZip(zipSync({ '../evil.c': strToU8('x') })), /穿越/);
  assert.throws(() => inspectZip(zipSync({ 'a\\b.c': strToU8('x') })), /分隔符/);
  assert.throws(() => inspectZip(zipSync({ 'a.c/': new Uint8Array(0), 'a.c': strToU8('x') })), /重名/);
  return 'chips=6 zeroErase, zipSecurity=3/3';
});
