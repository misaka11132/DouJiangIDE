// SPDX-License-Identifier: GPL-3.0-or-later
// Offline Chinese diagnostic parser & message mapper.
// Always preserves raw English compiler output; never guesses unknown causes.

const FULLWIDTH_MAP = {
  '；': ';',
  '，': ',',
  '（': '(',
  '）': ')',
  '｛': '{',
  '｝': '}',
  '［': '[',
  '］': ']',
  '：': ':',
  '“': '"',
  '”': '"',
  '‘': "'",
  '’': "'",
  '！': '!',
  '？': '?',
  '＝': '=',
  '＋': '+',
  '－': '-',
  '＜': '<',
  '＞': '>',
  '＆': '&',
  '｜': '|',
  '＾': '^',
  '～': '~',
};

export const BUILTIN_HEADERS = [
  'reg51.h',
  'reg52.h',
  'intrins.h',
  'absacc.h',
  '8051.h',
  '8052.h',
  'stdint.h',
  'stdbool.h',
  'stddef.h',
  'limits.h',
  'string.h',
  'stdlib.h',
  'math.h',
  'ctype.h',
];

const HEADER_HINTS = {
  _nop_: 'intrins.h',
  _crol_: 'intrins.h',
  _cror_: 'intrins.h',
  _irol_: 'intrins.h',
  _iror_: 'intrins.h',
  _lrol_: 'intrins.h',
  _lror_: 'intrins.h',
  _testbit_: 'intrins.h',
  CBYTE: 'absacc.h',
  DBYTE: 'absacc.h',
  PBYTE: 'absacc.h',
  XBYTE: 'absacc.h',
  CWORD: 'absacc.h',
  DWORD: 'absacc.h',
  PWORD: 'absacc.h',
  XWORD: 'absacc.h',
  CVAR: 'absacc.h',
  DVAR: 'absacc.h',
  PVAR: 'absacc.h',
  XVAR: 'absacc.h',
  CARRAY: 'absacc.h',
  DARRAY: 'absacc.h',
  PARRAY: 'absacc.h',
  XARRAY: 'absacc.h',
  uint8_t: 'stdint.h',
  uint16_t: 'stdint.h',
  uint32_t: 'stdint.h',
  int8_t: 'stdint.h',
  int16_t: 'stdint.h',
  int32_t: 'stdint.h',
  bool: 'stdbool.h',
  true: 'stdbool.h',
  false: 'stdbool.h',
  P0: 'reg52.h',
  P1: 'reg52.h',
  P2: 'reg52.h',
  P3: 'reg52.h',
  TMOD: 'reg52.h',
  TCON: 'reg52.h',
  SCON: 'reg52.h',
  SBUF: 'reg52.h',
  TH0: 'reg52.h',
  TL0: 'reg52.h',
  TH1: 'reg52.h',
  TL1: 'reg52.h',
  TH2: 'reg52.h',
  TL2: 'reg52.h',
  T2CON: 'reg52.h',
  RCAP2H: 'reg52.h',
  RCAP2L: 'reg52.h',
  EA: 'reg52.h',
  ET0: 'reg52.h',
  ET1: 'reg52.h',
  ET2: 'reg52.h',
  ES: 'reg52.h',
  EX0: 'reg52.h',
  EX1: 'reg52.h',
  TR0: 'reg52.h',
  TR1: 'reg52.h',
  TR2: 'reg52.h',
  TF0: 'reg52.h',
  TF1: 'reg52.h',
  RI: 'reg52.h',
  TI: 'reg52.h',
  IE: 'reg52.h',
  IP: 'reg52.h',
  PSW: 'reg52.h',
  ACC: 'reg52.h',
  B: 'reg52.h',
  SP: 'reg52.h',
  PCON: 'reg52.h',
  CY: 'reg52.h',
  OV: 'reg52.h',
  REN: 'reg52.h',
};

export function headerForSymbol(sym) {
  return Object.prototype.hasOwnProperty.call(HEADER_HINTS, sym) ? HEADER_HINTS[sym] : '';
}

