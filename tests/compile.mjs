import { engine } from '../web/engine.mjs';
import { runInThisContext } from 'node:vm';
import assert from 'node:assert/strict';
import fs from 'node:fs';
let msg;
globalThis.self = {
  location: { href: 'blob:local' },
  postMessage: (m) => {
    msg = m;
  },
};
runInThisContext(engine(), { filename: 'engine.worker.js' });
const light = '#include "reg52.h"\nsbit LED1=P2^0;\nvoid main(void){ LED1=0; while(1){} }';
async function build(files, shouldPass = true, compat = true) {
  msg = null;
  await self.onmessage({
    data: { files: typeof files === 'string' ? { 'main.c': files } : files, compat, capacity: 8192 },
  });
  if (msg.ok !== shouldPass) console.error(msg);
  assert.equal(msg.ok, shouldPass);
  if (msg.ok)
    console.log(
      'OK',
      Object.keys(files).length,
      '→',
      msg.hex.length,
      'chars',
      msg.log.join(' ').slice(0, 160),
    );
  else console.log('Rejected', msg.message, msg.log.join(' ').slice(0, 160));
  return msg.hex;
}
const raw = process.argv[2] ? new TextDecoder('gb18030').decode(fs.readFileSync(process.argv[2])) : light;
const out = await build(raw);
assert.match(out, /C2A080FE/);
if (process.argv[3]) fs.writeFileSync(process.argv[3], out);
assert.match(await build(raw.replace('P2^0', 'P2^1')), /C2A180FE/);
assert.match(await build(raw.replace('LED1=0', 'LED1=1')), /D2A080FE/);
await build(
  '#include <REG52.H>\n#include<intrins.h>\nvoid main(){unsigned char x=0xfe;while(1){P2=x;x=_crol_(x,1);_nop_();}}',
);
await build('#include <reg51.h>\nvoid isr() interrupt 1 using 1 {TH0=0;}\nvoid main(){EA=1;while(1){}}');
await build({
  'foo.c': '#include "foo.h"\nvoid f(){P1=3;}',
  'main.c': '#include "FOO.H"\nvoid main(){f();while(1){}}',
  'foo.h': '#include "reg52.h"\nvoid f(void);',
});
await build(
  '#include <reg52.h>\nunsigned char code t[]={0x3f,0x06};sbit key=P3^1;void main(){while(1){P0=t[key];}}',
);
await build(
  '#include <reg52.h>\n#include <stdint.h>\nvoid main(){volatile uint16_t j=5;while(1){P2=j%3;j*=17;}}',
);
await build('#include <8051.h>\nvoid main(){P2_0=0;while(1){}}', true, false);
await build(light.replace('P2^0', 'P2^8'), false);
await build(light.replace('LED1=0', 'LED1='), false);
await build(light.replace('LED1=0', 'miss=1'), false);
await build(light.replace('reg52', 'missing'), false);
await build('extern void missing(void);void main(){missing();}', false);
console.log('PASS compiler checks');

// 2.0.1 folder paths and opt-in soft ISP.
const nested = {
  'src/main.c': '#include <reg52.h>\n#include "../inc/led.h"\nvoid main(){LED=0;while(1){}}',
  'inc/led.h': 'sbit LED=P2^0;',
};
assert.match(await build(nested), /C2A080FE/);
await build({ '../main.c': light }, false);
await build({ 'src/main.c': '#include "led.h"\nvoid main(){}', 'a/led.h': '', 'b/led.h': '' }, false);
async function softBuild(files, clock = '11x12', chip = 0xf002) {
  await self.onmessage({
    data: { files: typeof files === 'string' ? { 'main.c': files } : files, compat: true, soft: clock, chip },
  });
  return msg;
}
for (const choice of ['11x12', '11x6', '12x12', '12x6']) {
  const result = await softBuild(raw, choice);
  assert.ok(result.ok, JSON.stringify(result.log));
  assert.match(result.hex, /D54A495350A639C3/);
  assert.match(result.hex, /:0300230002/);
  if (choice === '11x12' && process.argv[4]) fs.writeFileSync(process.argv[4], result.hex);
}
assert.ok((await softBuild(nested)).ok);
assert.ok((await softBuild('#include <reg52.h>\nvoid main(){unsigned char i=0;while(1) P2=i++;}')).ok);
assert.equal((await softBuild(raw, '11x12', 0xf001)).ok, false);
assert.equal((await softBuild(raw, 'unknown')).ok, false);
for (const code of [
  'SCON=0x50;',
  'SBUF=0;',
  'T2CON=0;',
  'TH2=0;',
  'EA=0;',
  'P3_0=0;',
  'sbit SERIAL=P3^1;SERIAL=0;',
  'sfr mybuf=0x99; mybuf=0;',
]) {
  const q = await softBuild('#include <reg52.h>\nvoid main(){' + code + 'while(1){}}');
  assert.ok(!q.ok && q.message.includes('冲突'), code + JSON.stringify(q));
}
for (const n of [4, 5]) {
  const q = await softBuild({ 'main.c': light, 'isr.c': 'void isr(void) interrupt ' + n + ' {}' });
  assert.ok(!q.ok && q.message.includes('冲突'));
}
assert.ok(!out.includes('D54A495350A639C3'));
console.log(
  'PASS nested C includes and opt-in soft ISP, four profiles, conflict checks, no injection by default',
);
