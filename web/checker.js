// SPDX-License-Identifier: GPL-3.0-or-later
// Lightweight offline C51 static checker for real-time background diagnostics.
// Strictly avoids false positives on valid C51 syntax (dev.5), comments, macros & strings.
import { BUILTIN_HEADERS, halfwidthFor, headerForSymbol } from './diagnostics.js';

const BUILTIN_SET = new Set(BUILTIN_HEADERS.map((h) => h.toLowerCase()));

// Symbols provided by built-in SDK headers (so #include <reg52.h> etc. never trigger false "undeclared").
const STD_HEADER_SYMS = {
  'reg51.h': [
    'P0', 'P1', 'P2', 'P3', 'SP', 'DPL', 'DPH', 'PCON', 'TCON', 'TMOD', 'TL0', 'TL1', 'TH0', 'TH1',
    'SCON', 'SBUF', 'IE', 'IP', 'PSW', 'ACC', 'B',
    'CY', 'AC', 'F0', 'RS1', 'RS0', 'OV', 'P',
    'TF1', 'TR1', 'TF0', 'TR0', 'IE1', 'IT1', 'IE0', 'IT0',
    'SM0', 'SM1', 'SM2', 'REN', 'TB8', 'RB8', 'TI', 'RI',
    'EA', 'ES', 'ET1', 'EX1', 'ET0', 'EX0',
    'PT1', 'PX1', 'PT0', 'PX0', 'PS',
    'RXD', 'TXD', 'INT0', 'INT1', 'T0', 'T1', 'WR', 'RD',
  ],
  'reg52.h': [
    'T2CON', 'T2MOD', 'RCAP2L', 'RCAP2H', 'TL2', 'TH2',
    'TF2', 'EXF2', 'RCLK', 'TCLK', 'EXEN2', 'TR2', 'C_T2', 'CP_RL2',
    'ET2', 'PT2', 'T2', 'T2EX',
  ],
  '8051.h': [
    'P0', 'P1', 'P2', 'P3', 'SP', 'DPL', 'DPH', 'PCON', 'TCON', 'TMOD', 'TL0', 'TL1', 'TH0', 'TH1',
    'SCON', 'SBUF', 'IE', 'IP', 'PSW', 'ACC', 'B', 'DPTR', 'SCON0', 'SBUF0',
    'CY', 'AC', 'F0', 'RS1', 'RS0', 'OV', 'F1', 'P',
    'TF1', 'TR1', 'TF0', 'TR0', 'IE1', 'IT1', 'IE0', 'IT0',
    'SM0', 'SM1', 'SM2', 'REN', 'TB8', 'RB8', 'TI', 'RI',
    'EA', 'ES', 'ET1', 'EX1', 'ET0', 'EX0',
    'PT1', 'PX1', 'PT0', 'PX0', 'PS',
    'RXD', 'TXD', 'INT0', 'INT1', 'T0', 'T1', 'WR', 'RD',
    ...['P0', 'P1', 'P2', 'P3'].flatMap((p) => Array.from({ length: 8 }, (_, i) => `${p}_${i}`)),
  ],
  '8052.h': [
    'T2CON', 'T2MOD', 'RCAP2L', 'RCAP2H', 'TL2', 'TH2',
    'TF2', 'EXF2', 'RCLK', 'TCLK', 'EXEN2', 'TR2', 'C_T2', 'CP_RL2',
    'ET2', 'PT2', 'T2', 'T2EX',
  ],
  'intrins.h': ['_nop_', '_crol_', '_cror_', '_irol_', '_iror_', '_lrol_', '_lror_', '_testbit_'],
  'absacc.h': [
    'CBYTE', 'DBYTE', 'PBYTE', 'XBYTE', 'CWORD', 'DWORD', 'PWORD', 'XWORD',
    'CVAR', 'DVAR', 'PVAR', 'XVAR', 'CARRAY', 'DARRAY', 'PARRAY', 'XARRAY',
  ],
  'stdint.h': [
    'int8_t', 'uint8_t', 'int16_t', 'uint16_t', 'int32_t', 'uint32_t',
    'int_least8_t', 'uint_least8_t', 'int_least16_t', 'uint_least16_t',
    'int_least32_t', 'uint_least32_t', 'int_fast8_t', 'uint_fast8_t',
    'int_fast16_t', 'uint_fast16_t', 'int_fast32_t', 'uint_fast32_t',
    'intptr_t', 'uintptr_t', 'intmax_t', 'uintmax_t',
    'INT8_MAX', 'INT8_MIN', 'UINT8_MAX', 'INT16_MAX', 'INT16_MIN', 'UINT16_MAX',
    'INT32_MAX', 'INT32_MIN', 'UINT32_MAX',
  ],
  'stdbool.h': ['bool', 'true', 'false'],
  'stddef.h': ['size_t', 'ptrdiff_t', 'NULL', 'offsetof'],
  'limits.h': ['CHAR_BIT', 'SCHAR_MIN', 'SCHAR_MAX', 'UCHAR_MAX', 'INT_MIN', 'INT_MAX', 'UINT_MAX', 'LONG_MIN', 'LONG_MAX', 'ULONG_MAX'],
  'string.h': ['strlen', 'strcpy', 'strncpy', 'strcmp', 'strncmp', 'strcat', 'strncat', 'strchr', 'strstr', 'memcpy', 'memmove', 'memset', 'memcmp', 'NULL', 'size_t'],
  'stdlib.h': ['abs', 'labs', 'atoi', 'atol', 'strtol', 'strtoul', 'rand', 'srand', 'malloc', 'free', 'calloc', 'realloc', 'qsort', 'bsearch', 'NULL', 'size_t'],
  'math.h': ['sinf', 'cosf', 'tanf', 'sqrtf', 'fabsf', 'floorf', 'ceilf', 'powf', 'logf', 'expf', 'sin', 'cos', 'tan', 'sqrt', 'fabs', 'floor', 'ceil', 'pow', 'log', 'exp'],
  'ctype.h': ['isalpha', 'isdigit', 'isalnum', 'isspace', 'islower', 'isupper', 'isxdigit', 'tolower', 'toupper'],
};
STD_HEADER_SYMS['reg52.h'] = [...STD_HEADER_SYMS['reg51.h'], ...STD_HEADER_SYMS['reg52.h']];
STD_HEADER_SYMS['8052.h'] = [...STD_HEADER_SYMS['8051.h'], ...STD_HEADER_SYMS['8052.h']];

const BUILTIN_FN_ARITY = {
  _nop_: [0, 0],
  _crol_: [2, 2],
  _cror_: [2, 2],
  _irol_: [2, 2],
  _iror_: [2, 2],
  _lrol_: [2, 2],
  _lror_: [2, 2],
  _testbit_: [1, 1],
};

const C_KEYWORDS = new Set([
  'auto', 'break', 'case', 'char', 'const', 'continue', 'default', 'do', 'double',
  'else', 'enum', 'extern', 'float', 'for', 'goto', 'if', 'inline', 'int', 'long',
  'register', 'restrict', 'return', 'short', 'signed', 'sizeof', 'static', 'struct',
  'switch', 'typedef', 'union', 'unsigned', 'void', 'volatile', 'while',
  '_Bool', '_Static_assert', '_Alignas', '_Alignof', '_Generic', '_Noreturn',
  // C51 & SDCC extensions
  'sbit', 'sfr', 'sfr16', 'bit', 'code', 'data', 'idata', 'pdata', 'xdata', 'bdata',
  'interrupt', 'using', 'reentrant', 'small', 'compact', 'large', 'far', 'alien', '_at_',
  '__sbit', '__sfr', '__sfr16', '__bit', '__code', '__data', '__idata', '__pdata', '__xdata',
  '__interrupt', '__using', '__reentrant', '__at', '__asm', '__endasm', '__critical',
  '__near', '__far', '__banked', '__naked', '__shadowregs', '__wparam', '__typeof',
  '__SDCC', '__SDCC_mcs51', 'NULL', 'main',
]);

