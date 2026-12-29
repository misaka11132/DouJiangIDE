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
function rewriteUnits(text, unitNames) {
  if (!unitNames || !unitNames.size || !text) return text;
  return String(text)
    .replace(/(\bmodule\s+['"]?)(unit\d+)(['"]?)/gi, (all, pre, tag, post) =>
      unitNames.has(tag) ? pre + unitNames.get(tag) + post : all,
    )
    .replace(/\b(unit\d+)\.asm:(\d+):/g, (all, tag, lineNo) =>
      unitNames.has(tag) ? unitNames.get(tag) + ' (asm:' + lineNo + '):' : all,
    )
    .replace(/\b(unit\d+)\.(rel|asm|lst|sym)\b/g, (all, tag) =>
      unitNames.has(tag) ? unitNames.get(tag) : all,
    );
}
function info(msg) {
  if (log.length < 128) log.push(String(msg).slice(0, 800));
}
function status(label) {
  self.postMessage({ status: label });
}
function stepError(label) {
  throw Error(label + '失败');
}
async function invoke(tool, name, args, files, outputs, stdin = '', unitNames = null) {
  let offset = 0;
  const input = textEncoder.encode(stdin);
  const emit = unitNames ? (m) => info(rewriteUnits(m, unitNames)) : info;
  let mod = await tool({
    thisProgram: name,
    print: emit,
    printErr: emit,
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
// Preserve #line markers, exact newline counts, string literals and ordinary XOR.
function tokenize(code, file) {
  const toks = [];
  let i = 0,
    line = 1,
    curFile = file,
    atLineStart = true;
  const n = code.length;
  const multiOps = /^(?:<<=|>>=|->|\+\+|--|<<|>>|<=|>=|==|!=|&&|\|\||[+\-*/%&|^]=)/;
  while (i < n) {
    if (atLineStart) {
      const hm = code.slice(i).match(/^[ \t]*#[^\n]*/);
      if (hm) {
        const value = hm[0];
        toks.push({ type: 'pp', value, line, file: curFile });
        const marker = value.match(/^\s*#\s*(\d+)\s+"([^"]*)"/);
        if (marker) {
          curFile = marker[2].replace(/^\/src\//, '');
          line = Number(marker[1]) - 1;
        }
        i += value.length;
        atLineStart = false;
        continue;
      }
    }
    const ch = code[i];
    if (ch === '\n') {
      toks.push({ type: 'ws', value: '\n', line, file: curFile });
      line++;
      i++;
      atLineStart = true;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      let j = i + 1;
      while (j < n && (code[j] === ' ' || code[j] === '\t' || code[j] === '\r')) j++;
      toks.push({ type: 'ws', value: code.slice(i, j), line, file: curFile });
      i = j;
      continue;
    }
    atLineStart = false;
    if (ch === '"' || ch === "'") {
      let j = i + 1,
        startLine = line;
      while (j < n && code[j] !== ch) {
        if (code[j] === '\\' && j + 1 < n) {
          if (code[j + 1] === '\n') line++;
          j += 2;
        } else {
          if (code[j] === '\n') line++;
          j++;
        }
      }
      if (j < n) j++;
      toks.push({ type: 'str', value: code.slice(i, j), line: startLine, file: curFile });
      i = j;
      continue;
    }
    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_') {
      let j = i + 1;
      while (j < n && /\w/.test(code[j])) j++;
      toks.push({ type: 'id', value: code.slice(i, j), line, file: curFile });
      i = j;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < n && code[i + 1] >= '0' && code[i + 1] <= '9')) {
      const nm = code
        .slice(i)
        .match(/^(?:0[xX][0-9a-fA-F]+[uUlL]*|0[bB][01]+[uUlL]*|\d+(?:\.\d*)?(?:[eE][+-]?\d+)?[fFlLuU]*|\.\d+(?:[eE][+-]?\d+)?[fFlL]*)/);
      const val = nm ? nm[0] : ch;
      toks.push({ type: 'num', value: val, line, file: curFile });
      i += val.length;
      continue;
    }
    const om = code.slice(i).match(multiOps);
    const val = om ? om[0] : ch;
    toks.push({ type: 'op', value: val, line, file: curFile });
    i += val.length;
  }
  return toks;
}
function parseIntLiteral(raw) {
  const s = raw.replace(/[uUlL]+$/, '');
  if (/^0[xX][0-9a-fA-F]+$/.test(s)) return parseInt(s.slice(2), 16);
  if (/^0[bB][01]+$/.test(s)) return parseInt(s.slice(2), 2);
  if (/^0[0-7]+$/.test(s)) return parseInt(s, 8);
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  return NaN;
}
function evalConstInt(list, allowXor = true) {
  let pos = 0;
  const peek = () => list[pos];
  function parseOr() {
    let v = parseXor();
    while (peek()?.type === 'op' && peek().value === '|') {
      pos++;
      v = (v | parseXor()) >>> 0;
    }
    return v;
  }
  function parseXor() {
    let v = parseAnd();
    while (allowXor && peek()?.type === 'op' && peek().value === '^') {
      pos++;
      v = (v ^ parseAnd()) >>> 0;
    }
    return v;
  }
  function parseAnd() {
    let v = parseShift();
    while (peek()?.type === 'op' && peek().value === '&') {
      pos++;
      v = (v & parseShift()) >>> 0;
    }
    return v;
  }
  function parseShift() {
    let v = parseAdd();
    while (peek()?.type === 'op' && (peek().value === '<<' || peek().value === '>>')) {
      const op = list[pos++].value,
        r = parseAdd();
      v = op === '<<' ? v << r : v >> r;
    }
    return v;
  }
  function parseAdd() {
    let v = parseMul();
    while (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = list[pos++].value,
        r = parseMul();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }
  function parseMul() {
    let v = parseUnary();
    while (peek()?.type === 'op' && (peek().value === '*' || peek().value === '/' || peek().value === '%')) {
      const op = list[pos++].value,
        r = parseUnary();
      if ((op === '/' || op === '%') && r === 0) return NaN;
      v = op === '*' ? v * r : op === '/' ? Math.trunc(v / r) : v % r;
    }
    return v;
  }
  function parseUnary() {
    const t = peek();
    if (t?.type === 'op' && (t.value === '+' || t.value === '-' || t.value === '~')) {
      pos++;
      const v = parseUnary();
      return t.value === '+' ? +v : t.value === '-' ? -v : ~v;
    }
    return parsePrimary();
  }
  function parsePrimary() {
    const t = peek();
    if (!t) return NaN;
    if (t.type === 'op' && t.value === '(') {
      pos++;
      const v = parseOr();
      if (peek()?.type !== 'op' || peek().value !== ')') return NaN;
      pos++;
      return v;
    }
    if (t.type === 'num') {
      pos++;
      return parseIntLiteral(t.value);
    }
    return NaN;
  }
  if (!list.length) return NaN;
  const result = parseOr();
  return pos === list.length && Number.isInteger(result) ? result : NaN;
}
function unwrapParens(list) {
  let start = 0,
    end = list.length;
  while (end - start >= 2 && list[start].type === 'op' && list[start].value === '(' && list[end - 1].type === 'op' && list[end - 1].value === ')') {
    let depth = 0,
      wrapsAll = true;
    for (let k = start; k < end - 1; k++) {
      if (list[k].type === 'op' && list[k].value === '(') depth++;
      else if (list[k].type === 'op' && list[k].value === ')') {
        depth--;
        if (depth === 0) {
          wrapsAll = false;
          break;
        }
      }
    }
    if (!wrapsAll) break;
    start++;
    end--;
  }
  return list.slice(start, end);
}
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
    reentrant: '__reentrant',
  };
  const spaceBounds = {
    data: [0x00, 0x7f, '0x00-0x7F'],
    idata: [0x00, 0xff, '0x00-0xFF'],
    pdata: [0x00, 0xff, '0x00-0xFF'],
    xdata: [0x0000, 0xffff, '0x0000-0xFFFF'],
    code: [0x0000, 0xffff, '0x0000-0xFFFF'],
  };
  const spaceMap = {
    __data: 'data',
    __idata: 'idata',
    __pdata: 'pdata',
    __xdata: 'xdata',
    __code: 'code',
  };
  const exprEndOps = new Set([
    ';', ',', '=', ')', ']', '}', '[', ':', '?', '++', '--',
    '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=',
    '+', '-', '/', '%', '&', '|', '^', '<', '>', '<=', '>=', '==', '!=', '&&', '||', '.', '->',
  ]);
  const exprStartOps = new Set([
    '=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=',
    '+', '-', '*', '/', '%', '(', '[', '?', ':', '&&', '||', '&', '|', '^',
    '==', '!=', '<', '>', '<=', '>=', '!', '~', ',',
  ]);
  const cTypeWords = new Set([
    'char', 'int', 'short', 'long', 'signed', 'unsigned', 'float', 'double', 'void',
    'struct', 'union', 'enum', '__bit', 'bit',
  ]);
  const cDeclStarts = new Set([
    ...cTypeWords, 'const', 'volatile', 'static', 'extern',
  ]);
  const reservedNames = new Set([
    'code', 'data', 'idata', 'pdata', 'xdata', 'bdata', 'bit',
    'sbit', 'sfr', 'sfr16', 'reentrant', 'interrupt', 'using', '_at_', 'inline', 'restrict',
  ]);
  const memSpaces = new Set(['code', 'data', 'idata', 'pdata', 'xdata']);
  const toks = tokenize(code, file);
  const nextSig = (idx) => {
    for (let k = idx + 1; k < toks.length; k++) if (toks[k].type !== 'ws' && toks[k].type !== 'pp') return k;
    return -1;
  };
  const prevSig = (idx) => {
    for (let k = idx - 1; k >= 0; k--) if (toks[k].type !== 'ws' && toks[k].type !== 'pp') return k;
    return -1;
  };
  const fail = (tok, en, zh) => {
    const t = tok || { file, line: 1 };
    throw Error(t.file + ':' + t.line + ': error: ' + en + ' (' + zh + ')');
  };
  const failKeyword = (tok, kw, isSdcc = false) => {
    const label = isSdcc ? 'SDCC/C11' : 'C51';
    fail(
      tok,
      label + " keyword '" + kw + "' used as identifier",
      label + ' 关键字 ' + kw + ' 不能用作变量、参数、函数或成员名，请改用其他名称（如 ' + kw + '_val）',
    );
  };
  const isMemKwConflict = (idx) => {
    const pi = prevSig(idx),
      ni = nextSig(idx),
      p = pi >= 0 ? toks[pi] : null,
      n = ni >= 0 ? toks[ni] : null;
    if (p && (p.value === '.' || p.value === '->' || p.value === 'struct' || p.value === 'union' || p.value === 'enum'))
      return true;
    if (n && n.type === 'op' && exprEndOps.has(n.value)) return true;
    if (n && n.type === 'op' && n.value === '*' && p && ((p.type === 'op' && exprStartOps.has(p.value)) || p.value === 'return'))
      return true;
    if (n && n.type === 'op' && n.value === '(') {
      const n2 = nextSig(ni);
      if (n2 === -1 || toks[n2].value !== '*') return true;
    }
    return false;
  };
  const isBitKwConflict = (idx) => {
    const pi = prevSig(idx),
      ni = nextSig(idx),
      p = pi >= 0 ? toks[pi] : null,
      n = ni >= 0 ? toks[ni] : null;
    if (p && (p.value === '.' || p.value === '->' || p.value === '*' || cTypeWords.has(p.value))) return true;
    if (n && n.type === 'op') {
      if (n.value === ')' || n.value === ',') {
        if (p && p.value !== '(' && p.value !== ',' && p.value !== 'const' && p.value !== 'volatile') return true;
        return false;
      }
      if (exprEndOps.has(n.value)) return true;
      if (n.value === '*' && p && ((p.type === 'op' && exprStartOps.has(p.value)) || p.value === 'return'))
        return true;
      if (n.value === '(') {
        const n2 = nextSig(ni);
        if (n2 === -1 || toks[n2].value !== '*') return true;
      }
    }
    return false;
  };
  const prevOutSig = () => {
    for (let k = out.length - 1; k >= 0; k--) {
      if (out[k].type !== 'ws' && out[k].type !== 'pp' && out[k].text !== '') return out[k];
    }
    return null;
  };
  const keepLines = (from, to) => {
    let s = '';
    for (let k = from; k <= to; k++) {
      if (toks[k].type === 'pp') s += toks[k].value;
      else if (toks[k].type === 'ws' && toks[k].value === '\n') s += '\n';
    }
    return s;
  };
  const evalRegAddr = (kind, symTok, exprToks) => {
    const raw = exprToks.map((t) => t.value).join('');
    const inner = unwrapParens(exprToks);
    if (!inner.length) fail(symTok, "missing address for '" + kind + ' ' + symTok.value + "'", '缺少寄存器或引脚地址 ' + symTok.value);
    let caretIdx = -1,
      depth = 0;
    for (let k = 0; k < inner.length; k++) {
      const t = inner[k];
      if (t.type === 'op' && t.value === '(') depth++;
      else if (t.type === 'op' && t.value === ')') depth--;
      else if (depth === 0 && t.type === 'op' && t.value === '^') {
        if (caretIdx !== -1) fail(symTok, "invalid address '" + raw + "'", '无法识别寄存器或引脚定义 ' + symTok.value);
        caretIdx = k;
      }
    }
    if (caretIdx !== -1) {
      if (kind !== 'sbit')
        fail(symTok, "bit-offset '^' is only valid in sbit declarations", kind + ' 不能使用位偏移 ^ 语法：' + raw);
      const baseToks = unwrapParens(inner.slice(0, caretIdx)),
        bitToks = unwrapParens(inner.slice(caretIdx + 1));
      let base =
        baseToks.length === 1 && baseToks[0].type === 'id' && Object.prototype.hasOwnProperty.call(sfr, baseToks[0].value)
          ? sfr[baseToks[0].value]
          : evalConstInt(baseToks, false);
      const bit = evalConstInt(bitToks, false);
      if (!Number.isInteger(base) || !Number.isInteger(bit))
        fail(symTok, "invalid bit address '" + raw + "'", '无法识别寄存器或引脚定义 ' + symTok.value);
      if (bit < 0 || bit > 7 || base < 0x80 || base > 0xff || base % 8 !== 0)
        fail(symTok, "invalid bit address '" + raw + "'", '无效的位地址 ' + raw + '（寄存器基址需在 0x80-0xFF 且可被 8 整除，位号需为 0-7）');
      return base + bit;
    }
    if (kind === 'sbit' && inner.length === 1 && inner[0].type === 'id' && Object.prototype.hasOwnProperty.call(sfr, inner[0].value)) {
      fail(symTok, "sbit requires bit offset on SFR '" + inner[0].value + "'", 'sbit 引用寄存器 ' + inner[0].value + ' 时需指定位偏移，如 ' + inner[0].value + '^0');
    }
    const addr = evalConstInt(inner, false);
    if (!Number.isInteger(addr))
      fail(symTok, "invalid register address '" + raw + "'", '无法识别寄存器或引脚定义 ' + symTok.value);
    if (kind === 'sbit') {
      if (addr < 0 || addr > 0xff) fail(symTok, "sbit address out of range '" + raw + "'", '无效的位地址 ' + raw + '（需在 0x00-0xFF）');
      return addr;
    }
    if (kind === 'sfr') {
      if (addr < 0x80 || addr > 0xff)
        fail(symTok, "sfr address out of range '" + raw + "'", 'sfr 寄存器地址超出 0x80-0xFF 范围：' + raw);
      return addr;
    }
    if (addr < 0x80 || addr > 0xfe)
      fail(symTok, "sfr16 address out of range '" + raw + "'", '无效的 sfr16 地址 ' + raw + '（需在 0x80-0xFE）');
    return addr | ((addr + 1) << 8);
  };
  const out = [];
  const pushOut = (text, type, orig = null) => out.push({ text, type, orig });
  const isFnAttrPos = () => {
    const po = prevOutSig();
    return !!(po && (po.text === ')' || po.type === 'fnAttr'));
  };
  const isIdentUse = (idx, allowSemiOrClose = false) => {
    const pi = prevSig(idx),
      ni = nextSig(idx),
      p = pi >= 0 ? toks[pi] : null,
      n = ni >= 0 ? toks[ni] : null;
    if (p && (p.value === '.' || p.value === '->' || p.value === '*' || cDeclStarts.has(p.value))) return true;
    if (n && n.type === 'op') {
      if (allowSemiOrClose && (n.value === ';' || n.value === ',' || n.value === ')')) return false;
      if (exprEndOps.has(n.value) || n.value === '(') return true;
    }
    return false;
  };
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.type === 'pp') {
      if (!t.file.startsWith('/inc/')) {
        const pm = t.value.match(/^\s*#\s*pragma\s+([A-Za-z_]\w*)/i);
        if (pm) {
          const dir = pm[1].toLowerCase();
          if (dir === 'asm' || dir === 'endasm' || dir === 'src') {
            fail(
              t,
              "unsupported Keil C51 '#pragma " + pm[1] + "' inline assembly",
              '不支持 Keil 内联汇编 #pragma ' +
                pm[1] +
                '，请改用 C 语句、intrins.h 的 _nop_() 或切换到 SDCC 原生模式使用 __asm/__endasm',
            );
          }
          if (dir === 'compact' || dir === 'large') {
            fail(
              t,
              "unsupported Keil C51 '#pragma " + pm[1] + "' memory model",
              '不支持非 small 存储模型 #pragma ' +
                pm[1] +
                '，当前离线编译器仅支持 small 模型，大数组请改用 xdata/pdata 显式修饰',
            );
          }
          if (dir === 'small') continue;
        }
      }
      pushOut(t.value, t.type, t);
      continue;
    }
    if (t.type === 'ws' || t.type === 'str' || t.type === 'num' || t.type === 'op') {
      pushOut(t.value, t.type, t);
      continue;
    }
    const w = t.value;
    const isSys = t.file.startsWith('/inc/');
    // Track SDCC native __sfr __at(addr) NAME declarations (e.g. from 8051.h / 8052.h).
    if (w === '__sfr') {
      const iAt = nextSig(i);
      if (iAt !== -1 && toks[iAt].type === 'id' && toks[iAt].value === '__at') {
        const iOpen = nextSig(iAt);
        if (iOpen !== -1 && toks[iOpen].type === 'op' && toks[iOpen].value === '(') {
          let depth = 1,
            k = iOpen + 1,
            expr = [];
          while (k < toks.length && depth > 0) {
            if (toks[k].type === 'op' && toks[k].value === '(') depth++;
            else if (toks[k].type === 'op' && toks[k].value === ')') depth--;
            if (depth > 0 && toks[k].type !== 'ws' && toks[k].type !== 'pp') expr.push(toks[k]);
            k++;
          }
          const iName = depth === 0 ? nextSig(k - 1) : -1;
          if (iName !== -1 && toks[iName].type === 'id') {
            const addr = evalConstInt(expr, true);
            if (Number.isInteger(addr)) sfr[toks[iName].value] = addr;
          }
        }
      }
      pushOut(w, 'id', t);
      continue;
    }
    if (!isSys) {
      if (w === 'bdata') {
        if (isMemKwConflict(i)) failKeyword(t, w);
        fail(t, "unsupported Keil C51 'bdata' memory space", '不支持 bdata 位寻址区，请改用 bit 变量或明确的 sbit 位地址');
      }
      if (w === 'compact' || w === 'large' || w === 'small') {
        const ni = nextSig(i),
          n = ni >= 0 ? toks[ni] : null;
        const fnFollow =
          n &&
          ((n.type === 'op' && (n.value === '{' || n.value === ';')) ||
            (n.type === 'id' &&
              (n.value === 'reentrant' ||
                n.value === 'interrupt' ||
                n.value === 'using' ||
                n.value === 'small' ||
                n.value === 'compact' ||
                n.value === 'large')));
        if (isFnAttrPos() && fnFollow) {
          if (w === 'small') {
            pushOut('', 'fnAttr', t);
            continue;
          }
          fail(
            t,
            "unsupported Keil C51 '" + w + "' memory model qualifier",
            '不支持非 small 存储模型修饰 ' + w + '，当前离线编译器仅支持 small 模型',
          );
        }
      }
      if (w === 'far') {
        const pi = prevSig(i),
          ni = nextSig(i),
          p = pi >= 0 ? toks[pi] : null,
          n = ni >= 0 ? toks[ni] : null;
        const isDeclQual =
          n &&
          !(n.type === 'op' && exprEndOps.has(n.value)) &&
          ((p &&
            (cDeclStarts.has(p.value) || p.value === '*' || p.value === '}') &&
            (n.type === 'id' || n.value === '*')) ||
            ((!p || p.value === ';' || p.value === '{' || p.value === '}') && cDeclStarts.has(n.value)));
        if (isDeclQual)
          fail(
            t,
            "unsupported Keil C51 'far' memory space",
            '不支持 Keil far 扩展存储区，STC89/8051 仅支持 data/idata/pdata/xdata/code',
          );
      }
      if (w === 'alien') {
        const ni = nextSig(i),
          n = ni >= 0 ? toks[ni] : null;
        if (n && cDeclStarts.has(n.value))
          fail(t, "unsupported Keil C51 'alien' calling convention", '不支持 Keil alien 调用约定');
      }
      if (w === 'sfr32') {
        const ni = nextSig(i),
          n2 = ni >= 0 ? nextSig(ni) : -1;
        if (ni >= 0 && toks[ni].type === 'id' && n2 >= 0 && toks[n2].value === '=')
          fail(t, "unsupported 'sfr32' declaration", '不支持 sfr32 声明，STC89/8051 仅支持 sfr 与 sfr16');
      }
      if (w === 'inline' || w === 'restrict') {
        const pi = prevSig(i),
          ni = nextSig(i),
          p = pi >= 0 ? toks[pi] : null,
          n = ni >= 0 ? toks[ni] : null;
        const validRestrict =
          w === 'restrict' && p && p.value === '*' && n && (n.type === 'id' || n.value === ')' || n.value === ',');
        if (
          !validRestrict &&
          ((p && (p.value === '.' || p.value === '->' || p.value === 'struct' || p.value === 'union' || p.value === 'enum')) ||
            (n && n.type === 'op' && exprEndOps.has(n.value)) ||
            (n && n.value === '('))
        )
          failKeyword(t, w, true);
      }
    }
    if (w === 'sbit' || w === 'sfr' || w === 'sfr16') {
      if (!isSys && isIdentUse(i)) failKeyword(t, w);
      let end = i + 1;
      while (end < toks.length && !(toks[end].type === 'op' && toks[end].value === ';')) {
        if (toks[end].type === 'op' && (toks[end].value === '{' || toks[end].value === '}'))
          fail(t, "missing ';' in " + w + ' declaration', w + ' 声明缺少分号');
        end++;
      }
      if (end >= toks.length) fail(t, "missing ';' in " + w + ' declaration', w + ' 声明缺少分号');
      // Split comma-separated items at paren depth 0 while tracking token spans for exact line preservation.
      const items = [];
      let itemStart = i + 1,
        depth = 0;
      for (let k = i + 1; k < end; k++) {
        if (toks[k].type === 'op' && toks[k].value === '(') depth++;
        else if (toks[k].type === 'op' && toks[k].value === ')') depth--;
        else if (depth === 0 && toks[k].type === 'op' && toks[k].value === ',') {
          items.push([itemStart, k - 1]);
          itemStart = k + 1;
        }
      }
      items.push([itemStart, end - 1]);
      for (let idx = 0; idx < items.length; idx++) {
        const [aIdx, bIdx] = items[idx];
        const sig = [];
        for (let k = aIdx; k <= bIdx; k++) if (toks[k].type !== 'ws' && toks[k].type !== 'pp') sig.push(toks[k]);
        if (!sig.length) fail(t, 'empty item in ' + w + ' declaration', w + ' 并列声明存在多余逗号或空项');
        if (sig[0].type !== 'id') fail(sig[0], "expected identifier in '" + w + "' declaration", w + ' 声明缺少有效名称');
        if (reservedNames.has(sig[0].value)) failKeyword(sig[0], sig[0].value, sig[0].value === 'inline' || sig[0].value === 'restrict');
        if (sig.length < 3 || sig[1].type !== 'op' || sig[1].value !== '=')
          fail(sig[0], "expected '=' in '" + w + ' ' + sig[0].value + "'", w + ' 声明 ' + sig[0].value + ' 缺少 "= 地址"');
        const addr = evalRegAddr(w, sig[0], sig.slice(2));
        if (w === 'sfr') sfr[sig[0].value] = addr;
        pushOut('__' + w + ' __at(0x' + addr.toString(16) + ') ' + sig[0].value + ';', 'syn', sig[0]);
        const spanEnd = idx + 1 < items.length ? items[idx + 1][0] - 1 : end;
        const nl = keepLines(idx === 0 ? i : aIdx, spanEnd);
        if (nl) pushOut(nl, 'ws');
        else if (idx + 1 < items.length) pushOut(' ', 'ws');
      }
      i = end;
      continue;
    }
    if (w === 'interrupt' || w === 'using') {
      if (!isSys) {
        const ni = nextSig(i),
          n = ni >= 0 ? toks[ni] : null;
        if (isIdentUse(i) && !(n && n.value === '(' && isFnAttrPos())) failKeyword(t, w);
      }
      const iVal = nextSig(i);
      if (iVal === -1) fail(t, "missing number after '" + w + "'", '缺少有效的 ' + w + ' 编号');
      let endIdx = iVal,
        exprToks = [];
      if (toks[iVal].type === 'op' && toks[iVal].value === '(') {
        let depth = 1,
          k = iVal + 1;
        while (k < toks.length && depth > 0) {
          if (toks[k].type === 'op' && toks[k].value === '(') depth++;
          else if (toks[k].type === 'op' && toks[k].value === ')') depth--;
          if (depth > 0 && toks[k].type !== 'ws' && toks[k].type !== 'pp') exprToks.push(toks[k]);
          k++;
        }
        if (depth !== 0) fail(t, "unclosed '(' after '" + w + "'", w + ' 后的括号未闭合');
        endIdx = k - 1;
      } else {
        exprToks = [toks[iVal]];
      }
      const num = evalConstInt(exprToks, true);
      if (!Number.isInteger(num)) fail(t, "invalid '" + w + "' number", '无效的 ' + w + ' 编号');
      if (w === 'using' && (num < 0 || num > 3))
        fail(t, "invalid 'using' register bank " + num, 'using 寄存器组编号仅支持 0-3');
      if (w === 'interrupt' && (num < 0 || num > 31))
        fail(t, "invalid 'interrupt' vector " + num, 'interrupt 中断号需为 0-31 的整数');
      pushOut('__' + w + '(' + num + ')', 'fnAttr', t);
      const nl = keepLines(i, endIdx);
      if (nl) pushOut(nl, 'ws');
      i = endIdx;
      continue;
    }
    if (w === '_at_') {
      if (!isSys) {
        const pi = prevSig(i),
          ni = nextSig(i),
          p = pi >= 0 ? toks[pi] : null,
          n = ni >= 0 ? toks[ni] : null;
        if (
          (p && (p.value === '.' || p.value === '->' || p.value === '*' || cDeclStarts.has(p.value))) ||
          (n && n.type === 'op' && ['=', ';', ',', ')', ']', '}', '[', '.', '->', '++', '--'].includes(n.value))
        )
          failKeyword(t, w);
      }
      let end = i + 1,
        depth = 0;
      const exprToks = [];
      while (end < toks.length) {
        const tk = toks[end];
        if (tk.type === 'op' && tk.value === '(') depth++;
        else if (tk.type === 'op' && tk.value === ')') {
          if (depth === 0) break;
          depth--;
        } else if (depth === 0 && tk.type === 'op' && (tk.value === ';' || tk.value === '=')) break;
        else if (depth === 0 && tk.type === 'op' && tk.value === ',')
          fail(t, "comma-separated '_at_' declaration is not supported", '_at_ 绝对地址声明不支持逗号并列，请拆分为独立声明');
        else if (depth === 0 && tk.type === 'op' && (tk.value === '{' || tk.value === '}'))
          fail(t, "invalid '_at_' declaration", '_at_ 绝对地址声明缺少分号');
        if (tk.type !== 'ws' && tk.type !== 'pp') exprToks.push(tk);
        end++;
      }
      if (end >= toks.length || !(toks[end].type === 'op' && (toks[end].value === ';' || toks[end].value === '=')))
        fail(t, "invalid '_at_' declaration", '_at_ 绝对地址声明语法不完整');
      const addr = evalConstInt(exprToks, true);
      if (!Number.isInteger(addr) || addr < 0)
        fail(t, "invalid '_at_' address '" + exprToks.map((x) => x.value).join('') + "'", '_at_ 后必须为非负整数常量地址，例如 _at_ 0x1000');
      // Locate the variable identifier right before optional array brackets in emitted output.
      let p = out.length - 1;
      while (p >= 0 && (out[p].type === 'ws' || out[p].type === 'pp')) p--;
      while (p >= 0 && out[p].type === 'op' && out[p].text === ']') {
        let br = 1;
        p--;
        while (p >= 0 && br > 0) {
          if (out[p].type === 'op' && out[p].text === ']') br++;
          else if (out[p].type === 'op' && out[p].text === '[') br--;
          p--;
        }
        while (p >= 0 && (out[p].type === 'ws' || out[p].type === 'pp')) p--;
      }
      if (p < 0 || out[p].type !== 'id')
        fail(t, "invalid declarator before '_at_'", '_at_ 前缺少有效的变量名（暂不支持函数指针等复杂声明器）');
      const nameIdx = p;
      let declStart = nameIdx - 1;
      while (declStart >= 0 && !(out[declStart].type === 'op' && (out[declStart].text === ';' || out[declStart].text === '{' || out[declStart].text === '}')))
        declStart--;
      declStart++;
      let lastStar = -1,
        pDepth = 0;
      for (let k = declStart; k < nameIdx; k++) {
        const o = out[k];
        if (o.type === 'op' && (o.text === '(' || o.text === '[')) pDepth++;
        else if (o.type === 'op' && (o.text === ')' || o.text === ']')) pDepth--;
        else if (pDepth === 0 && o.type === 'op' && o.text === ',')
          fail(t, "comma-separated '_at_' declaration is not supported", '_at_ 绝对地址声明不支持逗号并列，请拆分为独立声明');
        else if (pDepth === 0 && o.type === 'op' && o.text === '*') lastStar = k;
        else if (pDepth === 0 && o.text === 'extern')
          fail(t, "'extern' cannot be combined with '_at_'", 'extern 声明不能与 _at_ 绝对地址同时使用，请在定义处使用 _at_');
        else if (pDepth === 0 && o.text === 'typedef')
          fail(t, "'typedef' cannot be combined with '_at_'", 'typedef 不能与 _at_ 绝对地址同时使用');
        else if (pDepth === 0 && o.text === '__bit')
          fail(t, "'bit' variable cannot use '_at_'", 'bit 变量不支持 _at_ 绝对地址，请改用 sbit 定义位地址');
      }
      let space = 'data';
      for (let k = lastStar >= 0 ? lastStar + 1 : declStart; k < nameIdx; k++) {
        if (Object.prototype.hasOwnProperty.call(spaceMap, out[k].text)) space = spaceMap[out[k].text];
      }
      const [lo, hi, rangeText] = spaceBounds[space];
      if (addr < lo || addr > hi)
        fail(
          t,
          "'_at_' address 0x" + addr.toString(16) + " out of range for '" + space + "'",
          '_at_ 地址 0x' + addr.toString(16) + ' 超出 ' + space + ' 空间范围 ' + rangeText,
        );
      out.splice(nameIdx, 0, { text: '__at(0x' + addr.toString(16) + ') ', type: 'syn', orig: t });
      const nl = keepLines(i, end - 1);
      if (nl) pushOut(nl, 'ws');
      i = end - 1;
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(attrs, w)) {
      if (!isSys) {
        if (memSpaces.has(w) && isMemKwConflict(i)) failKeyword(t, w);
        if (w === 'bit' && isBitKwConflict(i)) failKeyword(t, w);
        if (w === 'reentrant' && !isFnAttrPos()) failKeyword(t, w);
      }
      pushOut(attrs[w], w === 'reentrant' ? 'fnAttr' : 'attr', t);
      continue;
    }
    pushOut(w, 'id', t);
  }
  return out.map((x) => x.text).join('');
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
    units = [],
    unitNames = new Map();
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
    unitNames.set(tag, c);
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
    const obj = await invoke(DJas, 'sdas8051', ['-plosgffw', r, a], asm, [r], '', unitNames);
    if (soft && /^_main:\s*$/m.test(asm[a]) && !/^_djisp_isr:\s*$/m.test(asm[a]))
      throw Error('软复位需要标准 main(void) 函数。请检查入口或改用手动模式。');
    units.push({ r, file: c, main: /^_main:\s*$/m.test(asm[a]) });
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
  const logBeforeLink = log.length;
  let linked;
  try {
    linked = await invoke(DJld, 'sdld', ['-nf', 'main.lk'], rels, ['main.ihx', 'main.mem'], '', unitNames);
  } catch (err) {
    for (const line of log.slice(logBeforeLink)) {
      const dm = line.match(/Multiple definition of (\S+)/);
      if (dm) {
        const sym = dm[1],
          re = new RegExp('^S\\s+' + sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s+Def', 'm');
        const owners = units.filter((u) => re.test(rels[u.r])).map((u) => u.file);
        if (owners.length)
          info(
            'Multiple definition of ' +
              sym +
              ' in ' +
              owners.join(', ') +
              ' (符号 ' +
              sym +
              ' 在以下源文件中重复定义：' +
              owners.join('、') +
              ')',
          );
      }
    }
    throw err;
  }
  const result = linked['main.ihx'];
  if (!result.includes(':00000001FF')) throw Error('没有产生完整的 Intel HEX');
  if (/ERROR|overflow|Could not get/i.test(linked['main.mem']))
    throw Error('链接内存布局异常\n' + rewriteUnits(linked['main.mem'], unitNames));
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
