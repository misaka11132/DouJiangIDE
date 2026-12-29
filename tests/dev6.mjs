// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
import { runInThisContext } from 'node:vm';
import { engine } from '../web/engine.mjs';
import { parseDiagnostic, explainMessage } from '../web/diagnostics.js';
import { lintScope } from '../web/checker.js';

// 1. Diagnostic parser & offline Chinese mapper
{
  const cppMissing = parseDiagnostic(
    'src/main.c:3:21: fatal error: missing.h: No such file or directory',
    'lab1',
  );
  assert.equal(cppMissing.file, 'src/main.c');
  assert.equal(cppMissing.fullFile, 'lab1/src/main.c');
  assert.equal(cppMissing.line, 3);
  assert.equal(cppMissing.col, 21);
  assert.equal(cppMissing.severity, 'error');
  assert.equal(cppMissing.known, true);
  assert.match(cppMissing.zh, /missing\.h/);
  assert.match(cppMissing.raw, /No such file or directory/);

  const sdccSyntax = parseDiagnostic("main.c:7: syntax error: token -> '}' ; column 5");
  assert.equal(sdccSyntax.file, 'main.c');
  assert.equal(sdccSyntax.line, 7);
  assert.equal(sdccSyntax.col, 5);
  assert.equal(sdccSyntax.severity, 'error');
  assert.match(sdccSyntax.zh, /语法错误/);
  assert.match(sdccSyntax.hint, /分号/);

  const sdccUndef = parseDiagnostic("main.c:4: error 20: Undefined identifier 'EA'");
  assert.equal(sdccUndef.line, 4);
  assert.equal(sdccUndef.severity, 'error');
  assert.equal(sdccUndef.fixHeader, 'reg52.h');
  assert.match(sdccUndef.hint, /reg52\.h/);

  const sdccWarn = parseDiagnostic("main.c:9: warning 85: in function main unreferenced local variable 'tmp'");
  assert.equal(sdccWarn.severity, 'warning');
  assert.match(sdccWarn.zh, /tmp/);

  const dev5 = parseDiagnostic(
    "main.c:2: error: invalid bit address 'P2^8' (无效的位地址 P2^8（寄存器基址需在 0x80-0xFF）)",
  );
  assert.equal(dev5.line, 2);
  assert.equal(dev5.code, 'DEV5_ZH');
  assert.equal(dev5.en, "error: invalid bit address 'P2^8'");
  assert.match(dev5.zh, /无效的位地址/);

  // sdas8051 mapped error must NOT jump to C line 42
  const asmErr = parseDiagnostic('src/main.c (asm:42): Error: <a> machine specific addressing');
  assert.equal(asmErr.file, 'src/main.c');
  assert.equal(asmErr.asmLine, 42);
  assert.equal(asmErr.line, 0);
  assert.equal(asmErr.severity, 'error');
  assert.match(asmErr.zh, /汇编/);

  // sdld linker errors
  const ldUndef = parseDiagnostic(
    "?ASlink-Warning-Undefined Global '_missing' referenced by module 'src/main.c'",
    'projA',
  );
  assert.equal(ldUndef.file, 'src/main.c');
  assert.equal(ldUndef.fullFile, 'projA/src/main.c');
  assert.equal(ldUndef.line, 0);
  assert.equal(ldUndef.severity, 'error');
  assert.match(ldUndef.zh, /missing/);

  const ldDup = parseDiagnostic(
    'Multiple definition of _foo in a.c, b.c (符号 _foo 在以下源文件中重复定义：a.c、b.c)',
  );
  assert.equal(ldDup.file, 'a.c');
  assert.equal(ldDup.severity, 'error');
  assert.match(ldDup.zh, /重复定义/);

  const ldRam = parseDiagnostic('?ASlink-Error-Could not get 200 consecutive bytes in internal RAM for area DSEG.');
  assert.equal(ldRam.severity, 'error');
  assert.match(ldRam.zh, /200/);
  assert.match(ldRam.hint, /xdata|idata/);

  // Unknown message must NOT fabricate a guessed cause
  const unk = explainMessage('Internal compiler xyzzy anomaly 42');
  assert.equal(unk.known, false);
  assert.equal(unk.code, 'UNKNOWN');
  assert.equal(unk.en, 'Internal compiler xyzzy anomaly 42');
  assert.match(unk.reason, /未归类/);

  console.log('PASS diagnostic parser & offline Chinese mapper (incl. dev.5, asm, linker & unknown fallback)');
}