const TYPE_WORDS = new Set([
  'void', 'char', 'short', 'int', 'long', 'signed', 'unsigned', 'float', 'double',
  'bool', '_Bool', 'struct', 'union', 'enum', 'bit', '__bit', 'sbit', 'sfr', 'sfr16',
  'const', 'volatile', 'static', 'extern', 'register', 'auto', 'inline', 'restrict',
  'code', 'data', 'idata', 'pdata', 'xdata', 'bdata',
  '__code', '__data', '__idata', '__pdata', '__xdata', '__sbit', '__sfr', '__sfr16',
  'int8_t', 'uint8_t', 'int16_t', 'uint16_t', 'int32_t', 'uint32_t', 'size_t', 'ptrdiff_t',
  'u8', 'u16', 'u32', 's8', 's16', 's32',
]);

const NO_SEMI_END_KEYWORDS = new Set(['if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default']);
const STMT_START_KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'do', 'switch', 'return', 'break', 'continue', 'goto',
  'sbit', 'sfr', 'sfr16', 'typedef', 'struct', 'union', 'enum',
  'void', 'char', 'short', 'int', 'long', 'signed', 'unsigned', 'float', 'double',
  'static', 'extern', 'const', 'volatile', 'bit', '__bit', 'uint8_t', 'uint16_t', 'uint32_t',
  'int8_t', 'int16_t', 'int32_t', 'bool',
]);

const MULTI_OPS = /^(?:<<=|>>=|->|\+\+|--|<<|>>|<=|>=|==|!=|&&|\|\||[+\-*/%&|^]=|\.\.\.)/;

function isIdentStart(ch) {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_';
}

function isIdentChar(ch) {
  return isIdentStart(ch) || (ch >= '0' && ch <= '9');
}

function makeLineStarts(src) {
  const starts = [0];
  for (let i = 0; i < src.length; i++) {
    if (src[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function posToLineCol(starts, pos) {
  let lo = 0,
    hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= pos) lo = mid + 1;
    else hi = mid - 1;
  }
  const lineIdx = Math.max(0, hi);
  return { line: lineIdx + 1, col: pos - starts[lineIdx] + 1 };
}

// Single-pass C51 lexer preserving line/col, ignoring comments/strings for semantic checks
// while still reporting unclosed comments, unclosed quotes, and fullwidth punctuation.
function lex(src, file, fullFile, diags, checkSyntax = true) {
  const toks = [];
  const starts = makeLineStarts(src);
  const n = src.length;
  let i = 0;
  let atLineStart = true;

  const push = (severity, line, col, endCol, zh, hint, code, en = '', fix = null) => {
    if (!checkSyntax) return;
    diags.push({
      source: 'lint',
      severity,
      file,
      fullFile,
      line,
      col,
      endCol: endCol || col + 1,
      raw: en || zh,
      en,
      zh,
      hint,
      code,
      known: true,
      fix,
    });
  };

  while (i < n) {
    const ch = src[i];
    if (ch === '\r') {
      i++;
      continue;
    }
    if (ch === '\n') {
      atLineStart = true;
      i++;
      continue;
    }
    if (ch === ' ' || ch === '\t') {
      i++;
      continue;
    }
    // Single-line comment
    if (ch === '/' && src[i + 1] === '/') {
      i += 2;
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    // Block comment
    if (ch === '/' && src[i + 1] === '*') {
      const lc = posToLineCol(starts, i);
      const end = src.indexOf('*/', i + 2);
      if (end < 0) {
        push('error', lc.line, lc.col, lc.col + 2, '块注释 /* ... */ 未闭合', '请在注释末尾补上 */。', 'LINT_UNCLOSED_COMMENT', 'unterminated comment');
        break;
      }
      i = end + 2;
      continue;
    }
    // Preprocessor directive (handles backslash line continuation)
    if (atLineStart && ch === '#') {
      const start = i;
      while (i < n) {
        if (src[i] === '\n') break;
        if (src[i] === '\\' && (src[i + 1] === '\n' || (src[i + 1] === '\r' && src[i + 2] === '\n'))) {
          i += src[i + 1] === '\r' ? 3 : 2;
          continue;
        }
        i++;
      }
      const lc = posToLineCol(starts, start);
      toks.push({ type: 'pp', value: src.slice(start, i), line: lc.line, col: lc.col, start, end: i });
      atLineStart = false;
      continue;
    }
    atLineStart = false;
    // String or char literal
    if (ch === '"' || ch === "'") {
      const start = i;
      const lc = posToLineCol(starts, start);
      i++;
      let closed = false;
      while (i < n) {
        const c = src[i];
        if (c === '\\' && i + 1 < n) {
          i += 2;
          continue;
        }
        if (c === ch) {
          closed = true;
          i++;
          break;
        }
        if (c === '\n') break;
        i++;
      }
      if (!closed) {
        push(
          'error',
          lc.line,
          lc.col,
          lc.col + 1,
          ch === '"' ? '字符串双引号 " 未闭合' : "字符单引号 ' 未闭合",
          `请在当前行补上闭合的 ${ch}，或检查是否混用了中文引号。`,
          'LINT_UNCLOSED_QUOTE',
          `missing terminating ${ch} character`,
        );
      }
      toks.push({ type: ch === '"' ? 'str' : 'chr', value: src.slice(start, i), line: lc.line, col: lc.col, start, end: i });
      continue;
    }
    // Fullwidth punctuation outside comments & strings
    const hw = halfwidthFor(ch);
    if (hw) {
      const lc = posToLineCol(starts, i);
      push(
        'error',
        lc.line,
        lc.col,
        lc.col + 1,
        `检测到中文全角符号「${ch}」`,
        `C51 语法必须使用英文半角符号「${hw}」。`,
        'LINT_FULLWIDTH',
        `stray fullwidth character '${ch}'`,
        {
          id: 'halfwidth',
          label: `转为半角 ${hw}`,
          fromLine: lc.line,
          fromCol: lc.col,
          toLine: lc.line,
          toCol: lc.col + 1,
          insert: hw,
        },
      );
      i++;
      continue;
    }
    // Identifier
    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < n && isIdentChar(src[i])) i++;
      const lc = posToLineCol(starts, start);
      toks.push({ type: 'id', value: src.slice(start, i), line: lc.line, col: lc.col, start, end: i });
      continue;
    }
    // Number
    if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < n && src[i + 1] >= '0' && src[i + 1] <= '9')) {
      const nm = src.slice(i).match(/^(?:0[xX][0-9a-fA-F]+[uUlL]*|0[bB][01]+[uUlL]*|\d+(?:\.\d*)?(?:[eE][+-]?\d+)?[fFlLuU]*|\.\d+(?:[eE][+-]?\d+)?[fFlL]*)/);
      const val = nm ? nm[0] : ch;
      const lc = posToLineCol(starts, i);
      toks.push({ type: 'num', value: val, line: lc.line, col: lc.col, start: i, end: i + val.length });
      i += val.length;
      continue;
    }
    // Operator / punctuation
    const om = src.slice(i).match(MULTI_OPS);
    const val = om ? om[0] : ch;
    const lc = posToLineCol(starts, i);
    toks.push({ type: 'op', value: val, line: lc.line, col: lc.col, start: i, end: i + val.length });
    i += val.length;
  }
  return { toks, starts };
}

