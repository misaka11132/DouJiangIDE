// SPDX-License-Identifier: GPL-3.0-or-later
// This worker extension is only loaded into a translation unit on explicit opt-in.
// STC89C52RC manual §2.2.5 and timer 2 baud generator. RX 2400 8N1.
// A full 8-byte match is a command from the attached serial host, not authentication.
function armSoftISP(src, clock, file) {
  const divisor = { '11x12': 144, '11x6': 288, '12x12': 156, '12x6': 313 }[clock];
  if (!Number.isInteger(divisor)) throw Error('软复位时钟配置无效。');
  const reload = 65536 - divisor;
  // Work on expanded SDCC tokens. Keep identical offsets for error and insertion points.
  const clean = src.replace(/^\s*#[^\n]*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/gm, (s) =>
    s.replace(/[^\n]/g, ' '),
  );
  const names = new Set([
    'SCON',
    'SBUF',
    'IE',
    'ES',
    'EA',
    'TI',
    'RI',
    'REN',
    'SM0',
    'SM1',
    'SM2',
    'T2CON',
    'TH2',
    'TL2',
    'RCAP2H',
    'RCAP2L',
    'TCLK',
    'RCLK',
    'TR2',
    'ET2',
    'P3',
    'P3_0',
    'P3_1',
    'RXD',
    'TXD',
    'ISP_CONTR',
  ]);
  const used = clean.replace(
    /__(sfr16|sfr|sbit)\s+__at\s*\(\s*(0x[0-9a-fA-F]+|\d+)\s*\)\s*(\w+)\s*;/g,
    (all, type, addr, symbol) => {
      const a = Number(addr);
      if (
        type === 'sbit'
          ? (a >= 0x98 && a <= 0x9f) || [0xac, 0xad, 0xaf, 0xb0, 0xb1].includes(a) || (a >= 0xc8 && a <= 0xcf)
          : [0x98, 0x99, 0xa8, 0xb0, 0xc8, 0xca, 0xcb, 0xcc, 0xcd, 0xe7].includes(a & 255)
      )
        names.add(symbol);
      return ' ';
    },
  );
  const conflicting =
    used.match(/\b__interrupt\s*\(\s*(?:0*[45]|0[xX]0*[45])\s*\)|\b__asm\b/)?.[0] ||
    used.match(/\b[A-Za-z_]\w*\b/g)?.find((word) => names.has(word) || word.startsWith('djisp_'));
  if (conflicting)
    throw Error(
      file + ' 使用了 ' + conflicting + '，可能与软复位监听冲突。请将「进入 ISP」改为手动后再编译。',
    );
  const main = /\bmain\s*\(\s*(?:void\s*)?\)\s*\{/.exec(clean);
  if (!main) return src;
  const offset = main.index + main[0].length;
  // No general command dispatch, Flash writes or user source edits. The ISP ROM
  // still handles the upload, and the host must verify its reply before erase.
  const helper = [
    '# 1 "soft-isp.generated.h"',
    '__sfr __at (0x98) djisp_sc;',
    '__sfr __at (0x99) djisp_buf;',
    '__sfr __at (0xc8) djisp_t2;',
    '__sfr __at (0xca) djisp_rl;',
    '__sfr __at (0xcb) djisp_rh;',
    '__sfr __at (0xcc) djisp_lo;',
    '__sfr __at (0xcd) djisp_hi;',
    '__sfr __at (0xe7) djisp_reset;',
    '__sbit __at (0x98) djisp_ri;',
    '__sbit __at (0x99) djisp_ti;',
    '__sbit __at (0xac) djisp_es;',
    '__sbit __at (0xaf) djisp_ea;',
    'static volatile unsigned char djisp_at;',
    'static const __code unsigned char djisp_key[]={0xd5,0x4a,0x49,0x53,0x50,0xa6,0x39,0xc3};',
    'void djisp_isr(void) __interrupt(4) {',
    '  unsigned char b;',
    '  volatile unsigned int wait;',
    '  djisp_ti=0;',
    '  if (!djisp_ri) return;',
    '  b=djisp_buf; djisp_ri=0;',
    '  if (b==djisp_key[djisp_at]) {',
    '    if (++djisp_at==sizeof(djisp_key)) {',
    '      djisp_at=0; djisp_ea=0;',
    // A diagnostic hint before the reset, never a substitute for the validated ROM frame.
    // Waits are bounded in case a peripheral was reconfigured while running.
    '      djisp_buf=0xa5; wait=4096; while(!djisp_ti && --wait) {}',
    '      djisp_ti=0; djisp_buf=0x5a; wait=4096; while(!djisp_ti && --wait) {}',
    '      wait=180; while(--wait) {}',
    '      djisp_t2=0; djisp_sc=0; djisp_reset=0x60;',
    '    }',
    '  } else djisp_at=(b==0xd5);',
    '}',
    'static void djisp_arm(void) {',
    '  djisp_es=0; djisp_t2=0; djisp_at=0;',
    '  djisp_rh=djisp_hi=' + (reload >> 8) + '; djisp_rl=djisp_lo=' + (reload & 255) + ';',
    '  djisp_sc=0x50; djisp_t2=0x34; djisp_es=1; djisp_ea=1;',
    '}',
  ].join('\n');
  return helper + '\n' + src.slice(0, offset) + ' djisp_arm(); ' + src.slice(offset);
}
