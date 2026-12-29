// SPDX-License-Identifier: GPL-3.0-or-later
// Runs in a fresh, offline Worker. The four SDCC processes have independent
// MEMFS instances. Only the files required by the next stage cross that boundary.
/* global DJcpp, DJcc, DJas, DJld, SDK */
const macros = [
  '__SDCC_CHAR_UNSIGNED',
  '__SDCC_MODEL_SMALL',
  '__SDCC_FLOAT_REENT',
  '__SDCCCALL=0',
  '__SDCC=4_2_0',
  '__SDCC_VERSION_MAJOR=4',
  '__SDCC_VERSION_MINOR=2',
  '__SDCC_VERSION_PATCH=0',
  'SDCC=420',
  '__SDCC_REVISION=13081',
  '__SDCC_mcs51',
  '__STDC_NO_COMPLEX__=1',
  '__STDC_NO_THREADS__=1',
  '__STDC_NO_ATOMICS__=1',
  '__STDC_NO_VLA__=1',
  '__STDC_ISO_10646__=201409L',
  '__STDC_UTF_16__=1',
  '__STDC_UTF_32__=1',
];
const log = [];
const textEncoder = new TextEncoder();
function info(msg) {
  if (log.length < 128) log.push(String(msg).slice(0, 800));
}
function status(label) {
  self.postMessage({ status: label });
}
function stepError(label) {
  throw Error(label + '失败');
}
async function invoke(tool, name, args, files, outputs, stdin = '') {
  let offset = 0;
  const input = textEncoder.encode(stdin);
  let mod = await tool({
    thisProgram: name,
    print: info,
    printErr: info,
    noInitialRun: true,
    stdin: () => (offset < input.length ? input[offset++] : null),
  });
  const fs = mod.FS;
  fs.mkdir('/src');
  fs.chdir('/src');
  if (name === 'sdcpp') {
    fs.mkdir('/inc');
    for (const [k, v] of Object.entries(SDK.headers)) fs.writeFile('/inc/' + k, v);
  }
  if (name === 'sdld') {
    fs.mkdir('/lib');
    for (const [k, v] of Object.entries(SDK.libs))
      fs.writeFile(
        '/lib/' + k,
        Uint8Array.from(atob(v), (x) => x.charCodeAt(0)),
      );
  }
  const created = new Set();
  for (const [k, v] of Object.entries(files)) {
    let path = '';
    for (const part of k.split('/').slice(0, -1)) {
      path += part + '/';
      if (!created.has(path)) {
        fs.mkdir(path.slice(0, -1));
        created.add(path);
      }
    }
    fs.writeFile(k, v);
  }
  let rc = mod.callMain(args.slice());
  if (rc || log.some((x) => /^\?ASlink-(Error|Warning)|undefined global|^.*\berror\s*\d*\s*:/i.test(x)))
    stepError(name);
  const result = {};
  for (const k of outputs) {
    if (!fs.analyzePath(k).exists) throw Error(name + ' 没有输出 ' + k);
    result[k] = fs.readFile(k, { encoding: 'utf8' });
    if (result[k].length > 2400000) throw Error('编译中间文件过大');
  }
  return result;
}
// Only process preprocessed tokens: comments are gone, macros have expanded.
// Preserve #line markers, string literals and ordinary expressions like x ^ 1.
function convert(code, file) {
  const sfr = {
    P0: 0x80,
    P1: 0x90,
    P2: 0xa0,
    P3: 0xb0,
    IE: 0xa8,
    IP: 0xb8,
    ACC: 0xe0,
    B: 0xf0,
    PSW: 0xd0,
    TCON: 0x88,
    SCON: 0x98,
    T2CON: 0xc8,
  };
  const attrs = {
    code: '__code',
    xdata: '__xdata',
    idata: '__idata',
    pdata: '__pdata',
    data: '__data',
    bit: '__bit',
    bdata: '__data',
    reentrant: '__reentrant',
  };
  let line = 0,
    current = file;
  return code
    .split('\n')
    .map((s) => {
      line++;
      const marker = s.match(/^#\s+(\d+)\s+"([^"]*)"/);
      if (marker) {
        current = marker[2];
        line = Number(marker[1]) - 1;
        return s;
      }
      const fail = (why) => {
        throw Error(current + ':' + line + ': error: ' + why);
      };
      const token =
        /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b__sfr\s+__at\s*\(\s*(0[xX][\da-fA-F]+|\d+)\s*\)\s*(\w+)|\b(sbit|sfr16|sfr)\s+(\w+)\s*=\s*([^;]+);|\b(interrupt|using)\s+(0[xX][\da-fA-F]+|\d+)\b|\b(code|xdata|idata|pdata|data|bit|bdata|reentrant)\b/g;
      return s.replace(token, (all, stdaddr, stdname, kind, sym, expr, attr, num, word) => {
        if (stdaddr) {
          sfr[stdname] = Number(stdaddr);
          return all;
        }
        if (word) {
          if (word === 'bdata') fail('不支持 bdata 位寻址区，请使用明确的 sbit 地址');
          return attrs[word];
        }
        if (attr) return '__' + attr + '(' + num + ')';
        if (!kind) return all;
        const m = expr.replace(/[\s()]/g, '').match(/^([a-zA-Z_]\w*|0[xX][0-9A-Fa-f]+|\d+)(?:\^(\d+))?$/);
        if (!m) fail('无法识别寄存器或引脚定义 ' + sym);
        let a = Object.prototype.hasOwnProperty.call(sfr, m[1]) ? sfr[m[1]] : Number(m[1]);
        if (!Number.isInteger(a) || a > 255 || a < 0) fail('寄存器地址超出范围 ' + expr);
        if (m[2] != null) {
          if (kind !== 'sbit' || Number(m[2]) > 7 || a < 128 || a % 8) fail('无效的位地址 ' + expr);
          a += Number(m[2]);
        }
        if (kind === 'sfr') sfr[sym] = a;
        if (kind === 'sfr16') {
          if (a >= 255) fail('无效的 sfr16 地址');
          a |= (a + 1) << 8;
        }
        return '__' + kind + ' __at(0x' + a.toString(16) + ') ' + sym + ';';
      });
    })
    .join('\n');
}
async function compile(project, compat, soft) {
  const all = Object.keys(project);
  if (
    !all.length ||
    all.length > 48 ||
    !all.every(
      (n) =>
        n.length <= 240 &&
        /^(?:[\w\u3400-\u9fff()+（）][\w .\u3400-\u9fff()+（）-]{0,69}\/){0,12}[\w\u3400-\u9fff()+（）][\w .\u3400-\u9fff()+（）-]{0,60}\.[ch]$/i.test(
          n,
        ),
    )
  )
    throw Error('工程文件名无效');
  const names = all.filter((f) => /\.c$/i.test(f));
  if (!names.length || names.length > 16) throw Error('工程需包含 1 至 16 个 .c 源文件');
  const sources = Object.create(null),
    rels = Object.create(null),
    units = [];
  const canonical = new Map(all.map((x) => [x.toLowerCase(), x]));
  const standard = new Map(Object.keys(SDK.headers).map((x) => [x.toLowerCase(), x]));
  function include(file, path) {
    const raw = path.replace(/\\/g, '/').toLowerCase();
    const parts = file.toLowerCase().split('/').slice(0, -1);
    for (const piece of raw.split('/')) {
      if (piece === '..') {
        if (!parts.length) throw Error('头文件超出当前编译目录 ' + path);
        parts.pop();
      } else if (piece && piece !== '.') parts.push(piece);
    }
    const local = canonical.get(parts.join('/')) || canonical.get(raw);
    if (local) return '/src/' + local;
    const base = raw.split('/').pop();
    const matches = all.filter((x) => x.toLowerCase().endsWith('/' + base));
    if (matches.length > 1) throw Error('同名头文件，请在 #include 中指定相对路径 ' + path);
    if (matches.length === 1) return '/src/' + matches[0];
    return standard.get(base === 'intrinsic.h' ? 'intrins.h' : base);
  }
  for (const file of all) {
    sources[file] =
      project[file]
        .replace(/^\uFEFF/, '')
        .replace(/\r\n?/g, '\n')
        .replace(/^(\s*#\s*include\s*)[<"]([^">]+)[">]/gm, (full, p, path) => {
          const key = include(file, path);
          return key ? p + '"' + key + '"' : full;
        }) + '\n';
  }
  // Use stable ASCII object names even for Chinese filenames.
  for (let j = 0; j < names.length; j++) {
    const c = names[j],
      tag = 'unit' + j;
    status('预处理  ' + c);
    const pp = await invoke(
      DJcpp,
      'sdcpp',
      [
        '-nostdinc',
        '-Wall',
        '-std=c11',
        '-obj-ext=.rel',
        ...macros.map((d) => '-D' + d),
        '-isystem',
        '/inc',
        c,
        'out.i',
      ],
      sources,
      ['out.i'],
    );
    let content = compat ? convert(pp['out.i'], c) : pp['out.i'];
    if (soft) content = armSoftISP(content, soft, c);
    status('编译  ' + c);
    const a = tag + '.asm',
      r = tag + '.rel';
    const asm = await invoke(
      DJcc,
      'sdcc',
      ['-mmcs51', '--model-small', '--std-sdcc11', '--c1mode', '-o', a],
      sources,
      [a],
      content,
    );
    status('汇编  ' + c);
    const obj = await invoke(DJas, 'sdas8051', ['-plosgffw', r, a], asm, [r]);
    if (soft && /^_main:\s*$/m.test(asm[a]) && !/^_djisp_isr:\s*$/m.test(asm[a]))
      throw Error('软复位需要标准 main(void) 函数。请检查入口或改用手动模式。');
    units.push({ r, main: /^_main:\s*$/m.test(asm[a]) });
    rels[r] = obj[r];
  }
  if (units.filter((x) => x.main).length !== 1) throw Error('工程需要且只能有一个 main 函数');
  units.sort((a, b) => Number(b.main) - Number(a.main));
  status('链接  main.hex');
  // sdld -u requests a listing for every unit. Omit it because only .rel files are linked.
  rels['main.lk'] = [
    '-mwx',
    '-i main.ihx',
    '-M',
    '-b HOME = 0x0000',
    '-b XSEG = 0x0001',
    '-b PSEG = 0x0001',
    '-b ISEG = 0x0000',
    '-b BSEG = 0x0000',
    '-k /lib',
    '-l mcs51',
    '-l libsdcc',
    '-l libint',
    '-l liblong',
    '-l libfloat',
    '-l liblonglong',
    ...units.map((x) => x.r),
    '',
    '-e',
    '',
  ].join('\n');
  const linked = await invoke(DJld, 'sdld', ['-nf', 'main.lk'], rels, ['main.ihx', 'main.mem']);
  const result = linked['main.ihx'];
  if (!result.includes(':00000001FF')) throw Error('没有产生完整的 Intel HEX');
  if (/ERROR|overflow|Could not get/i.test(linked['main.mem']))
    throw Error('链接内存布局异常\n' + linked['main.mem']);
  return result;
}
self.onmessage = async (e) => {
  log.length = 0;
  try {
    if (e.data.soft && e.data.chip !== 0xf002) throw Error('软复位仅支持 STC89C52RC。');
    const hex = await compile(e.data.files, e.data.compat, e.data.soft);
    self.postMessage({ ok: true, hex, log });
  } catch (err) {
    self.postMessage({ ok: false, message: err.message || String(err), log });
  }
};