function resolveInclude(curFile, rawPath, allFiles) {
  const clean = rawPath.replace(/\\/g, '/').toLowerCase();
  const base = clean.split('/').pop();
  const parts = curFile.toLowerCase().split('/').slice(0, -1);
  for (const seg of clean.split('/')) {
    if (seg === '..') {
      if (!parts.length) return { kind: 'outside' };
      parts.pop();
    } else if (seg && seg !== '.') parts.push(seg);
  }
  const byRel = allFiles.find((f) => f.toLowerCase() === parts.join('/') || f.toLowerCase() === clean);
  if (byRel) return { kind: 'local', file: byRel };
  const byBase = allFiles.filter((f) => f.toLowerCase().endsWith('/' + base) || f.toLowerCase() === base);
  if (byBase.length === 1) return { kind: 'local', file: byBase[0] };
  if (byBase.length > 1) return { kind: 'ambiguous', matches: byBase };
  const mapped = base === 'intrinsic.h' ? 'intrins.h' : base;
  if (BUILTIN_SET.has(mapped)) return { kind: 'builtin', file: mapped };
  return { kind: 'missing', path: rawPath };
}

function parseParamList(slice) {
  const s = slice.map((t) => t.value).join(' ').trim();
  if (!s || s === 'void') return { min: 0, max: 0, params: [], variadic: false };
  const parts = [];
  let depth = 0,
    cur = [];
  for (const t of slice) {
    if (t.type === 'op' && (t.value === '(' || t.value === '[')) depth++;
    else if (t.type === 'op' && (t.value === ')' || t.value === ']')) depth--;
    else if (depth === 0 && t.type === 'op' && t.value === ',') {
      parts.push(cur);
      cur = [];
      continue;
    }
    cur.push(t);
  }
  if (cur.length) parts.push(cur);
  let variadic = false;
  const params = [];
  for (const p of parts) {
    if (p.some((t) => t.value === '...')) {
      variadic = true;
      continue;
    }
    const isPtr = p.some((t) => t.value === '*' || t.value === '[');
    const isFloat = p.some((t) => t.value === 'float' || t.value === 'double');
    params.push({ isPtr, isFloat, raw: p.map((t) => t.value).join(' ') });
  }
  return {
    min: params.length,
    max: variadic ? Infinity : params.length,
    params,
    variadic,
  };
}

