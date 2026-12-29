// SPDX-License-Identifier: GPL-3.0-or-later
import { engine } from '../web/engine.mjs';
import { runInThisContext } from 'node:vm';
import assert from 'node:assert/strict';

let msg;
globalThis.self = {
  location: { href: 'blob:local' },
  postMessage: (m) => {
    msg = m;
  },
};
runInThisContext(engine(), { filename: 'engine.worker.js' });

async function build(files, { ok = true, compat = true, soft = '', chip = 0xf002 } = {}) {
  const input = typeof files === 'string' ? { 'main.c': files } : files;
  const snapshot = JSON.stringify(input);
  msg = null;
  await self.onmessage({ data: { files: input, compat, soft, chip, capacity: 8192 } });
  // Original user source dictionary must never be mutated.
  assert.equal(JSON.stringify(input), snapshot, 'Input source object was mutated');
  if (msg.ok !== ok) {
    console.error('Unexpected build outcome:', msg);
  }
  assert.equal(msg.ok, ok);
  return msg;
}

// 1. Common C51 training patterns & exact 8051 HEX semantics.
{
  const r = await build(`#include <reg52.h>
sbit KEY1 = P3^1;
sbit LED1 = P2^0;
volatile unsigned char ticks = 0;
void timer0_isr(void) interrupt 1 using 1
{
    TH0 = 0xFC;
    TL0 = 0x18;
    ticks = ticks + 3;
    P1 = ticks;
    if (KEY1 == 0) {
        LED1 = 0;
    }
}
void main(void)
{
    TMOD = 0x01;
    EA = 1;
    ET0 = 1;
    TR0 = 1;
    while (1) {
    }
}
`);
  assert.equal(r.log.length, 0, 'Expected zero warnings: ' + r.log.join('; '));
  assert.match(r.hex, /:03000B0002/, 'Timer0 vector at 0x000B');
  assert.match(r.hex, /75D008/, 'using 1 selects register bank 1 (MOV PSW,#0x08)');
  assert.match(r.hex, /20B1/, 'KEY1 == 0 emits JB 0xB1');
  assert.match(r.hex, /C2A0/, 'LED1 = 0 emits CLR 0xA0');

  // Multi-file project with header + ISR prototype + Chinese filenames.
  const multi = await build({
    '头文件/引脚.h': '#include <reg52.h>\nsbit KEY1 = P3^1, LED1 = P2^0;\nvoid timer0_isr(void) interrupt 1 using 1;\n',
    '驱动/定时.c': '#include "../头文件/引脚.h"\nvoid timer0_isr(void) interrupt 1 using 1 { TH0 = 0xFC; if (!KEY1) LED1 = 0; }\n',
    '主程序.c': '#include "头文件/引脚.h"\nvoid main(void) { EA = 1; ET0 = 1; while (1) {} }\n',
  });
  assert.equal(multi.log.length, 0);
  assert.match(multi.hex, /:03000B0002/);
  assert.match(multi.hex, /C2A0/);

  // reg51.h & reg52.h included together in either order.
  assert.equal((await build('#include <reg52.h>\n#include <reg51.h>\nvoid main(void){ T2CON=0; P2=0; while(1){} }')).log.length, 0);
  assert.equal((await build('#include <reg51.h>\n#include <reg52.h>\nvoid main(void){ T2CON=0; P2=0; while(1){} }')).log.length, 0);
  console.log('PASS common C51 patterns, interrupt/using HEX semantics, multi-file and reg51/reg52');
}