export function halfwidthFor(ch) {
  return Object.prototype.hasOwnProperty.call(FULLWIDTH_MAP, ch) ? FULLWIDTH_MAP[ch] : '';
}

const hasCJK = (s) => /[\u4e00-\u9fff]/.test(s);

function splitPreTranslated(text) {
  // dev.5 convert() and sdld append " (<中文说明>)" at the end of English errors.
  const m = text.match(/^(.*?)\s*\(([^()]*[\u4e00-\u9fff][^()]*)\)\s*$/);
  if (m && m[1].trim()) return { en: m[1].trim(), zh: m[2].trim() };
  return null;
}

const RULES = [
  // Preprocessor (sdcpp)
  {
    re: /(?:fatal error:\s*)?([^:\r\n]+):\s*No such file or directory/i,
    zh: (m) => ({
      reason: `找不到头文件「${m[1].trim()}」`,
      hint: `请检查 #include 拼写与相对路径，或确认该头文件是否在当前编译目录内（内置支持 reg52.h、reg51.h、intrins.h、absacc.h、stdint.h 等）。`,
      code: 'CPP_NO_FILE',
    }),
  },
  {
    re: /invalid preprocessing directive\s*#?(\S*)/i,
    zh: (m) => ({
      reason: `无效的预处理指令 #${m[1] || ''}`,
      hint: '请检查指令拼写，常见指令为 #include、#define、#if、#ifdef、#ifndef、#else、#endif。',
      code: 'CPP_DIRECTIVE',
    }),
  },
  {
    re: /unterminated\s+(#if\w*|comment)/i,
    zh: (m) => ({
      reason: /comment/i.test(m[1]) ? '块注释 /* ... */ 未闭合' : `条件编译 ${m[1]} 缺少对应的 #endif`,
      hint: /comment/i.test(m[1]) ? '请在注释末尾补上 */。' : '请检查并补齐配对的 #endif。',
      code: 'CPP_UNTERMINATED',
    }),
  },
  {
    re: /missing terminating (["'])\s*character/i,
    zh: (m) => ({
      reason: m[1] === '"' ? '字符串双引号未闭合' : '字符单引号未闭合',
      hint: `请在当前行补上闭合的 ${m[1]}，或检查是否误用了中文引号。`,
      code: 'CPP_QUOTE',
    }),
  },
  {
    re: /"([^"]+)"\s*redefined/i,
    zh: (m) => ({
      reason: `宏「${m[1]}」被重复定义`,
      hint: '若确需重定义，请先使用 #undef 取消旧定义，或删去重复的 #define。',
      code: 'CPP_REDEFINE',
    }),
  },
  {
    re: /macro\s+"([^"]+)"\s+(?:passed|requires)\s+(\d+)\s+arguments?,\s*but\s+takes\s+(?:just\s+)?(\d+)/i,
    zh: (m) => ({
      reason: `宏「${m[1]}」参数数量不匹配（传入 ${m[2]} 个，定义需要 ${m[3]} 个）`,
      hint: '请核对宏调用处的参数个数与定义是否一致。',
      code: 'CPP_MACRO_ARGS',
    }),
  },
  // SDCC syntax error with token
  {
    re: /syntax error:\s*token\s*->\s*'([^']*)'(?:\s*;\s*column\s*(\d+))?/i,
    zh: (m) => {
      const tok = m[1];
      let hint = '请检查该处及上一行是否缺少分号、括号、逗号或存在拼写错误。';
      if (tok === '}' || /^[A-Za-z_]\w*$/.test(tok))
        hint = `在「${tok}」附近语法中断，常见原因是上一行语句末尾漏写了分号 ;，或花括号/圆括号未闭合。`;
      else if (tok === ';')
        hint = '分号前表达式不完整，请检查等号右侧、函数参数或宏定义是否漏写内容。';
      else if (tok === ')' || tok === ']')
        hint = `「${tok}」前表达式不完整，或括号/下标未成对闭合。`;
      else if (/[\u3000-\u303f\uff00-\uffef]/.test(tok))
        hint = `检测到中文全角符号「${tok}」，C51 语法必须使用英文半角符号。`;
      return { reason: `语法错误：在符号「${tok}」处无法继续解析`, hint, code: 'SDCC_SYNTAX' };
    },
  },
  // SDCC errors & warnings
  {
    re: /Undefined identifier\s+'([^']+)'/i,
    zh: (m) => {
      const sym = m[1];
      const hdr = headerForSymbol(sym);
      return {
        reason: `标识符「${sym}」未声明`,
        hint: hdr
          ? `「${sym}」定义在标准/兼容头文件 <${hdr}> 中，请在文件顶部添加 #include <${hdr}>。`
          : '请检查变量、函数或寄存器名拼写，并确认已在使用前声明或包含对应头文件。',
        code: 'SDCC_UNDEF_ID',
        symbol: sym,
        fixHeader: hdr || '',
      };
    },
  },
  {
    re: /function\s+'([^']+)'\s+implicit declaration/i,
    zh: (m) => {
      const sym = m[1];
      const hdr = headerForSymbol(sym);
      return {
        reason: `函数「${sym}」未先声明即被调用（隐式声明）`,
        hint: hdr
          ? `请在文件顶部添加 #include <${hdr}>。`
          : '请在调用前补充函数原型声明，或包含定义该函数的头文件。',
        code: 'SDCC_IMPLICIT_FN',
        symbol: sym,
        fixHeader: hdr || '',
      };
    },
  },
  {
    re: /(?:too few|not enough) parameters/i,
    zh: () => ({
      reason: '函数调用实参数量少于形参定义',
      hint: '请对照函数声明补充缺失的参数。',
      code: 'SDCC_TOO_FEW_ARGS',
    }),
  },
  {
    re: /too many parameters/i,
    zh: () => ({
      reason: '函数调用实参数量多于形参定义',
      hint: '请删除多余的参数或核对函数原型。',
      code: 'SDCC_TOO_MANY_ARGS',
    }),
  },
  {
    re: /redefinition of\s+'?([^'\s]+)'?|conflict with previous definition.*?'([^']+)'|Duplicate symbol\s+'?([^'\s]+)'?/i,
    zh: (m) => ({
      reason: `符号「${m[1] || m[2] || m[3] || ''}」重复定义或与先前声明冲突`,
      hint: '请检查当前文件或被包含头文件中是否重复定义了同名变量、函数或 sbit/sfr。',
      code: 'SDCC_REDEF',
    }),
  },
  {
    re: /different signature|conflicting types for\s+'?([^'\s]+)'?/i,
    zh: (m) => ({
      reason: `函数或变量「${m[1] || ''}」的类型/签名与先前声明不一致`,
      hint: '请统一头文件原型与源文件中的返回类型和参数列表。',
      code: 'SDCC_TYPE_CONFLICT',
    }),
  },
  {
    re: /incompatible types|type mismatch/i,
    zh: () => ({
      reason: '表达式两侧数据类型不兼容',
      hint: '请核对赋值、传参或返回值类型，必要时做显式类型转换。',
      code: 'SDCC_TYPE_MISMATCH',
    }),
  },
  {
    re: /indirections to different types/i,
    zh: () => ({
      reason: '指针指向的类型不匹配（如不同存储区或不同基础类型指针）',
      hint: 'C51 中 code/xdata/data 指针与普通指针不能混用，请核对修饰符或显式转换。',
      code: 'SDCC_PTR_MISMATCH',
    }),
  },
  {
    re: /lvalue required|invalid lvalue|assign value to a constant/i,
    zh: () => ({
      reason: '不能向常量或不可赋值表达式写入',
      hint: '请确认等号左侧是可修改的变量，而非数字常量、const/code 对象或表达式结果。',
      code: 'SDCC_LVALUE',
    }),
  },
  {
    re: /not a structure\/union member|no member named\s+'([^']+)'/i,
    zh: (m) => ({
      reason: `结构体或联合体中不存在成员${m[1] ? `「${m[1]}」` : ''}`,
      hint: '请核对 struct/union 定义与成员名拼写。',
      code: 'SDCC_NO_MEMBER',
    }),
  },
  {
    re: /pointer required/i,
    zh: () => ({
      reason: '此处操作需要指针或数组',
      hint: '请检查解引用 *、下标 [] 或 -> 运算符左侧的变量类型。',
      code: 'SDCC_PTR_REQ',
    }),
  },
  {
    re: /must return value|missing return/i,
    zh: () => ({
      reason: '非 void 函数缺少 return 返回值',
      hint: '请在所有执行分支末尾补充 return 表达式，或将函数返回类型改为 void。',
      code: 'SDCC_RETURN',
    }),
  },
  {
    re: /overflow in implicit constant conversion/i,
    zh: () => ({
      reason: '常量数值超出目标变量类型可表示的范围',
      hint: '例如 unsigned char 最大为 255（0xFF）；请改用更大类型（如 unsigned int）或检查字面量。',
      code: 'SDCC_CONST_OVERFLOW',
    }),
  },
  {
    re: /unreferenced function argument\s+'([^']+)'/i,
    zh: (m) => ({
      reason: `函数参数「${m[1]}」未被使用`,
      hint: '这是常见警告，不影响生成 HEX；若不需要该参数可移除或加 (void)arg;。',
      code: 'SDCC_UNUSED_ARG',
    }),
  },
  {
    re: /unreferenced (?:local )?variable\s+'([^']+)'/i,
    zh: (m) => ({
      reason: `变量「${m[1]}」已声明但未使用`,
      hint: '可删除冗余变量以节省 8051 有限的 RAM。',
      code: 'SDCC_UNUSED_VAR',
    }),
  },
  {
    re: /may be used before initialization/i,
    zh: () => ({
      reason: '局部变量可能在赋值前就被读取',
      hint: '建议在声明时给变量赋初值（如 unsigned char i = 0;）。',
      code: 'SDCC_UNINIT',
    }),
  },
  {
    re: /unreachable code/i,
    zh: () => ({
      reason: '存在永远不会执行到的代码（如 return 或死循环之后）',
      hint: '请检查逻辑分支、break 或 while(1) 位置是否符合预期。',
      code: 'SDCC_UNREACHABLE',
    }),
  },
  {
    re: /function declarator with no prototype/i,
    zh: () => ({
      reason: '函数声明或定义缺少完整参数原型',
      hint: 'C51/C11 建议无参函数显式写成 void func(void)。',
      code: 'SDCC_NO_PROTO',
    }),
  },
  {
    re: /conditional flow changed by optimizer/i,
    zh: () => ({
      reason: '条件分支恒真或恒假，已被编译器优化',
      hint: '若循环条件是硬件寄存器或中断共享变量，请加上 volatile 修饰。',
      code: 'SDCC_CONST_COND',
    }),
  },
  {
    re: /unsupported #pragma|unknown .*pragma/i,
    zh: () => ({
      reason: '不支持或无法识别的 #pragma 编译指示',
      hint: 'Keil 专有 #pragma 在 SDCC 下可能不生效或不受支持，请查阅 C51 兼容说明。',
      code: 'SDCC_PRAGMA',
    }),
  },
  {
    re: /unknown or unsupported|weird chars inside number/i,
    zh: () => ({
      reason: '数字字面量格式错误',
      hint: '请检查十六进制 0x 前缀、二进制 0b 前缀或是否混入了非法字母/全角数字。',
      code: 'SDCC_NUM',
    }),
  },
  {
    re: /code not const|initializer element is not constant/i,
    zh: () => ({
      reason: '全局变量或 code 数组初值必须是编译期常量',
      hint: '不能用变量或函数调用初始化全局/static/code 对象，请在 main() 中赋值。',
      code: 'SDCC_NONCONST_INIT',
    }),
  },
  {
    re: /cannot find|expected ';'|missing ';'/i,
    zh: () => ({
      reason: '语句缺少分号 ; 或语法结构不完整',
      hint: '请在上一条语句末尾补上英文分号 ;。',
      code: 'SDCC_SEMI',
    }),
  },
  // Linker (sdld / ASlink)
  {
    re: /\?ASlink-Warning-Undefined Global\s+'([^']+)'\s+referenced by module\s+'([^']+)'/i,
    zh: (m) => ({
      reason: `链接时找不到全局符号「${m[1].replace(/^_/, '')}」（被 ${m[2]} 引用）`,
      hint: '请检查函数/变量名拼写、对应 .c 文件是否在当前编译范围内，或函数是否误加了 static。',
      code: 'LD_UNDEF',
    }),
  },
  {
    re: /\?ASlink-Error-Multiple definition of\s+(\S+)/i,
    zh: (m) => ({
      reason: `链接时符号「${m[1].replace(/^_/, '')}」被多个源文件重复定义`,
      hint: '请勿在头文件中直接定义变量或非 inline 函数；多文件共享变量应在头文件用 extern 声明、仅在一个 .c 文件定义。',
      code: 'LD_MULTIDEF',
    }),
  },
  {
    re: /Could not get\s+(\d+)\s+consecutive bytes in internal RAM\s+for area\s+(\S+)/i,
    zh: (m) => ({
      reason: `内部 RAM（${m[2]}）空间不足，无法分配连续 ${m[1]} 字节`,
      hint: '8051 直接寻址 DATA 区仅 128 B。请将大数组或缓冲区改用 idata/xdata 或查表常量改用 code。',
      code: 'LD_RAM_FULL',
    }),
  },
  {
    re: /Insufficient space in area|overflow.*(?:CSEG|DSEG|ISEG|XSEG|BSEG|HOME)/i,
    zh: () => ({
      reason: '目标存储区容量溢出',
      hint: '请精简全局变量或查表数据、检查目标芯片容量设置（如 STC89C52RC 为 8 KiB Flash）。',
      code: 'LD_OVERFLOW',
    }),
  },
  {
    re: /\?ASlink-(?:Error|Warning)-([^\r\n]+)/i,
    zh: (m) => ({
      reason: `链接器报告问题：${m[1].trim()}`,
      hint: '请参考英文原始输出排查符号引用或内存布局。',
      code: 'LD_OTHER',
      known: false,
    }),
  },
  // Assembler (sdas8051)
  {
    re: /\(asm:(\d+)\):\s*(.+)/i,
    zh: () => ({
      reason: '汇编阶段报错（位于中间汇编行，不直接对应 C 源码行号）',
      hint: '常见于内联汇编语法错误或寄存器/地址超出 8051 指令范围，请结合英文原始输出核对。',
      code: 'ASM_ERROR',
    }),
  },
];