// Resolve simple local macros only. Keep both arms of unknown conditions for
// symbol lookup, but never infer a duplicate across different possible builds.
function conditionalTokens(tokens) {
  const macros = new Map(), stack = [], branch = new Map();
  let active = true, arm = 0;
  function condition(expr) {
    const defined = expr.match(/^(!?)\s*defined\s*(?:\(\s*(\w+)\s*\)|(\w+))$/);
    if (defined) {
      const name = defined[2] || defined[3];
      if (macros.has(name)) return (macros.get(name) !== null) !== !!defined[1];
    }
    const neg = expr.startsWith('!');
    let value = neg ? expr.slice(1).trim() : expr;
    for (let i = 0; i < 16; i++) {
      if (/^\([^()]*\)$/.test(value)) value = value.slice(1, -1).trim();
      if (!macros.has(value)) break;
      value = macros.get(value) ?? '0';
    }
    if (/^(?:0x[\da-f]+|\d+)[ul]*$/i.test(value))
      return !!Number(value.replace(/[ul]+$/i, '')) !== neg;
    return undefined;
  }
  const toks = tokens.filter((t) => {
    if (t.type !== 'pp') {
      if (active && arm) branch.set(t.line, arm);
      return active;
    }
    const [, op, arg] = t.value.replace(/\\\r?\n|\/\*.*?\*\/|\/\/.*$/g, ' ').trim()
      .match(/^#\s*(\w+)\s*(.*)$/) || [];
    if (op === 'endif') {
      const parent = stack.pop();
      if (parent) ({ active, arm } = parent);
      return false;
    }
    if (op === 'if' || op === 'ifdef' || op === 'ifndef')
      stack.push({ active, arm, taken: false, unknown: false });
    if (stack.length && ['if', 'ifdef', 'ifndef', 'elif', 'else'].includes(op)) {
      const top = stack[stack.length - 1];
      const expr = op === 'ifdef' ? 'defined ' + arg : op === 'ifndef' ? '!defined ' + arg : arg;
      const test = op === 'else' ? true : condition(expr);
      active = top.active && !top.taken && test !== false;
      if (test === undefined) top.unknown = true;
      if (test === true) top.taken = true;
      arm = top.unknown ? t.line : top.arm;
      return false;
    }
    if (!active) return false;
    if (op === 'define' || op === 'undef') {
      const name = arg.match(/^\w+/)?.[0];
      if (name && arm) macros.delete(name);
      else if (name) macros.set(name, op === 'undef' ? null : arg.slice(name.length).trim());
    }
    return true;
  });
  return { toks, branch };
}

function extractSymbols(toks, file, branch) {
  const macros = new Map();
  const funcs = new Map(); // name -> { min, max, params, isDef, isStatic, line, col, file }
  const globals = new Map(); // name -> { kind, line, col, file, isExtern, isStatic }
  const dupGlobals = [];
  const typedefs = new Set();
  const includes = [];
  const pragmas = [];
  const definitions = new Map();
  const recordGlobal = (name, entry) => {
    entry.arm = branch.get(entry.line);
    const known = globals.get(name);
    if (!known || (!entry.isExtern && (known.isExtern || !entry.arm))) globals.set(name, entry);
    if (entry.isExtern) return;
    const key = (entry.arm || 0) + ':' + name;
    const prev = definitions.get(key);
    if (prev) dupGlobals.push({ name, prev, dup: entry });
    else definitions.set(key, entry);
  };

  for (const t of toks) {
    if (t.type !== 'pp') continue;
    const inc = t.value.match(/^\s*#\s*include\s*([<"])([^>"]+)[">]/);
    if (inc) includes.push({ path: inc[2], line: t.line, col: t.col, system: inc[1] === '<' });
    const def = t.value.match(/^\s*#\s*define\s+([A-Za-z_]\w*)(\([^)]*\))?/);
    if (def) {
      let arity = null;
      if (def[2]) {
        const inner = def[2].slice(1, -1).trim();
        arity = !inner ? [0, 0] : inner.includes('...') ? [0, Infinity] : [inner.split(',').length, inner.split(',').length];
      }
      macros.set(def[1], { line: t.line, col: t.col, file, arity });
    }
    const pr = t.value.match(/^\s*#\s*pragma\s+([A-Za-z_]\w*)/i);
    if (pr) pragmas.push({ dir: pr[1].toLowerCase(), raw: pr[1], line: t.line, col: t.col });
  }

  const code = toks.filter((t) => t.type !== 'pp');
  let depth = 0;
  let i = 0;

  while (i < code.length) {
    const t = code[i];
    if (t.type === 'op' && t.value === '{') {
      depth++;
      i++;
      continue;
    }
    if (t.type === 'op' && t.value === '}') {
      depth = Math.max(0, depth - 1);
      i++;
      continue;
    }
    if (depth !== 0) {
      i++;
      continue;
    }
    // Top-level typedef alias collection
    if (t.type === 'id' && t.value === 'typedef') {
      let j = i + 1,
        bd = 0;
      while (j < code.length && !(bd === 0 && code[j].value === ';')) {
        if (code[j].value === '{' || code[j].value === '(') bd++;
        else if (code[j].value === '}' || code[j].value === ')') bd--;
        j++;
      }
      const before = code[j - 1];
      if (before?.type === 'id') typedefs.add(before.value);
      i = j + 1;
      continue;
    }
    // Top-level sbit / sfr / sfr16 (supports multiline and comma-separated!)
    if (t.type === 'id' && (t.value === 'sbit' || t.value === 'sfr' || t.value === 'sfr16')) {
      const kind = t.value;
      let j = i + 1;
      while (j < code.length && code[j].value !== ';' && code[j].value !== '{' && code[j].value !== '}') j++;
      let k = i + 1;
      while (k < j) {
        if (code[k].type === 'id' && (k === i + 1 || code[k - 1].value === ',')) {
          const nm = code[k];
          recordGlobal(nm.value, { kind, line: nm.line, col: nm.col, file, isExtern: false, isStatic: false });
        }
        k++;
      }
      i = j + 1;
      continue;
    }
    // Top-level struct/union/enum tags & enumerators (including anonymous enum)
    if (t.type === 'id' && (t.value === 'struct' || t.value === 'union' || t.value === 'enum')) {
      const next = code[i + 1];
      if (next?.type === 'id') typedefs.add(next.value);
      if (t.value === 'enum') {
        const bIdx = next?.type === 'id' ? i + 2 : i + 1;
        if (code[bIdx]?.value === '{') {
          let k = bIdx + 1;
          while (k < code.length && code[k].value !== '}') {
            if (code[k].type === 'id' && (code[k - 1].value === '{' || code[k - 1].value === ',')) {
              macros.set(code[k].value, { line: code[k].line, col: code[k].col, file, arity: null });
            }
            k++;
          }
          i = k + 1;
          continue;
        }
      }
    }
    // Top-level declaration or function definition/prototype
    if (t.type === 'id' && (TYPE_WORDS.has(t.value) || typedefs.has(t.value))) {
      let isStatic = false,
        isExtern = false,
        j = i;
      while (j < code.length && (code[j].type === 'id' || code[j].value === '*')) {
        if (code[j].value === 'static') isStatic = true;
        if (code[j].value === 'extern') isExtern = true;
        if (code[j].value === 'struct' || code[j].value === 'union' || code[j].value === 'enum') {
          j++;
          if (code[j]?.type === 'id') j++;
          if (code[j]?.value === '{') {
            let bd = 1;
            j++;
            while (j < code.length && bd > 0) {
              if (code[j].value === '{') bd++;
              else if (code[j].value === '}') bd--;
              j++;
            }
          }
          continue;
        }
        j++;
        if (code[j]?.value === '(') break;
        if (code[j]?.value === '=' || code[j]?.value === ';' || code[j]?.value === ',' || code[j]?.value === '[' || code[j]?.value === '_at_') break;
      }
      const nameTok = code[j - 1];
      if (nameTok?.type === 'id' && !C_KEYWORDS.has(nameTok.value) && code[j]?.value === '(') {
        // Function prototype or definition
        let pd = 1,
          pEnd = j + 1;
        while (pEnd < code.length && pd > 0) {
          if (code[pEnd].value === '(') pd++;
          else if (code[pEnd].value === ')') pd--;
          pEnd++;
        }
        let after = pEnd;
        // Skip C51 qualifiers after ')' (interrupt, using, reentrant, small, compact, large)
        while (after < code.length && code[after].type === 'id' && /^(?:interrupt|using|reentrant|small|compact|large)$/.test(code[after].value)) {
          after++;
          if (code[after]?.value === '(') {
            let d = 1;
            after++;
            while (after < code.length && d > 0) {
              if (code[after].value === '(') d++;
              else if (code[after].value === ')') d--;
              after++;
            }
          } else if (code[after]?.type === 'num' || code[after]?.type === 'id') {
            if (!/^(?:interrupt|using|reentrant|small|compact|large)$/.test(code[after].value)) after++;
          }
        }
        const term = code[after]?.value;
        if (term === '{' || term === ';') {
          const info = parseParamList(code.slice(j + 1, pEnd - 1));
          const isDef = term === '{';
          if (!funcs.has(nameTok.value)) funcs.set(nameTok.value, []);
          funcs.get(nameTok.value).push({
            ...info,
            isDef,
            arm: branch.get(nameTok.line),
            isStatic,
            isExtern,
            line: nameTok.line,
            col: nameTok.col,
            file,
          });
          i = after;
          continue;
        }
      } else if (nameTok?.type === 'id' && !TYPE_WORDS.has(nameTok.value) && !C_KEYWORDS.has(nameTok.value)) {
        // Global variable(s)
        let k = i;
        while (k < code.length && code[k].value !== ';') {
          if (code[k].value === '{') {
            let bd = 1;
            k++;
            while (k < code.length && bd > 0) {
              if (code[k].value === '{') bd++;
              else if (code[k].value === '}') bd--;
              k++;
            }
            continue;
          }
          k++;
        }
        // Record nameTok and any comma-separated sibling names at depth 0
        let first = j - 1;
        let bd = 0,
          expectName = false;
        recordGlobal(code[first].value, { kind: 'var', line: code[first].line, col: code[first].col, file, isExtern, isStatic });
        for (let q = j; q < k; q++) {
          const v = code[q].value;
          if (v === '(' || v === '[' || v === '{') bd++;
          else if (v === ')' || v === ']' || v === '}') bd = Math.max(0, bd - 1);
          else if (bd === 0 && v === ',') expectName = true;
          else if (expectName && code[q].type === 'id' && !TYPE_WORDS.has(v) && !C_KEYWORDS.has(v)) {
            recordGlobal(v, { kind: 'var', line: code[q].line, col: code[q].col, file, isExtern, isStatic });
            expectName = false;
          } else if (expectName && v !== '*' && v !== 'const' && v !== 'volatile') {
            expectName = false;
          }
        }
        i = k + 1;
        continue;
      }
    }
    i++;
  }
  return { macros, funcs, globals, dupGlobals, typedefs, includes, pragmas };
}

function collectLocals(code, allTypes) {
  const locals = new Map(); // pos -> Set of names declared before or in current function
  const localNames = new Set();
  let i = 0,
    brace = 0;
  const scopeStack = [];
  let pendingParams = null;

  const currentScope = () => (scopeStack.length ? scopeStack[scopeStack.length - 1] : null);

  while (i < code.length) {
    const t = code[i];
    if (t.type === 'op' && t.value === '{') {
      brace++;
      const s = new Set(pendingParams || []);
      pendingParams = null;
      scopeStack.push(s);
      i++;
      continue;
    }
    if (t.type === 'op' && t.value === '}') {
      brace = Math.max(0, brace - 1);
      scopeStack.pop();
      i++;
      continue;
    }
    // Capture function parameter names right before '{'
    if (brace === 0 && t.type === 'op' && t.value === '(' && i > 0 && code[i - 1].type === 'id' && !C_KEYWORDS.has(code[i - 1].value)) {
      let pd = 1,
        pEnd = i + 1;
      while (pEnd < code.length && pd > 0) {
        if (code[pEnd].value === '(') pd++;
        else if (code[pEnd].value === ')') pd--;
        pEnd++;
      }
      const pSet = new Set();
      let cur = [];
      let d = 0;
      for (let q = i + 1; q < pEnd - 1; q++) {
        const qt = code[q];
        if (qt.value === '(' || qt.value === '[') d++;
        else if (qt.value === ')' || qt.value === ']') d--;
        if (d === 0 && qt.value === ',') {
          for (let r = cur.length - 1; r >= 0; r--) {
            if (cur[r].type === 'id' && !TYPE_WORDS.has(cur[r].value) && !allTypes.has(cur[r].value)) {
              pSet.add(cur[r].value);
              localNames.add(cur[r].value);
              break;
            }
          }
          cur = [];
        } else {
          cur.push(qt);
        }
      }
      for (let r = cur.length - 1; r >= 0; r--) {
        if (cur[r].type === 'id' && !TYPE_WORDS.has(cur[r].value) && !allTypes.has(cur[r].value)) {
          pSet.add(cur[r].value);
          localNames.add(cur[r].value);
          break;
        }
      }
      pendingParams = pSet;
      i = pEnd;
      continue;
    }
    // Inside function body: collect local declarations
    if (brace > 0 && t.type === 'id' && (TYPE_WORDS.has(t.value) || allTypes.has(t.value))) {
      const sc = currentScope();
      let j = i + 1;
      while (j < code.length && code[j].type === 'id' && (TYPE_WORDS.has(code[j].value) || allTypes.has(code[j].value))) j++;
      // Handle pointers and multiple declarators separated by ','
      let bd = 0,
        expect = true;
      while (j < code.length && code[j].value !== ';') {
        const jt = code[j];
        if (jt.value === '(' || jt.value === '[' || jt.value === '{') bd++;
        else if (jt.value === ')' || jt.value === ']' || jt.value === '}') {
          if (bd === 0) break;
          bd--;
        } else if (bd === 0 && jt.value === ',') {
          expect = true;
        } else if (bd === 0 && jt.value === '=') {
          expect = false;
        } else if (expect && bd === 0 && jt.type === 'id' && !C_KEYWORDS.has(jt.value) && !allTypes.has(jt.value)) {
          sc?.add(jt.value);
          localNames.add(jt.value);
          expect = false;
        }
        j++;
      }
    }
    i++;
  }
  return { localNames, locals };
}

function checkBalancedBrackets(code, file, fullFile, diags) {
  const pairs = { '(': ')', '[': ']', '{': '}' };
  const closeToOpen = { ')': '(', ']': '[', '}': '{' };
  const stack = [];
  for (const t of code) {
    if (t.type !== 'op') continue;
    if (pairs[t.value]) stack.push(t);
    else if (closeToOpen[t.value]) {
      const top = stack[stack.length - 1];
      if (!top) {
        diags.push({
          source: 'lint',
          severity: 'error',
          file,
          fullFile,
          line: t.line,
          col: t.col,
          endCol: t.col + 1,
          raw: `unmatched '${t.value}'`,
          en: `unmatched '${t.value}'`,
          zh: `多余的闭合符号「${t.value}」`,
          hint: `前面没有配对的「${closeToOpen[t.value]}」，请检查是否多删或多打了括号。`,
          code: 'LINT_UNMATCHED_CLOSE',
          known: true,
        });
      } else if (pairs[top.value] === t.value) {
        stack.pop();
      } else {
        diags.push({
          source: 'lint',
          severity: 'error',
          file,
          fullFile,
          line: t.line,
          col: t.col,
          endCol: t.col + 1,
          raw: `mismatched '${t.value}', expected '${pairs[top.value]}'`,
          en: `mismatched '${t.value}', expected '${pairs[top.value]}'`,
          zh: `括号不匹配：此处为「${t.value}」，但第 ${top.line} 行的「${top.value}」尚未闭合`,
          hint: `请将此处改为「${pairs[top.value]}」，或补齐第 ${top.line} 行的配对括号。`,
          code: 'LINT_MISMATCH_BRACKET',
          known: true,
        });
        stack.pop();
      }
    }
  }
  for (const open of stack) {
    diags.push({
      source: 'lint',
      severity: 'error',
      file,
      fullFile,
      line: open.line,
      col: open.col,
      endCol: open.col + 1,
      raw: `unclosed '${open.value}'`,
      en: `unclosed '${open.value}'`,
      zh: `符号「${open.value}」未闭合`,
      hint: `请检查并补上配对的「${pairs[open.value]}」。`,
      code: 'LINT_UNCLOSED_BRACKET',
      known: true,
    });
  }
}

function checkMissingSemicolons(code, srcLines, file, fullFile, diags, skipLines = null) {
  const EXPR_CONT = new Set([
    '=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=',
    '+', '-', '*', '/', '%', '&', '|', '^', '<<', '>>', '==', '!=', '<', '>', '<=', '>=',
    '&&', '||', '?', ':', ',', '.', '->', '(', '[', ';', '{', '}',
  ]);
  const C51_CONT = new Set(['sbit', 'sfr', 'sfr16', 'interrupt', 'using', 'reentrant', 'small', 'compact', 'large', '_at_']);

  let parenDepth = 0,
    braceDepth = 0;
  for (let i = 0; i < code.length - 1; i++) {
    const a = code[i],
      b = code[i + 1];
    if (a.type === 'op') {
      if (a.value === '(') parenDepth++;
      else if (a.value === ')') parenDepth = Math.max(0, parenDepth - 1);
      else if (a.value === '{') braceDepth++;
      else if (a.value === '}') braceDepth = Math.max(0, braceDepth - 1);
    }
    if (parenDepth > 0 || a.line === b.line) continue;
    if (skipLines?.has(a.line)) continue;
    // Only flag inside line breaks where `a` looks like the end of a complete statement.
    const aValidEnd =
      a.type === 'id' ||
      a.type === 'num' ||
      a.type === 'str' ||
      a.type === 'chr' ||
      (a.type === 'op' && (a.value === ')' || a.value === ']' || a.value === '++' || a.value === '--'));
    if (!aValidEnd) continue;
    if (a.type === 'op' && EXPR_CONT.has(a.value) && a.value !== ')' && a.value !== ']') continue;
    if (a.type === 'id' && (NO_SEMI_END_KEYWORDS.has(a.value) || C51_CONT.has(a.value) || TYPE_WORDS.has(a.value))) continue;
    // Skip C51 multiline `void isr(void)\n interrupt 1\n using 1\n { ... }`
    if (b.type === 'id' && C51_CONT.has(b.value)) continue;
    // Skip function header or control statement header followed by '{' on next line
    if (b.type === 'op' && b.value === '{') continue;
    // Skip labels `foo:` and ternary/binary continuations
    if (b.type === 'op' && EXPR_CONT.has(b.value) && b.value !== '}') continue;
    // Skip `if (cond)\n stmt;` / `for (...)\n stmt;` / `while (cond)\n stmt;`
    if (a.value === ')') {
      let back = i - 1,
        pd = 1;
      while (back >= 0 && pd > 0) {
        if (code[back].value === ')') pd++;
        else if (code[back].value === '(') pd--;
        back--;
      }
      const head = back >= 0 ? code[back] : null;
      if (head?.type === 'id' && (NO_SEMI_END_KEYWORDS.has(head.value) || head.value === 'interrupt' || head.value === 'using'))
        continue;
    }
    // Skip lines that are actually multiline sbit/sfr/sfr16/enum/struct bodies or function-like macro invocations followed by statement
    const prevLineText = srcLines[a.line - 1] || '';
    if (/\b(?:sbit|sfr|sfr16|enum|struct|union)\b/.test(prevLineText) && !/=/.test(prevLineText)) continue;
    if (prevLineText.trimEnd().endsWith('\\')) continue;
    // Skip `return`/`break`/`continue` only when `b` isn't continuing the return value
    const aStartsStmt = a.type === 'id' && (a.value === 'break' || a.value === 'continue' || a.value === 'return');
    const bStartsNew =
      (b.type === 'id' && (STMT_START_KEYWORDS.has(b.value) || (braceDepth > 0 && !C51_CONT.has(b.value)))) ||
      (b.type === 'op' && b.value === '}');
    if (!bStartsNew && !aStartsStmt) continue;
    // Avoid flagging code lines that already triggered a fullwidth error on the same line
    // or multiline declarators like `unsigned char a =\n 1;`.
    // Avoid flagging bare `foo` followed by `bar` inside top-level multiline declaration unless inside a function
    if (braceDepth === 0 && a.type === 'id' && b.type === 'id' && !bStartsNew) continue;
    if (braceDepth === 0 && b.value === '}') continue;
    // Ensure a is actually at end of code on its line (skip if inside a comment-ending line is handled by token end)
    // Check if the statement on line `a.line` actually ended right before comment
    const rawLine = prevLineText.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '').trimEnd();
    if (!rawLine || /[;{},:\\]$/.test(rawLine)) continue;
    // Guard against function definition line like `void main(void)` followed by next line without `{` only if b is not `}`
    const fixCol = rawLine.length + 1;
    diags.push({
      source: 'lint',
      severity: 'error',
      file,
      fullFile,
      line: a.line,
      col: Math.max(1, a.col),
      endCol: fixCol,
      raw: `missing ';' before '${b.value}'`,
      en: `missing ';' before '${b.value}'`,
      zh: `第 ${a.line} 行语句末尾可能缺少分号 ;`,
      hint: `在「${b.value}」之前语句未结束，请确认是否漏写了英文分号 ;。`,
      code: 'LINT_MISSING_SEMI',
      known: true,
      fix: {
        id: 'semi',
        label: '补分号 ;',
        fromLine: a.line,
        fromCol: fixCol,
        toLine: a.line,
        toCol: fixCol,
        insert: ';',
      },
    });
  }
}

function checkCompatBoundaries(toks, pragmas, file, fullFile, diags) {
  for (const p of pragmas) {
    if (p.dir === 'asm' || p.dir === 'endasm' || p.dir === 'src') {
      diags.push({
        source: 'lint',
        severity: 'error',
        file,
        fullFile,
        line: p.line,
        col: p.col,
        endCol: p.col + p.raw.length + 8,
        raw: `unsupported Keil C51 '#pragma ${p.raw}' inline assembly`,
        en: `unsupported Keil C51 '#pragma ${p.raw}' inline assembly`,
        zh: `不支持 Keil 内联汇编 #pragma ${p.raw}`,
        hint: '请改用 C 语句、intrins.h 的 _nop_()，或切换到 SDCC 原生模式使用 __asm/__endasm。',
        code: 'LINT_PRAGMA_ASM',
        known: true,
      });
    } else if (p.dir === 'compact' || p.dir === 'large') {
      diags.push({
        source: 'lint',
        severity: 'error',
        file,
        fullFile,
        line: p.line,
        col: p.col,
        endCol: p.col + p.raw.length + 8,
        raw: `unsupported Keil C51 '#pragma ${p.raw}' memory model`,
        en: `unsupported Keil C51 '#pragma ${p.raw}' memory model`,
        zh: `不支持非 small 存储模型 #pragma ${p.raw}`,
        hint: '当前离线编译器仅支持 small 模型，大数组请改用 xdata/pdata 显式修饰。',
        code: 'LINT_PRAGMA_MODEL',
        known: true,
      });
    }
  }
  const code = toks.filter((t) => t.type !== 'pp');
  for (let i = 0; i < code.length; i++) {
    const t = code[i];
    if (t.type !== 'id') continue;
    // Check `interrupt N` / `using N` range
    if (t.value === 'interrupt' || t.value === 'using') {
      const n = code[i + 1]?.value === '(' ? code[i + 2] : code[i + 1];
      if (n?.type === 'num') {
        const val = /^0x/i.test(n.value) ? parseInt(n.value, 16) : parseInt(n.value, 10);
        if (t.value === 'using' && (val < 0 || val > 3)) {
          diags.push({
            source: 'lint',
            severity: 'error',
            file,
            fullFile,
            line: n.line,
            col: n.col,
            endCol: n.col + n.value.length,
            raw: `invalid 'using' register bank ${val}`,
            en: `invalid 'using' register bank ${val}`,
            zh: `using 寄存器组编号 ${val} 超出范围（仅支持 0-3）`,
            hint: '请将 using 后的编号改为 0、1、2 或 3。',
            code: 'LINT_USING_RANGE',
            known: true,
          });
        } else if (t.value === 'interrupt' && (val < 0 || val > 31)) {
          diags.push({
            source: 'lint',
            severity: 'error',
            file,
            fullFile,
            line: n.line,
            col: n.col,
            endCol: n.col + n.value.length,
            raw: `invalid 'interrupt' vector ${val}`,
            en: `invalid 'interrupt' vector ${val}`,
            zh: `interrupt 中断号 ${val} 超出范围（仅支持 0-31）`,
            hint: 'STC89/8051 常用中断号为 0(INT0)、1(T0)、2(INT1)、3(T1)、4(UART)、5(T2)。',
            code: 'LINT_ISR_RANGE',
            known: true,
          });
        }
      }
    }
    // Check `sbit X = P2^8` bit index > 7
    if (t.value === 'sbit') {
      let j = i + 1;
      while (j < code.length && code[j].value !== ';') {
        if (code[j].value === '^' && code[j + 1]?.type === 'num') {
          const bit = parseInt(code[j + 1].value, 10);
          if (bit > 7 || bit < 0) {
            diags.push({
              source: 'lint',
              severity: 'error',
              file,
              fullFile,
              line: code[j + 1].line,
              col: code[j + 1].col,
              endCol: code[j + 1].col + code[j + 1].value.length,
              raw: `invalid bit address offset ${bit}`,
              en: `invalid bit address offset ${bit}`,
              zh: `sbit 位号 ${bit} 超出 0-7 范围`,
              hint: '8051 每个可位寻址寄存器只有 8 位，位偏移需在 0 至 7 之间。',
              code: 'LINT_SBIT_RANGE',
              known: true,
            });
          }
        }
        j++;
      }
    }
    // Check unsupported bdata / far / alien / sfr32
    if (t.value === 'bdata') {
      diags.push({
        source: 'lint',
        severity: 'error',
        file,
        fullFile,
        line: t.line,
        col: t.col,
        endCol: t.col + 5,
        raw: "unsupported Keil C51 'bdata' memory space",
        en: "unsupported Keil C51 'bdata' memory space",
        zh: '不支持 bdata 位寻址区',
        hint: '请改用 bit 变量或明确的 sbit 位地址。',
        code: 'LINT_BDATA',
        known: true,
      });
    }
    if (t.value === 'sfr32' && code[i + 1]?.type === 'id' && code[i + 2]?.value === '=') {
      diags.push({
        source: 'lint',
        severity: 'error',
        file,
        fullFile,
        line: t.line,
        col: t.col,
        endCol: t.col + 5,
        raw: "unsupported 'sfr32' declaration",
        en: "unsupported 'sfr32' declaration",
        zh: '不支持 sfr32 声明',
        hint: 'STC89/8051 仅支持 sfr 与 sfr16。',
        code: 'LINT_SFR32',
        known: true,
      });
    }
  }
}

function checkConditionAssign(code, file, fullFile, diags) {
  for (let i = 0; i < code.length - 3; i++) {
    if (code[i].type === 'id' && (code[i].value === 'if' || code[i].value === 'while') && code[i + 1].value === '(') {
      let pd = 1,
        j = i + 2;
      while (j < code.length && pd > 0) {
        const v = code[j].value;
        if (v === '(') pd++;
        else if (v === ')') pd--;
        else if (pd === 1 && v === '=') {
          diags.push({
            source: 'lint',
            severity: 'warning',
            file,
            fullFile,
            line: code[j].line,
            col: code[j].col,
            endCol: code[j].col + 1,
            raw: 'assignment in condition',
            en: 'assignment in condition',
            zh: `${code[i].value} 条件中疑似误用了赋值运算符 =`,
            hint: '若想判断相等请改用 ==；若确需赋值可加一层括号消除提示。',
            code: 'LINT_COND_ASSIGN',
            known: true,
          });
        }
        j++;
      }
    }
  }
}

function checkCallsAndUndeclared(code, file, fullFile, ctx, diags) {
  const { knownSyms, funcSigs, macroArity, hasHeader, srcText } = ctx;
  const reportedUndef = new Set();

  for (let i = 0; i < code.length; i++) {
    const t = code[i];
    if (t.type !== 'id') continue;
    const w = t.value;
    if (C_KEYWORDS.has(w) || TYPE_WORDS.has(w)) continue;
    const prev = i > 0 ? code[i - 1] : null;
    const next = i + 1 < code.length ? code[i + 1] : null;
    // Member access `.field` / `->field`, goto target, goto label `label:`
    if (
      prev &&
      (prev.value === '.' ||
        prev.value === '->' ||
        prev.value === 'struct' ||
        prev.value === 'union' ||
        prev.value === 'enum' ||
        prev.value === 'goto')
    )
      continue;
    if (next?.value === ':' && (!prev || prev.value === '{' || prev.value === '}' || prev.value === ';')) continue;
    // Skip `sizeof(type)`
    if (prev?.value === '(' && i >= 2 && code[i - 2]?.value === 'sizeof') continue;

    // Function declaration / prototype / definition line itself is not a call.
    if (next?.value === '(' && prev && (TYPE_WORDS.has(prev.value) || prev.value === '*')) continue;
    // Function call arg count & obvious type mismatch check
    if (next?.value === '(') {
      let pd = 1,
        q = i + 2;
      const argGroups = [];
      let cur = [];
      while (q < code.length && pd > 0) {
        const qt = code[q];
        if (qt.value === '(' || qt.value === '[' || qt.value === '{') pd++;
        else if (qt.value === ')' || qt.value === ']' || qt.value === '}') pd--;
        if (pd === 0) break;
        if (pd === 1 && qt.value === ',') {
          argGroups.push(cur);
          cur = [];
        } else {
          cur.push(qt);
        }
        q++;
      }
      if (cur.length) argGroups.push(cur);
      const argc = argGroups.length;

      const sig = funcSigs.get(w) || macroArity.get(w) || BUILTIN_FN_ARITY[w];
      if (sig) {
        const min = Array.isArray(sig) ? sig[0] : sig.min;
        const max = Array.isArray(sig) ? sig[1] : sig.max;
        if (argc < min || argc > max) {
          const expected = min === max ? `${min}` : max === Infinity ? `至少 ${min}` : `${min}-${max}`;
          diags.push({
            source: 'lint',
            severity: 'error',
            file,
            fullFile,
            line: t.line,
            col: t.col,
            endCol: t.col + w.length,
            raw: `function '${w}' expects ${expected} arguments, got ${argc}`,
            en: `function '${w}' expects ${expected} arguments, got ${argc}`,
            zh: `函数或宏「${w}」参数数量不匹配（需要 ${expected} 个，实传 ${argc} 个）`,
            hint: '请核对调用参数列表与函数原型/宏定义是否一致。',
            code: 'LINT_ARGC',
            known: true,
          });
        } else if (!Array.isArray(sig) && Array.isArray(sig.params)) {
          for (let k = 0; k < Math.min(argc, sig.params.length); k++) {
            const param = sig.params[k];
            const arg = argGroups[k];
            if (!param || !arg?.length) continue;
            if (!param.isPtr && arg.length === 1 && arg[0].type === 'str') {
              diags.push({
                source: 'lint',
                severity: 'warning',
                file,
                fullFile,
                line: arg[0].line,
                col: arg[0].col,
                endCol: arg[0].col + Math.min(arg[0].value.length, 16),
                raw: `passing string literal to non-pointer parameter ${k + 1} of '${w}'`,
                en: `passing string literal to non-pointer parameter ${k + 1} of '${w}'`,
                zh: `调用「${w}」第 ${k + 1} 个参数类型可能不匹配（传入字符串字面量，形参为标量）`,
                hint: '单字符请使用单引号如 \'A\'，或将形参改为 char *。',
                code: 'LINT_ARG_TYPE',
                known: true,
              });
            }
          }
        }
      }
    }

    // Undeclared identifier check (skip when already declared anywhere in scope / headers / locals / macros)
    if (!knownSyms.has(w) && !reportedUndef.has(w)) {
      reportedUndef.add(w);
      const isCall = next?.value === '(';
      // Avoid flagging a top-level function declaration's own name as undeclared.
      if (isCall && prev && (TYPE_WORDS.has(prev.value) || prev.value === '*')) continue;
      const hdr = headerForSymbol(w);
      let fix = null;
      if (hdr && !hasHeader(hdr)) {
        const line1 = srcText.startsWith('#') ? '#include <' + hdr + '>\n' : '#include <' + hdr + '>\n';
        fix = {
          id: 'include',
          label: `添加 #include <${hdr}>`,
          fromLine: 1,
          fromCol: 1,
          toLine: 1,
          toCol: 1,
          insert: line1,
        };
      }
      diags.push({
        source: 'lint',
        severity: isCall ? 'warning' : 'error',
        file,
        fullFile,
        line: t.line,
        col: t.col,
        endCol: t.col + w.length,
        raw: isCall ? `function '${w}' implicit declaration` : `Undefined identifier '${w}'`,
        en: isCall ? `function '${w}' implicit declaration` : `Undefined identifier '${w}'`,
        zh: isCall ? `函数「${w}」尚未声明` : `标识符「${w}」未声明`,
        hint: hdr
          ? `「${w}」属于 <${hdr}>，请在文件顶部添加 #include <${hdr}>。`
          : isCall
            ? '请先声明函数原型或包含定义该函数的头文件。'
            : '请检查拼写，或确认已声明变量/宏并包含对应头文件。',
        code: isCall ? 'LINT_UNDEF_FN' : 'LINT_UNDEF_ID',
        known: true,
        fix,
      });
    }
  }
}

export function lintScope({ files = {}, activeFile = '', scope = '', compat = true } = {}) {
  const allNames = Object.keys(files).filter((n) => /\.[ch]$/i.test(n));
  if (!allNames.length) return [];
  const diags = [];
  const parsed = new Map();

  for (const file of allNames) {
    const src = String(files[file] || '').replace(/^\uFEFF/, '');
    const fullFile = scope ? scope + '/' + file : file;
    const isTarget = !activeFile || file === activeFile;
    const { toks, branch } = conditionalTokens(lex(src, file, fullFile, diags, isTarget).toks);
    const syms = extractSymbols(toks, file, branch);
    parsed.set(file, { src, lines: src.split('\n'), toks, code: toks.filter((t) => t.type !== 'pp'), syms });
  }

  // Check cross-file duplicate non-static function definitions & non-extern globals within current scope.
  const defOwners = new Map();
  const varOwners = new Map();
  for (const [file, data] of parsed) {
    if (!/\.c$/i.test(file)) continue;
    for (const [name, list] of data.syms.funcs) {
      for (const fn of list) {
        if (!fn.isDef || fn.isStatic || fn.arm) continue;
        if (defOwners.has(name)) {
          const prev = defOwners.get(name);
          if (prev.file !== file && (!activeFile || file === activeFile || prev.file === activeFile)) {
            const target = file === activeFile ? fn : prev;
            const other = target === fn ? prev : fn;
            diags.push({
              source: 'lint',
              severity: 'error',
              file: target.file,
              fullFile: scope ? scope + '/' + target.file : target.file,
              line: target.line,
              col: target.col,
              endCol: target.col + name.length,
              raw: `Multiple definition of '${name}' (also in ${other.file}:${other.line})`,
              en: `Multiple definition of '${name}' (also in ${other.file}:${other.line})`,
              zh: `函数「${name}」重复定义（另见 ${other.file} 第 ${other.line} 行）`,
              hint: '请保留一份定义，或将仅在本文件使用的函数加上 static。',
              code: 'LINT_DUP_FUNC',
              known: true,
            });
          }
        } else {
          defOwners.set(name, fn);
        }
      }
    }
    for (const [name, g] of data.syms.globals) {
      if (g.arm || g.isExtern || g.isStatic || g.kind === 'sbit' || g.kind === 'sfr' || g.kind === 'sfr16') continue;
      if (varOwners.has(name)) {
        const prev = varOwners.get(name);
        if (!activeFile || file === activeFile || prev.file === activeFile) {
          const target = file === activeFile ? g : prev;
          const other = target === g ? prev : g;
          diags.push({
            source: 'lint',
            severity: 'error',
            file: target.file,
            fullFile: scope ? scope + '/' + target.file : target.file,
            line: target.line,
            col: target.col,
            endCol: target.col + name.length,
            raw: `Multiple definition of '${name}' (also in ${other.file}:${other.line})`,
            en: `Multiple definition of '${name}' (also in ${other.file}:${other.line})`,
            zh: `全局变量「${name}」重复定义（另见 ${other.file} 第 ${other.line} 行）`,
            hint: '多文件共享变量应在头文件中使用 extern 声明，仅在一个 .c 文件中定义。',
            code: 'LINT_DUP_VAR',
            known: true,
          });
        }
      } else {
        varOwners.set(name, g);
      }
    }
  }

  // Deep check per target file (or all files when activeFile is empty)
  const targets = activeFile && parsed.has(activeFile) ? [activeFile] : allNames;
  for (const file of targets) {
    const data = parsed.get(file);
    const fullFile = scope ? scope + '/' + file : file;

    // 1) Same-file duplicate function definitions & duplicate globals/sbit/sfr
    for (const [name, list] of data.syms.funcs) {
      const defs = new Map();
      for (const dup of list) {
        if (!dup.isDef) continue;
        const first = defs.get(dup.arm);
        if (!first) defs.set(dup.arm, dup);
        else {
          diags.push({
            source: 'lint',
            severity: 'error',
            file,
            fullFile,
            line: dup.line,
            col: dup.col,
            endCol: dup.col + name.length,
            raw: `redefinition of '${name}'`,
            en: `redefinition of '${name}'`,
            zh: `函数「${name}」在本文件内重复定义（首次在第 ${first.line} 行）`,
            hint: '请删除重复定义或重命名其中一个函数。',
            code: 'LINT_DUP_LOCAL_FUNC',
            known: true,
          });
        }
      }
    }
    for (const { name, prev, dup } of data.syms.dupGlobals) {
      diags.push({
        source: 'lint',
        severity: 'error',
        file,
        fullFile,
        line: dup.line,
        col: dup.col,
        endCol: dup.col + name.length,
        raw: `redefinition of '${name}'`,
        en: `redefinition of '${name}'`,
        zh: `符号「${name}」在本文件内重复定义（首次在第 ${prev.line} 行）`,
        hint: '请删除重复定义或改用不同名称；多文件共享变量请用 extern 声明。',
        code: 'LINT_DUP_LOCAL_VAR',
        known: true,
      });
    }

    // 2) Balanced brackets & missing semicolons & compatibility boundaries & cond assign
    const fwLines = new Set(diags.filter((d) => d.file === file && d.code === 'LINT_FULLWIDTH').map((d) => d.line));
    checkBalancedBrackets(data.code, file, fullFile, diags);
    checkMissingSemicolons(data.code, data.lines, file, fullFile, diags, fwLines);
    if (compat) checkCompatBoundaries(data.toks, data.syms.pragmas, file, fullFile, diags);
    checkConditionAssign(data.code, file, fullFile, diags);

    // 3) Resolve #includes recursively to gather visible symbols & report missing headers
    const includedHeaders = new Set();
    const knownSyms = new Set();
    const allTypes = new Set(data.syms.typedefs);
    const funcSigs = new Map();
    const macroArity = new Map();
    const visited = new Set([file]);

    const addFileSyms = (d) => {
      for (const k of d.syms.macros.keys()) {
        knownSyms.add(k);
        const m = d.syms.macros.get(k);
        if (m.arity) macroArity.set(k, m.arity);
      }
      for (const k of d.syms.globals.keys()) knownSyms.add(k);
      for (const k of d.syms.typedefs) {
        knownSyms.add(k);
        allTypes.add(k);
      }
      for (const [k, list] of d.syms.funcs) {
        knownSyms.add(k);
        if (!funcSigs.has(k) && list.length) funcSigs.set(k, list[0]);
      }
    };
    addFileSyms(data);

    const queue = [...data.syms.includes];
    let firstMissing = false;
    while (queue.length) {
      const inc = queue.shift();
      const res = resolveInclude(file, inc.path, allNames);
      if (res.kind === 'builtin') {
        includedHeaders.add(res.file);
        for (const s of STD_HEADER_SYMS[res.file] || []) knownSyms.add(s);
      } else if (res.kind === 'local' && !visited.has(res.file)) {
        visited.add(res.file);
        const hd = parsed.get(res.file);
        if (hd) {
          addFileSyms(hd);
          for (const sub of hd.syms.includes) queue.push(sub);
        }
      } else if (res.kind === 'missing') {
        firstMissing = true;
        diags.push({
          source: 'lint',
          severity: 'error',
          file,
          fullFile,
          line: inc.line,
          col: inc.col,
          endCol: inc.col + inc.path.length + 12,
          raw: `fatal error: ${inc.path}: No such file or directory`,
          en: `fatal error: ${inc.path}: No such file or directory`,
          zh: `找不到头文件「${inc.path}」`,
          hint: '请检查拼写与相对路径，或确认文件在当前编译目录中。',
          code: 'LINT_MISSING_HEADER',
          known: true,
        });
      } else if (res.kind === 'ambiguous') {
        diags.push({
          source: 'lint',
          severity: 'warning',
          file,
          fullFile,
          line: inc.line,
          col: inc.col,
          endCol: inc.col + inc.path.length + 12,
          raw: `ambiguous header '${inc.path}'`,
          en: `ambiguous header '${inc.path}'`,
          zh: `存在同名头文件「${inc.path}」，请使用相对路径`,
          hint: `匹配到：${res.matches.join('、')}`,
          code: 'LINT_AMBIGUOUS_HEADER',
          known: true,
        });
      }
    }

    // Add local function params & variables to knownSyms for this file
    const { localNames } = collectLocals(data.code, allTypes);
    for (const ln of localNames) knownSyms.add(ln);

    // 0) Also check function-like macro & call args inside function bodies even if `main` has valid calls.
    // Skip noisy undeclared spam when a header failed to load or when file is an un-included .h snippet.
    if (/\.c$/i.test(file) && !firstMissing) {
      checkCallsAndUndeclared(data.code, file, fullFile, {
        knownSyms,
        funcSigs,
        macroArity,
        hasHeader: (h) => includedHeaders.has(h.toLowerCase()),
        srcText: data.src,
      }, diags);
    }
  }

  // Sort by file, line, col, severity (error before warning)
  const rank = { error: 0, warning: 1, info: 2 };
  diags.sort(
    (a, b) =>
      a.file.localeCompare(b.file) ||
      a.line - b.line ||
      a.col - b.col ||
      (rank[a.severity] ?? 3) - (rank[b.severity] ?? 3),
  );
  // Cap noisy output cleanly
  return diags.slice(0, 120);
}