// 2. Multiline & parallel sbit/sfr/sfr16 declarations + exact #line mapping.
{
  const r = await build(`#include <reg52.h>
#define KEY_PORT P3
#define KEY_BIT  1
sbit
KEY1
  =
  (KEY_PORT) ^ (KEY_BIT);
sbit KEY2 = P3^0,
     LED1 = P2^0,
     LED2 = P2^1;
sfr MY_P0 = 0x80,
    MY_P4 = 0xE8;
sfr16 MY_RCAP2 = 0xCA;
sbit MY_P4_3 = MY_P4 ^ 3;
void isr_ml(void)
  interrupt
  (1)
  using
  1
{
    TH0 = 0;
}
void main(void)
{
    MY_RCAP2 = 0x1234;
    MY_P4_3 = 1;
    if (!KEY1 && !KEY2) {
        LED1 = 0;
        LED2 = 1;
    }
    MY_P0 = 0x55;
    while (1) {}
}
`);
  assert.equal(r.log.length, 0);
  assert.match(r.hex, /D2EB/, 'MY_P4_3 = 1 emits SETB 0xEB');
  assert.match(r.hex, /75CA34/, 'sfr16 low byte 0xCA = 0x34');
  assert.match(r.hex, /75CB12/, 'sfr16 high byte 0xCB = 0x12');
  assert.match(r.hex, /C2A0/, 'LED1 = 0 emits CLR 0xA0');
  assert.match(r.hex, /D2A1/, 'LED2 = 1 emits SETB 0xA1');

  // Exact line number preservation after multiline & comma-separated sbit.
  const errLine = await build(
    `#include <reg52.h>
sbit
KEY1 = P3^1,
KEY2 = P3^0;
void main(void) {
    undeclared_line6 = 1;
    while (1) {}
}`,
    { ok: false },
  );
  assert.match(errLine.log.join('\n'), /main\.c:6:/);

  // Negative cases for sbit/sfr/sfr16/interrupt/using.
  for (const [label, src, expectRe] of [
    ['sfr < 0x80', 'sfr BAD = 0x20;\nvoid main(){}', /main\.c:1:.*0x80-0xFF/],
    ['sfr > 0xFF', 'sfr BAD = 0x100;\nvoid main(){}', /main\.c:1:.*0x80-0xFF/],
    ['sfr16 0xFF', 'sfr16 BAD = 0xFF;\nvoid main(){}', /main\.c:1:.*0x80-0xFE/],
    ['sfr with ^', 'sfr BAD = 0x80^1;\nvoid main(){}', /main\.c:1:.*不能使用位偏移/],
    ['sbit non-bit-addressable SFR', '#include <reg52.h>\nsbit BAD = TMOD^0;\nvoid main(){}', /main\.c:2:.*无效的位地址/],
    ['sbit bit > 7', '#include <reg52.h>\nsbit BAD = P2^8;\nvoid main(){}', /main\.c:2:.*无效的位地址/],
    ['sbit bare SFR without ^', '#include <reg52.h>\nsbit BAD = P2;\nvoid main(){}', /main\.c:2:.*P2\^0/],
    ['comma sbit missing =', '#include <reg52.h>\nsbit K1 = P3^1,\n K2;\nvoid main(){}', /main\.c:3:.*K2/],
    ['comma sbit trailing comma', '#include <reg52.h>\nsbit K1 = P3^1, ;\nvoid main(){}', /main\.c:2:.*多余逗号/],
    ['sbit missing semicolon', '#include <reg52.h>\nsbit K1 = P3^1\nvoid main(){}', /main\.c:2:.*缺少分号/],
    ['using out of range', '#include <reg52.h>\nvoid f(void) interrupt 1 using 4 {}\nvoid main(){}', /main\.c:2:.*0-3/],
    ['interrupt out of range', '#include <reg52.h>\nvoid f(void) interrupt 99 {}\nvoid main(){}', /main\.c:2:.*0-31/],
  ]) {
    const q = await build(src, { ok: false });
    const full = (q.message || '') + '\n' + q.log.join('\n');
    assert.match(full, expectRe, label + ' -> ' + full);
  }
  console.log('PASS multiline & parallel sbit/sfr/sfr16, interrupt/using, #line and negative checks');
}