// 2. Real SDCC compiler output -> Chinese diagnostics preserving raw English
{
  let msg;
  globalThis.self = {
    location: { href: 'blob:local' },
    postMessage: (m) => {
      msg = m;
    },
  };
  runInThisContext(engine(), { filename: 'engine.worker.js' });
  const runBuild = async (files) => {
    msg = null;
    await self.onmessage({ data: { files, compat: true, capacity: 8192 } });
    assert.equal(msg.ok, false);
    return [...msg.log, msg.message].map((line) => parseDiagnostic(line)).filter(Boolean);
  };

  const d1 = await runBuild({ 'main.c': '#include "no_such.h"\nvoid main(){}\n' });
  assert.ok(d1.some((x) => x.code === 'CPP_NO_FILE' && /no_such\.h/.test(x.zh) && /No such file/.test(x.raw)));

  const d2 = await runBuild({ 'main.c': '#include <reg52.h>\nvoid main(){\n  NOPE = 1;\n}\n' });
  assert.ok(d2.some((x) => x.code === 'SDCC_UNDEF_ID' && x.line === 3 && /NOPE/.test(x.zh) && /Undefined identifier/.test(x.raw)));

  const d3 = await runBuild({
    'a.c': 'void dup_fn(void) {}\n',
    'main.c': 'void dup_fn(void) {}\nvoid main(void) { dup_fn(); }\n',
  });
  assert.ok(d3.some((x) => /重复定义/.test(x.zh) && /Multiple definition/.test(x.raw)));

  console.log('PASS real SDCC/sdcpp/sdld diagnostics keep English raw + accurate Chinese mapping');
}