export function explainMessage(raw) {
  const s = String(raw || '').trim();
  if (!s) return { en: '', reason: '', hint: '', code: '', known: false };

  // Keep already-Chinese app messages untouched.
  if (!/[A-Za-z]{3,}/.test(s) && hasCJK(s)) {
    return { en: '', reason: s, hint: '', code: 'APP_ZH', known: true };
  }

  // Handle dev.5 pre-translated "English reason (中文说明)" without double-translating.
  const pre = splitPreTranslated(s);
  if (pre) {
    return { en: pre.en, reason: pre.zh, hint: '', code: 'DEV5_ZH', known: true };
  }

  // Match known English patterns.
  for (const rule of RULES) {
    const m = s.match(rule.re);
    if (m) {
      const info = rule.zh(m);
      return {
        en: s,
        reason: info.reason,
        hint: info.hint || '',
        code: info.code || '',
        symbol: info.symbol || '',
        fixHeader: info.fixHeader || '',
        known: info.known !== false,
      };
    }
  }

  // Unknown message: do NOT guess arbitrarily.
  if (hasCJK(s)) {
    return { en: s, reason: s, hint: '', code: 'MIXED', known: true };
  }
  return {
    en: s,
    reason: '未归类的编译器消息（请以英文原文为准）',
    hint: '离线规则未匹配该原因，为避免误导不作猜测，请对照英文原始输出检查。',
    code: 'UNKNOWN',
    known: false,
  };
}