// 3. Common intrinsics (<intrins.h>) & <absacc.h>.
{
  const r = await build(`#include <reg52.h>
#include <intrins.h>
#include <absacc.h>
sbit KEY1 = P3^1;
bit ready = 1;
volatile unsigned char c = 0x81, shift = 2;
volatile unsigned int w = 0x8001;
volatile unsigned long d = 0x80000001UL;
void main(void)
{
    _nop_();
    c = _crol_(c, 1);
    c = _cror_(c, 2);
    w = _irol_(w, 3);
    w = _iror_(w, 4);
    d = _lrol_(d, 1);
    d = _lror_(d, shift);
    if (_testbit_(KEY1)) P2 = 0x55;
    if (_testbit_(ready)) P2 = 0xAA;
    XBYTE[0x1234] = 0x5A;
    PBYTE[0x20] = DBYTE[0x30];
    P2 = CBYTE[0x0040];
    XVAR(unsigned int, 0x1240) = XWORD[0x0010];
    while (1) {}
}
`);
  assert.equal(r.log.length, 0, 'Expected zero warnings: ' + r.log.join('; '));
  assert.match(r.hex, /10B1/, '_testbit_(KEY1) compiles to atomic JBC 0xB1');
  assert.match(r.hex, /901234/, 'XBYTE[0x1234] loads DPTR = 0x1234');

  // Native SDCC mode also works with <intrins.h>.
  const nat = await build(
    `#include <8052.h>\n#include <intrins.h>\nvolatile unsigned long d = 1;\nvoid main(void){ d = _lrol_(d, 3); if (_testbit_(TF0)) P2 = 0; while(1){} }`,
    { compat: false },
  );
  assert.equal(nat.log.length, 0);
  assert.match(nat.hex, /108D/, '_testbit_(TF0) compiles to atomic JBC 0x8D');

  // Invalid _testbit_ non-lvalue rejected.
  await build('#include <reg52.h>\n#include <intrins.h>\nvoid main(void){ if (_testbit_(1)) P2 = 0; while(1){} }', {
    ok: false,
  });
  console.log('PASS intrins.h (_nop_/_crol_/_cror_/_irol_/_iror_/_lrol_/_lror_/_testbit_) and absacc.h');
}

// 4. _at_ absolute addressing (positive + negative + HEX semantics + #line).
{
  const r = await build(`#include <reg52.h>
#define XBUF_BASE 0x1000
unsigned char data dvar _at_ 0x30;
unsigned char idata ivar _at_ 0x80;
unsigned char pdata pvar _at_ 0x20;
unsigned char xdata
  xbuf[2][4]
  _at_
  (XBUF_BASE + 0x10);
unsigned char xdata * data p_in_data _at_ 0x32;
unsigned char xdata * xdata p_in_xdata _at_ 0x2000;
struct Box { unsigned char a; unsigned char b; };
struct Box xdata box _at_ 0x2100;
const unsigned char code rom_tbl[2] _at_ 0x0500 = {0xAB, 0xCD};
void main(void)
{
    dvar = 0x55;
    ivar = 0x66;
    pvar = 0x77;
    xbuf[0][0] = rom_tbl[0];
    p_in_data = &xbuf[0][0];
    p_in_xdata = p_in_data;
    box.a = *p_in_xdata;
    P2 = box.a;
    while (1) {}
}
`);
  assert.equal(r.log.length, 0);
  assert.match(r.hex, /:02050000ABCD/, 'code _at_ 0x0500 places 0xAB 0xCD at 0x0500');
  assert.match(r.hex, /753055/, 'data _at_ 0x30 = 0x55 emits MOV 0x30,#0x55');
  assert.match(r.hex, /901010/, 'xdata _at_ (0x1000+0x10) loads DPTR = 0x1010');

  const atLine = await build(
    `#include <reg52.h>
unsigned char xdata
  xbuf[4]
  _at_
  0x1000;
void main(void) {
    missing_line7 = 1;
    while (1) {}
}`,
    { ok: false },
  );
  assert.match(atLine.log.join('\n'), /main\.c:7:/);

  for (const [label, src, expectRe] of [
    ['data > 0x7F', 'unsigned char data v _at_ 0x80;\nvoid main(){}', /main\.c:1:.*data/],
    ['default small data > 0x7F', 'unsigned char v _at_ 0x80;\nvoid main(){}', /main\.c:1:.*data/],
    ['ptr-in-data > 0x7F', 'unsigned char xdata * p _at_ 0x1000;\nvoid main(){}', /main\.c:1:.*data/],
    ['idata > 0xFF', 'unsigned char idata v _at_ 0x100;\nvoid main(){}', /main\.c:1:.*idata/],
    ['pdata > 0xFF', 'unsigned char pdata v _at_ 0x100;\nvoid main(){}', /main\.c:1:.*pdata/],
    ['xdata > 0xFFFF', 'unsigned char xdata v _at_ 0x10000;\nvoid main(){}', /main\.c:1:.*xdata/],
    ['bit _at_', 'bit b _at_ 0x20;\nvoid main(){}', /main\.c:1:.*bit/],
    ['extern _at_', 'extern unsigned char xdata b[4] _at_ 0x1000;\nvoid main(){}', /main\.c:1:.*extern/],
    ['typedef _at_', 'typedef unsigned char xdata t _at_ 0x1000;\nvoid main(){}', /main\.c:1:.*typedef/],
    ['comma _at_', 'unsigned char xdata a _at_ 0x1000, b _at_ 0x1001;\nvoid main(){}', /main\.c:1:.*逗号并列/],
    ['non-const _at_', 'unsigned char xdata a _at_ bad_sym;\nvoid main(){}', /main\.c:1:.*非负整数常量/],
    ['negative _at_', 'unsigned char xdata a _at_ -1;\nvoid main(){}', /main\.c:1:.*非负整数常量/],
    ['struct member _at_', 'struct S { unsigned char x _at_ 0x30; };\nvoid main(){}', /error/i],
  ]) {
    const q = await build(src, { ok: false });
    const full = (q.message || '') + '\n' + q.log.join('\n');
    assert.match(full, expectRe, label + ' -> ' + full);
  }
  console.log('PASS _at_ absolute addressing across memory spaces, HEX semantics and rejections');
}