// 3. Background static checker error detection + quick fixes
{
  const check = (files, activeFile = 'main.c', compat = true) => {
    const snap = JSON.stringify(files);
    const out = lintScope({ files, activeFile, compat });
    assert.equal(JSON.stringify(files), snap, 'lintScope must never mutate source');
    return out;
  };

  // Fullwidth punctuation -> halfwidth fix, no double missing-semi spam on same line
  const fw = check({
    'main.c': '#include <reg52.h>\nvoid main(void) {\n    P2 = 0；\n}\n',
  });
  assert.equal(fw.filter((d) => d.code === 'LINT_FULLWIDTH').length, 1);
  assert.equal(fw.filter((d) => d.code === 'LINT_MISSING_SEMI').length, 0);
  assert.equal(fw[0].fix.id, 'halfwidth');
  assert.equal(fw[0].fix.insert, ';');
  assert.equal(fw[0].line, 3);
  assert.equal(fw[0].col, 11);

  // Missing semicolon -> semi fix
  const semi = check({
    'main.c': '#include <reg52.h>\nvoid main(void) {\n    P2 = 0\n    P1 = 1;\n}\n',
  });
  assert.ok(semi.some((d) => d.code === 'LINT_MISSING_SEMI' && d.line === 3 && d.fix?.id === 'semi'));

  // Unclosed/mismatched brackets, quotes & comments
  assert.ok(check({ 'main.c': 'void main(void) { if (1) { P2 = 0; }\n' }).some((d) => d.code === 'LINT_UNCLOSED_BRACKET'));
  assert.ok(check({ 'main.c': 'void main(void) { P2 = (1 + 2]; }\n' }).some((d) => d.code === 'LINT_MISMATCH_BRACKET'));
  assert.ok(check({ 'main.c': 'void main(void) { const char *s = "abc; }\n' }).some((d) => d.code === 'LINT_UNCLOSED_QUOTE'));
  assert.ok(check({ 'main.c': 'void main(void) { /* unclosed\n' }).some((d) => d.code === 'LINT_UNCLOSED_COMMENT'));

  // Missing header suppresses noisy undeclared spam
  const mh = check({ 'main.c': '#include "missing.h"\nvoid main(void) { FOO_BAR = 1; }\n' });
  assert.ok(mh.some((d) => d.code === 'LINT_MISSING_HEADER' && d.line === 1));
  assert.equal(mh.filter((d) => d.code === 'LINT_UNDEF_ID').length, 0);

  // Undeclared known SDK symbol offers include quick fix
  const incFix = check({ 'main.c': '#include <reg52.h>\nvoid main(void) {\n    _nop_();\n}\n' });
  assert.ok(incFix.some((d) => d.code === 'LINT_UNDEF_FN' && d.fix?.id === 'include' && /intrins\.h/.test(d.fix.insert)));

  // Duplicate definitions (same-file func, same-file sbit, cross-file func & global)
  assert.ok(
    check({ 'main.c': 'void f(void){}\nvoid f(void){}\nvoid main(void){}\n' }).some((d) => d.code === 'LINT_DUP_LOCAL_FUNC'),
  );
  assert.ok(
    check({ 'main.c': '#include <reg52.h>\nsbit A = P2^0;\nsbit A = P2^1;\nvoid main(void){}\n' }).some(
      (d) => d.code === 'LINT_DUP_LOCAL_VAR',
    ),
  );
  assert.ok(
    check({ 'main.c': 'void g(void){}\nvoid main(void){}\n', 'b.c': 'void g(void){}\n' }).some((d) => d.code === 'LINT_DUP_FUNC'),
  );
  assert.ok(
    check({ 'main.c': 'unsigned char cnt;\nvoid main(void){}\n', 'b.c': 'unsigned char cnt;\n' }).some(
      (d) => d.code === 'LINT_DUP_VAR',
    ),
  );

  const duplicates = (src) => check({ 'main.c': src }).filter((d) => d.code.startsWith('LINT_DUP'));
  const digits = 'u8 disp_digits[8] = {0};';
  const header = 'typedef unsigned char u8;\n';
  for (const prefix of ['', '#define DEMO_STUDENT_ID 0\n', '#define ID 1U\n#define DEMO_STUDENT_ID (ID)\n']) {
    assert.deepEqual(duplicates(header + prefix + '#if DEMO_STUDENT_ID\n' + digits + '\n#else\n' + digits + '\n#endif'), []);
  }
  const branches = header + '\n'.repeat(36) + '#if DEMO_STUDENT_ID\n' + digits + '\n#else\n' + digits;
  assert.deepEqual(duplicates(branches + '\n#endif'), []);
  const dup = duplicates(branches + '\n' + digits + '\n#endif');
  assert.equal(dup.length, 1);
  assert.equal(dup[0].line, 42);
  assert.match(dup[0].zh, /41/);
  assert.deepEqual(duplicates('#ifdef A\n#if B\nvoid f(){}\n#elif C\nvoid f(){}\n#else\nvoid f(){}\n#endif\n#else\nvoid f(){}\n#endif'), []);
  assert.deepEqual(duplicates('#define A 0\n#if A\nint a; int a;\n#elif 1\nint a;\n#else\nint a;\n#endif'), []);
  assert.equal(duplicates('#define ENABLE 1\n#if defined(ENABLE)\nint a;\n#endif\nint a;')[0].line, 5);
  assert.equal(duplicates('#if UNKNOWN\nvoid f(){}\nvoid f(){}\n#endif')[0].line, 3);
  assert.equal(duplicates('#if UNKNOWN\nint a;\n#endif\nint a;\nint a;')[0].line, 5);
  console.log('PASS conditional definitions, macro aliases, unknown nested arms and original duplicate lines');

  // Arg count & obvious type mismatch
  const args = check({
    'main.c': '#include <reg52.h>\nvoid f(unsigned char a, unsigned char b) { P2 = a + b; }\nvoid main(void) {\n    f(1);\n    f("hi", 2);\n}\n',
  });
  assert.ok(args.some((d) => d.code === 'LINT_ARGC' && d.line === 4));
  assert.ok(args.some((d) => d.code === 'LINT_ARG_TYPE' && d.line === 5));

  // Common warnings & C51 compat boundaries
  assert.ok(check({ 'main.c': '#include <reg52.h>\nvoid main(void){ unsigned char x=0; if (x = 1) P2 = 0; }\n' }).some((d) => d.code === 'LINT_COND_ASSIGN'));
  assert.ok(check({ 'main.c': '#pragma asm\nvoid main(void){}\n' }).some((d) => d.code === 'LINT_PRAGMA_ASM'));
  assert.ok(check({ 'main.c': '#pragma large\nvoid main(void){}\n' }).some((d) => d.code === 'LINT_PRAGMA_MODEL'));
  assert.ok(check({ 'main.c': '#include <reg52.h>\nsbit X = P2^8;\nvoid main(void){}\n' }).some((d) => d.code === 'LINT_SBIT_RANGE'));
  assert.ok(check({ 'main.c': '#include <reg52.h>\nvoid isr(void) interrupt 99 {}\nvoid main(void){}\n' }).some((d) => d.code === 'LINT_ISR_RANGE'));
  assert.ok(check({ 'main.c': '#include <reg52.h>\nvoid isr(void) interrupt 1 using 4 {}\nvoid main(void){}\n' }).some((d) => d.code === 'LINT_USING_RANGE'));
  assert.ok(check({ 'main.c': 'unsigned char bdata flag;\nvoid main(void){}\n' }).some((d) => d.code === 'LINT_BDATA'));

  console.log('PASS static checker error detection, quick fixes, warnings & C51 boundaries');
}