export function parseDiagnostic(raw, ownerScope = '') {
  const s = String(raw || '').trim();
  if (!s) return null;

  let file = '',
    line = 0,
    col = 0,
    asmLine = 0,
    severity = 'info',
    body = s;

  // 1) sdas8051 rewritten format: "src/main.c (asm:42): <err>"
  let m = s.match(/^(?:\/src\/)?([^:\r\n]+?\.[ch])\s*\(asm:(\d+)\):\s*(.+)$/i);
  if (m) {
    file = m[1].trim();
    asmLine = Number(m[2]) || 0;
    body = m[3].trim();
    severity = 'error';
  }
  // 2) sdcpp style: "file.c:12:5: fatal error: ..."
  else if ((m = s.match(/^(?:\/src\/)?([^:\r\n]+?\.[ch]):(\d+):(\d+):\s*(fatal error|error|warning|note):\s*(.+)$/i))) {
    file = m[1].trim();
    line = Number(m[2]) || 0;
    col = Number(m[3]) || 0;
    severity = /error/i.test(m[4]) ? 'error' : /warning/i.test(m[4]) ? 'warning' : 'info';
    body = m[5].trim();
  }
  // 3) sdcc style: "file.c:12: syntax error: token -> ';' ; column 23"
  else if ((m = s.match(/^(?:\/src\/)?([^:\r\n]+?\.[ch]):(\d+):\s*(syntax error:[^\r\n]*)/i))) {
    file = m[1].trim();
    line = Number(m[2]) || 0;
    const cm = m[3].match(/column\s+(\d+)/i);
    if (cm) col = Number(cm[1]) || 0;
    severity = 'error';
    body = m[3].trim();
  }
  // 4) sdcc / dev.5 style: "file.c:12: error 20: ..." or "file.c:12: warning 85: ..." or "file.c:12: error: ..."
  else if ((m = s.match(/^(?:\/src\/)?([^:\r\n]+?\.[ch]):(\d+):\s*(fatal error|error|warning|note)(?:\s+\d+)?\s*:\s*(.+)$/i))) {
    file = m[1].trim();
    line = Number(m[2]) || 0;
    severity = /error/i.test(m[3]) ? 'error' : /warning/i.test(m[3]) ? 'warning' : 'info';
    body = s.slice(m[0].indexOf(m[3])).trim();
  }
  // 5) Linker undefined global: "?ASlink-Warning-Undefined Global '_foo' referenced by module 'main.c'"
  else if ((m = s.match(/\bmodule\s+['"]([^'"]+\.[ch])['"]/i))) {
    file = m[1].trim();
    severity = /undefined global|error/i.test(s) ? 'error' : 'warning';
  }
  // 6) dev.5 duplicate definition summary: "Multiple definition of _x in a.c, b.c (...)"
  else if ((m = s.match(/^Multiple definition of\s+\S+\s+in\s+([^(\r\n]+)/i))) {
    const first = m[1].split(',')[0].trim();
    if (/\.[ch]$/i.test(first)) file = first;
    severity = 'error';
  } else {
    severity = /error|undefined global|multiple definition|失败|冲突|溢出|异常/i.test(s)
      ? 'error'
      : /warning|警告|未保存|注意/i.test(s)
        ? 'warning'
        : 'info';
  }

  const fullFile = file ? (ownerScope ? ownerScope + '/' + file : file) : '';
  const explained = explainMessage(asmLine ? `(asm:${asmLine}): ${body}` : body);
  // Keep full original raw line for display & copy.
  return {
    source: 'build',
    severity,
    file,
    fullFile,
    line,
    col,
    asmLine,
    raw: s,
    en: explained.en || s,
    zh: explained.reason,
    hint: explained.hint,
    code: explained.code,
    known: explained.known,
    fixHeader: explained.fixHeader || '',
  };
}