// 5. Keyword conflicts, unsupported boundaries, and preservation of valid C51 / strings / comments / XOR / native mode.
{
  const valid = await build(`#include <reg52.h>
#pragma small
// sbit BAD = P2^9; unsigned char bdata x; #pragma asm; int data = 1;
/* unsigned char far buf[4]; _at_ 0x99999; */
typedef unsigned char u8;
const char code literal[] = "sbit BAD=P2^9; data=1; #pragma large; _at_ 0x99999;";
u8 xdata *p_buf;
u8 * xdata p_in_x;
static bit flag_a = 0, flag_b = 1;
bit invert(bit);
bit invert(bit v) { return (bit)!v; }
void copy_one(u8 xdata *dst, const char code *src) small reentrant { *dst = (u8)*src; }
void main(void)
{
    unsigned char small = 1, large = 2, compact = 3, far = 4, alien = 5;
    u8 xdata out[2];
    p_buf = out;
    p_in_x = (u8 data *)0x30;
    copy_one(p_buf, literal);
    flag_a = invert(flag_b);
    P2 = (small ^ large) ^ (compact + far + alien + (u8)sizeof(bit));
    P2 ^= 0x01;
    while (1) {}
}
`);
  assert.equal(valid.log.length, 0);

  // Native mode allows C51 keywords like data/code as ordinary variable names.
  const nativeOk = await build(
    `#include <8052.h>\nvoid main(void){ unsigned char data = 1, code = 2, bit = 3; P2 = data + code + bit; while(1){} }`,
    { compat: false },
  );
  assert.equal(nativeOk.log.length, 0);

  for (const [label, src, expectRe] of [
    ['param data', '#include <reg52.h>\nvoid send(unsigned char data){ SBUF = data; }\nvoid main(){}', /main\.c:2:.*C51 keyword 'data'.*不能用作/],
    ['var code', 'void main(){\n  unsigned char code = 1;\n}', /main\.c:2:.*C51 keyword 'code'/],
    ['var xdata', 'void main(){ int xdata = 0; }', /main\.c:1:.*C51 keyword 'xdata'/],
    ['var idata', 'void main(){ int idata; }', /main\.c:1:.*C51 keyword 'idata'/],
    ['var pdata', 'void main(){ int pdata[2]; }', /main\.c:1:.*C51 keyword 'pdata'/],
    ['struct member data', 'struct S {\n  unsigned char data;\n};\nvoid main(){}', /main\.c:2:.*C51 keyword 'data'/],
    ['dot member data', 'void main(){\n  int s = 0;\n  s.data = 1;\n}', /main\.c:3:.*C51 keyword 'data'/],
    ['var bit', 'void main(){ unsigned char bit = 1; }', /main\.c:1:.*C51 keyword 'bit'/],
    ['typedef param bit', 'typedef unsigned char u8;\nvoid f(u8 bit){}\nvoid main(){}', /main\.c:2:.*C51 keyword 'bit'/],
    ['var reentrant', 'void main(){ int reentrant = 1; }', /main\.c:1:.*C51 keyword 'reentrant'/],
    ['var interrupt', 'void main(){ int interrupt = 1; }', /main\.c:1:.*C51 keyword 'interrupt'/],
    ['var using', 'void main(){ int using = 1; }', /main\.c:1:.*C51 keyword 'using'/],
    ['var sbit', 'void main(){ int sbit = 1; }', /main\.c:1:.*C51 keyword 'sbit'/],
    ['sbit named data', '#include <reg52.h>\nsbit data = P2^0;\nvoid main(){}', /main\.c:2:.*C51 keyword 'data'/],
    ['var _at_', 'void main(){ int _at_ = 1; }', /main\.c:1:.*C51 keyword '_at_'/],
    ['var inline', 'void main(){ unsigned char inline = 1; }', /main\.c:1:.*SDCC\/C11 keyword 'inline'/],
    ['var restrict', 'void main(){ unsigned char restrict = 1; }', /main\.c:1:.*SDCC\/C11 keyword 'restrict'/],
    ['expr data * 2', 'void main(){ int x = data * 2; }', /main\.c:1:.*C51 keyword 'data'/],
    ['enum code', 'enum E { A, code };\nvoid main(){}', /main\.c:1:.*C51 keyword 'code'/],
    ['bdata', 'unsigned char bdata flag;\nvoid main(){}', /main\.c:1:.*bdata.*不支持/],
    ['pragma asm', '#include <reg52.h>\nvoid main(){\n#pragma asm\nNOP\n#pragma endasm\n}', /main\.c:3:.*#pragma asm.*不支持/],
    ['pragma src', '#pragma src\nvoid main(){}', /main\.c:1:.*#pragma src.*不支持/],
    ['pragma large', '#pragma large\nvoid main(){}', /main\.c:1:.*#pragma large.*不支持/],
    ['pragma compact', '#pragma compact\nvoid main(){}', /main\.c:1:.*#pragma compact.*不支持/],
    ['func large', 'void f(void) large {}\nvoid main(){}', /main\.c:1:.*'large'.*不支持/],
    ['func compact', 'void f(void) compact {}\nvoid main(){}', /main\.c:1:.*'compact'.*不支持/],
    ['far space', 'unsigned char far buf[4];\nvoid main(){}', /main\.c:1:.*'far'.*不支持/],
    ['alien', 'alien void ext_fn(void);\nvoid main(){}', /main\.c:1:.*'alien'.*不支持/],
    ['sfr32', 'sfr32 BIG = 0x80;\nvoid main(){}', /main\.c:1:.*'sfr32'.*不支持/],
  ]) {
    const q = await build(src, { ok: false });
    const full = (q.message || '') + '\n' + q.log.join('\n');
    assert.match(full, expectRe, label + ' -> ' + full);
  }
  console.log('PASS keyword conflicts, unsupported boundaries, XOR/comment/string/native preservation');
}

// 6. Linker & assembler unitN -> original filename mapping.
{
  // main.c is NOT index 0; verify unit sorting never scrambles mapping.
  const undef = await build(
    {
      'sub/helper.c': 'extern void miss_bar(void);\nvoid helper(void){ miss_bar(); }',
      'src/main.c': 'extern void helper(void); extern void miss_foo(void);\nvoid main(void){ helper(); miss_foo(); while(1){} }',
    },
    { ok: false },
  );
  const uTxt = undef.log.join('\n');
  assert.match(uTxt, /module 'sub\/helper\.c'/);
  assert.match(uTxt, /module 'src\/main\.c'/);
  assert.ok(!/\bunit\d+\b/.test(uTxt), 'Leaked unitN: ' + uTxt);

  // Chinese filenames in linker diagnostics.
  const zh = await build(
    {
      '驱动/按键.c': 'extern void missing_key(void);\nvoid scan(void){ missing_key(); }',
      '主程序.c': 'extern void scan(void);\nvoid main(void){ scan(); while(1){} }',
    },
    { ok: false },
  );
  assert.match(zh.log.join('\n'), /module '驱动\/按键\.c'/);
  assert.ok(!/\bunit\d+\b/.test(zh.log.join('\n')));

  // Duplicate symbol lists both source files.
  const dup = await build(
    {
      'a/one.c': 'void dup_fn(void){}\nvoid main(void){ dup_fn(); while(1){} }',
      'b/two.c': 'void dup_fn(void){}',
    },
    { ok: false },
  );
  const dTxt = dup.log.join('\n');
  assert.match(dTxt, /Multiple definition of _dup_fn/);
  assert.match(dTxt, /a\/one\.c/);
  assert.match(dTxt, /b\/two\.c/);
  assert.ok(!/\bunit\d+\b/.test(dTxt));

  // Assembler error maps unit0.asm:line -> main.c (asm:line):.
  const asmErr = await build(
    { 'main.c': '#include <8052.h>\nunsigned char __data __at(0x200) v;\nvoid main(void){ v = 1; while(1){} }' },
    { ok: false, compat: false },
  );
  assert.match(asmErr.log.join('\n'), /main\.c \(asm:\d+\):/);
  assert.ok(!/\bunit\d+\b/.test(asmErr.log.join('\n')));

  // User symbol containing unit0 is untouched.
  const userSym = await build(
    { 'main.c': 'extern void my_unit0_fn(void);\nvoid main(void){ my_unit0_fn(); while(1){} }' },
    { ok: false },
  );
  assert.match(userSym.log.join('\n'), /_my_unit0_fn/);
  assert.match(userSym.log.join('\n'), /module 'main\.c'/);
  console.log('PASS linker & assembler unitN -> original filename mapping');
}

// 7. Soft-ISP injection + exact #line mapping + multiline sbit conflict detection.
{
  const softOk = await build(
    `#include <reg52.h>
#include <intrins.h>
sbit
LED1 = P2^0,
LED2 = P2^1;
void main(void)
{
    unsigned char x = 0xfe;
    while (1) {
        if (_testbit_(LED1)) LED2 = 0;
        x = _crol_(x, 1);
        _nop_();
    }
}
`,
    { soft: '11x12' },
  );
  assert.match(softOk.hex, /D54A495350A639C3/);
  assert.match(softOk.hex, /:0300230002/);

  // Line numbers remain exact with soft-ISP before, on, inside, after main, and in 2nd file.
  for (const [label, files, expectRe] of [
    [
      'before main',
      `#include <reg52.h>\nvoid f(void) {\n  bad_line3 = 1;\n}\nvoid main(void) { while(1){} }`,
      /main\.c:3:/,
    ],
    [
      'same line as main{',
      `#include <reg52.h>\nsbit\nLED = P2^0;\nvoid main(void) { bad_line4 = 1; while(1){} }`,
      /main\.c:4:/,
    ],
    [
      'inside main after multiline sbit',
      `#include <reg52.h>\nsbit\nLED1 = P2^0,\nLED2 = P2^1;\nvoid main(void) {\n  LED1 = 0;\n  bad_line7 = 1;\n  while(1){}\n}`,
      /main\.c:7:/,
    ],
    [
      '2nd file',
      {
        'main.c': '#include <reg52.h>\nvoid sub(void);\nvoid main(void){ sub(); while(1){} }',
        'sub.c': '#include <reg52.h>\nvoid sub(void){\n  bad_sub3 = 1;\n}',
      },
      /sub\.c:3:/,
    ],
  ]) {
    const q = await build(files, { ok: false, soft: '11x12' });
    assert.match(q.log.join('\n'), expectRe, label + ' -> ' + q.log.join('\n'));
  }

  // Soft-ISP still detects conflict on multiline sbit P3^1.
  const softConflict = await build(
    `#include <reg52.h>\nsbit\nTX_PIN = P3 ^ 1;\nvoid main(void){ TX_PIN = 0; while(1){} }`,
    { ok: false, soft: '11x12' },
  );
  assert.match(softConflict.message, /冲突/);
  console.log('PASS soft-ISP exact #line mapping, intrinsics and multiline conflict detection');
}

console.log('PASS all dev.5 C51 compatibility & diagnostic regression checks');