// 4. Zero false positives on valid C51 (incl. dev.5), comments, macros, strings & multi-file
{
  const validCases = [
    ['blink', { 'main.c': '#include <reg52.h>\nsbit LED1 = P2^0;\nvoid main(void) {\n    LED1 = 0;\n    while (1) {}\n}\n' }, 'main.c', true],
    [
      'dev5 full C51 extensions',
      {
        'main.c': `#include <reg52.h>
#include <reg51.h>
#include <intrins.h>
#include <absacc.h>
#include <stdint.h>
#define KEY_PORT P3
#define KEY_BIT  1
#define ADD(a, b) ((a) + (b))
sbit
KEY1
  =
  (KEY_PORT) ^ (KEY_BIT);
sbit KEY2 = P3^0,
     LED1 = P2^0;
sfr MY_P4 = 0xE8;
sfr16 MY_RCAP2 = 0xCA;
unsigned char xdata buf[4] _at_ 0x1000;
unsigned char code tbl[] = {0x3F, 0x06};
typedef struct {
    unsigned char val;
} Item;
enum { ST_IDLE = 0, ST_RUN };
static void helper(const char *msg)
{
    if (msg) P1 = msg[0];
}
void timer0_isr(void)
  interrupt (1)
  using
  1
  small
{
    TH0 = 0xFC;
    TL0 = 0x18;
    _nop_();
}
void main(void)
{
    Item it;
    unsigned char x = 0xFE;
    unsigned long l = 1;
    uint16_t cnt = ADD(1, 2);
    it.val = ST_IDLE;
    buf[0] = XBYTE[0x1234];
    MY_RCAP2 = 0x1234;
    x = _crol_(x, 1);
    l = _lror_(l, 1);
    if (_testbit_(KEY1) && !KEY2) {
        LED1 = 0;
    }
    helper("hello；world (not error) // not comment");
    /* 注释里的全角；括号（未闭合 "引号未闭合 */
    // 单行注释；：（）｛｝
    P0 = tbl[cnt & 1] + it.val;
    while (1) {}
}
`,
      },
      'main.c',
      true,
    ],
    [
      'multi-file static isolation + extern + relative header',
      {
        'inc/led.h': '#include <reg52.h>\nextern unsigned char shared_cnt;\nsbit LED = P2^0;\nvoid set_led(unsigned char v);\n',
        'src/led.c': '#include "../inc/led.h"\nunsigned char shared_cnt = 0;\nstatic void internal(void) {}\nvoid set_led(unsigned char v) { LED = v; internal(); }\n',
        'src/main.c': '#include "../inc/led.h"\nstatic void internal(void) {}\nvoid main(void) { shared_cnt = 1; set_led(0); internal(); while (1) {} }\n',
      },
      'src/main.c',
      true,
    ],
    [
      'SDCC native 8051.h mode',
      { 'main.c': '#include <8051.h>\nvoid main(void) { P2_0 = 0; while (1) {} }\n' },
      'main.c',
      false,
    ],
  ];

  for (const [name, files, activeFile, compat] of validCases) {
    const res = lintScope({ files, activeFile, compat });
    assert.equal(res.length, 0, `${name} produced false positives:\n${JSON.stringify(res, null, 2)}`);
  }
  console.log('PASS zero false positives on valid C51, dev.5 syntax, comments, strings, macros & multi-file');
}
