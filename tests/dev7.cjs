// SPDX-License-Identifier: GPL-3.0-or-later
// Dev.7 offline tests: smart ISP mode resolution, DTR/RTS safety & restore,
// staged rate negotiation & finite fallback, pre-erase recheck, post-write block check,
// and native bridge gating. Never touches a physical USB device.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const ts = require('typescript');

const kit = {};
function load(rel, imports = {}, patch = (s) => s) {
  const src = patch(fs.readFileSync(path.join(__dirname, '../entry/src/main/ets', rel), 'utf8'));
  const js = ts.transpileModule(src, {
    compilerOptions: { target: ts.ScriptTarget.ES2021, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInThisContext('(function(exports,require){' + js + '\n})', { filename: rel })(exports, (id) => {
    if (!(id in imports)) throw new Error('unknown import ' + id);
    return imports[id];
  });
  return exports;
}

const H = load('isp/Hex.ts');
const S = load('isp/Stc.ts', { './Hex': H });
const { CH340 } = load('isp/CH340.ets', { './Stc': S, '@kit.BasicServicesKit': kit });

function s16(a) {
  return a.reduce((q, x) => q + x, 0) & 65535;
}
function hexLine(kind, addr, bytes) {
  const raw = [bytes.length, addr >> 8, addr & 255, kind, ...bytes];
  return ':' + Buffer.from([...raw, -s16(raw) & 255]).toString('hex') + '\n';
}
const eof = ':00000001FF\n';
const image = H.parseHex(hexLine(0, 0, [2, 0, 8, 0x80, 0xfe]) + eof);

function makeStatus(mode = 12, hz = 11059200, id = 0xf002, ver = 0x66) {
  const s = new Array(53).fill(0);
  s[0] = 0;
  const ticks = Math.round((hz * 7) / (2400 * mode));
  for (let i = 1; i <= 15; i += 2) {
    s[i] = ticks >> 8;
    s[i + 1] = ticks & 255;
  }
  s[17] = ver;
  s[18] = 'C'.charCodeAt(0);
  s[19] = mode === 12 ? 0xfd : 0xfc;
  s[20] = id >> 8;
  s[21] = id & 255;
  return s;
}
function packet(data) {
  const temp = [0x68, 0, data.length + 5, ...data];
  const c = s16(temp);
  return Uint8Array.from([0x46, 0xb9, ...temp, c & 255, 0x16]);
}

class SimBoard {
  constructor({ status = makeStatus(), failRates = [], maxRate = 115200, coldWorks = true, dropOnWrite = false, badChecksum = false, corruptSync = false } = {}) {
    this.status = status;
    this.failRates = new Set(failRates);
    this.maxRate = maxRate;
    this.coldWorks = coldWorks;
    this.dropOnWrite = dropOnWrite;
    this.badChecksum = badChecksum;
    this.corruptSync = corruptSync;
    this.powered = true;
    this.pending = [];
    this.commands = [];
    this.blocks = [];
    this.rates = [];
    this.modemEvents = [];
    this.erased = false;
    this.eraseCount = 0;
    this.safeRestored = 0;
    this.coldPulses = 0;
    this.armed = !coldWorks ? false : true;
    this.currentRate = 2400;
    this.targetRate = 2400;
    this.expectingCmd = true;
  }
  async setRate(r) {
    this.rates.push(r);
    this.currentRate = r;
  }
  async evenParity() {}
  async coldStart(pulseMs = 150) {
    this.coldPulses++;
    this.modemEvents.push(['cut', pulseMs]);
    this.powered = false;
    await S.waitMs(5);
    this.powered = true;
    this.modemEvents.push(['restore']);
    this.armed = this.coldWorks;
    this.pending = [];
    this.currentRate = 2400;
  }
  async safeLines() {
    this.safeRestored++;
    this.modemEvents.push(['safe']);
  }
  async receive() {
    return new Uint8Array(this.pending.splice(0, 16));
  }
  async send(b) {
    if (b.length === 1 && b[0] === 0x7f) {
      if (!this.armed) return;
      if (this.corruptSync) {
        const p = packet(this.status);
        p[p.length - 2] ^= 1;
        this.pending = [...p];
        return;
      }
      this.pending = [0x00, ...packet(this.status)];
      return;
    }
    if (b[2] !== 0x6a || b.at(-1) !== 0x16) return;
    const end = b.length - 2;
    const d = [...b.slice(5, end)];
    const cmd = d[0];
    this.commands.push({ cmd, rate: this.currentRate, d });
    if (cmd === 0x82) return;
    if (cmd === 0x8f) {
      const hi = d[1], lo = d[2];
      const reload = (hi << 8) | lo;
      const div = 65536 - reload;
      const mode = (this.status[19] & 1) ? 12 : 6;
      const factor = mode === 12 ? 32 : 16;
      const hz = ((this.status[1] * 256 + this.status[2]) * 8 * 2400 * mode) / 56;
      const approx = Math.round(hz / factor / div);
      const nearest = S.ISP_RATES.reduce((a, c) => (Math.abs(c - approx) < Math.abs(a - approx) ? c : a));
      this.targetRate = nearest;
      if (nearest > this.maxRate || this.failRates.has(nearest)) {
        // Simulate unaccepted high speed: return no reply so Programmer falls back cleanly.
        return;
      }
      this.pending = [...packet([0x8f])];
      return;
    }
    if (cmd === 0x8e) {
      this.pending = [...packet([0x8e])];
      return;
    }
    if (cmd === 0x80) {
      this.pending = [...packet([0x80])];
      return;
    }
    if (cmd === 0x84) {
      this.erased = true;
      this.eraseCount++;
      if (this.dropOnWrite) throw new Error('模拟擦除中断');
      this.pending = [...packet([0x80])];
      return;
    }
    if (cmd === 0x00) {
      assert.ok(this.erased, 'write before erase');
      const page = d.slice(7);
      this.blocks.push(page);
      const sum = s16(page) & 255;
      this.pending = [...packet([0x80, this.badChecksum ? (sum ^ 1) : sum])];
      return;
    }
    if (cmd === 0x8d) {
      this.pending = [...packet([0x8d])];
    }
  }
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('supportsKeyReset is false for STC89 series and resolveEntryMode refuses key mode', () => {
  for (const c of S.CHIPS) {
    assert.equal(S.supportsKeyReset(c.id), false);
    assert.throws(() => S.resolveEntryMode('key', c.id, false, false, false), /按键复位/);
  }
});

test('smart mode never pulses modem lines on unknown device', () => {
  assert.equal(S.resolveEntryMode('smart', 0xf002, false, false, false), 'manual');
  assert.equal(S.resolveEntryMode('smart', 0xf002, false, true, false), 'cold');
  assert.equal(S.resolveEntryMode('smart', 0xf002, true, false, false), 'soft');
  assert.equal(S.resolveEntryMode('smart', 0xf002, true, true, false), 'soft');
  assert.equal(S.resolveEntryMode('cold', 0xf002, false, false, false), 'cold');
  assert.equal(S.resolveEntryMode('manual', 0xf002, false, true, false), 'manual');
});

test('CH340 coldStart sends active-low RTS# pulse and always restores safe idle lines', async () => {
  const cmds = [];
  let release = 0, close = 0;
  const dev = {
    name: '1/2', vendorId: 0x1a86, productId: 0x7523,
    configs: [{ interfaces: [{ endpoints: [{ address: 130, attributes: 2, maxPacketSize: 32 }, { address: 2, attributes: 2 }] }] }],
  };
  kit.usbManager = {
    getDevices: () => [dev],
    connectDevice: () => ({}),
    hasRight: () => true,
    requestRight: async () => true,
    claimInterface: () => 0,
    releaseInterface: () => release++,
    closePipe: () => close++,
    usbControlTransfer: async (_p, f) => { cmds.push([f.bRequest, f.wValue, f.wIndex]); return f.wLength; },
    bulkTransfer: async () => -1,
  };
  const port = await CH340.open(2400);
  const beforeSafe = cmds.length;
  // Normal safeLines on untouched port must NOT emit extra modem commands.
  await port.safeLines();
  assert.equal(cmds.length, beforeSafe);
  await port.coldStart(100);
  assert.deepEqual(cmds.slice(beforeSafe), [
    [0xa4, 0xffbf, 0], // DTR#=HIGH, RTS#=LOW -> cut power on compatible circuit
    [0xa4, 0xffff, 0], // DTR#=HIGH, RTS#=HIGH -> restore power
  ]);
  kit.usbManager.usbControlTransfer = async (_p, f) => {
    if (f.bRequest === 0xa4 && f.wValue === 0xffff) throw Error('USB restore failed');
    return f.wLength;
  };
  await assert.rejects(port.coldStart(100), /控制线已恢复/);
  port.close();
  assert.equal(release, 1);
  assert.equal(close, 1);
});

test('planRates matches clock feasibility and prefers remembered stable rate', () => {
  const r11 = S.planRates(11059200, 0xfd, false, 2400, 0);
  assert.equal(r11[0], 115200);
  assert.equal(r11.at(-1), 2400);
  assert.ok(r11.length <= 5);
  const r11Pref = S.planRates(11059200, 0xfd, false, 2400, 57600);
  assert.equal(r11Pref[0], 57600);
  assert.equal(r11Pref.at(-1), 2400);
  const r12 = S.planRates(12000000, 0xfd, false, 2400, 0);
  assert.ok(!r12.includes(115200) && !r12.includes(57600));
  assert.equal(r12[0], 38400);
  assert.equal(r12.at(-1), 2400);
});

test('read-only cold-start detect verifies frame, negotiates rate, never erases', async () => {
  const b = new SimBoard({ maxRate: 57600 });
  const events = [];
  const p = new S.Programmer(b, (s, d, n) => events.push({ s, d, n }), 0xf002, 2400, 115200, false, '', false, {
    entryMode: 'cold', coldVerified: true, autoRate: true, pulseMs: 120,
  });
  await p.run();
  const res = p.result();
  assert.equal(b.coldPulses, 1);
  assert.equal(b.erased, false);
  assert.ok(b.safeRestored >= 1);
  assert.equal(res.entryMode, 'cold');
  assert.equal(res.coldOk, true);
  assert.equal(res.verified, true);
  assert.equal(res.rate, 57600);
  assert.ok(res.fallbackCount >= 1);
  assert.ok(events.some((e) => e.s.includes('降级')));
  assert.ok(events.at(-1).s.includes('未擦写'));
});

test('cold-start first-time flash writes external-compatible image with pre-erase recheck and block check', async () => {
  const b = new SimBoard({ maxRate: 38400 });
  const events = [];
  const p = new S.Programmer(b, (s, d, n) => events.push({ s, d, n }), 0xf002, 2400, 115200, false, '', false, {
    entryMode: 'cold', coldVerified: true, autoRate: true,
  });
  await p.run(image);
  const res = p.result();
  assert.equal(b.coldPulses, 1);
  assert.equal(b.erased, true);
  assert.equal(res.rate, 38400);
  assert.equal(res.verifiedBlocks, res.totalBlocks);
  assert.equal(res.verified, true);
  assert.deepEqual(b.blocks.flat(), [...image.bytes]);
  assert.ok(events.some((e) => e.s.includes('擦写前复核')));
  assert.ok(events.at(-1).d.includes('不支持回读'));
});

test('smart mode on unknown board never pulses coldStart', async () => {
  const b = new SimBoard({ maxRate: 115200 });
  const p = new S.Programmer(b, () => {}, 0xf002, 2400, 2400, false, '', false, {
    entryMode: 'smart', coldVerified: false, autoRate: false,
  });
  await p.run();
  assert.equal(b.coldPulses, 0);
  assert.equal(b.safeRestored, 0);
  assert.equal(b.erased, false);
  assert.equal(p.result().entryMode, 'manual');
});

test('cold-start rejects missing permission and failed recovery before sync or erase', async () => {
  const b = new SimBoard();
  const make = (coldVerified) => new S.Programmer(b, () => {}, 0xf002, 2400, 2400, false, '', false, {
    entryMode: 'cold', coldVerified,
  });
  await assert.rejects(make(false).run(image), /未确认/);
  assert.equal(b.coldPulses, 0);
  b.coldStart = async () => { throw Error('invalid /private/adapter'); };
  b.safeLines = async () => { throw Error('restore failed'); };
  const p = make(true);
  await assert.rejects(p.run(image), /restore failed/);
  assert.match(p.diagnostic(), /控制线恢复失败/);
  assert.doesNotMatch(p.diagnostic(), /private|adapter/);
  assert.equal(b.erased, false);
  assert.equal(b.commands.length, 0);
});

test('mismatched detect cannot verify automatic restart for selected chip', async () => {
  const b = new SimBoard({ status: makeStatus(12, 11059200, 0xf001) });
  const p = new S.Programmer(b, () => {}, 0xf002, 2400, 2400, false, '', false, {
    entryMode: 'cold', coldVerified: true,
  });
  await p.run();
  assert.equal(p.result().coldOk, false);
  assert.match(p.diagnostic(), /已识别 F001/);
  assert.equal(b.erased, false);
});

test('cold-start timeout reports fallback and never erases while restoring safe lines', async () => {
  const saved = Date.now;
  let now = 0;
  try {
    Date.now = () => (now += 350);
    const b = new SimBoard({ coldWorks: false });
    const events = [];
    const p = new S.Programmer(b, (s) => events.push(s), 0xf002, 2400, 2400, false, '', false, {
      entryMode: 'cold', coldVerified: true, autoRate: true,
    });
    await assert.rejects(p.run(image), /自动冷启动未等到/);
    assert.equal(b.erased, false);
    assert.equal(b.coldPulses, 1);
    assert.ok(b.safeRestored >= 1);
    assert.equal(events.some((s) => s.includes('未收到自动冷启动应答')), true);
    assert.equal(p.result().coldOk, false);
    assert.match(p.diagnostic(), /已转手动等待/);
    assert.match(p.diagnostic(), /收到 0 B/);
  } finally {
    Date.now = saved;
  }
});

test('cancel before coldStart emits zero control pulses; cancel after restores safe lines', async () => {
  const b1 = new SimBoard();
  const p1 = new S.Programmer(b1, (_s, _d, n) => { if (n === 2) p1.cancel(); }, 0xf002, 2400, 2400, false, '', false, {
    entryMode: 'cold', coldVerified: true,
  });
  await assert.rejects(p1.run(image), /取消/);
  assert.equal(b1.coldPulses, 0);
  assert.equal(b1.erased, false);

  const b2 = new SimBoard();
  const p2 = new S.Programmer(b2, (_s, _d, n) => { if (n === 8) p2.cancel(); }, 0xf002, 2400, 2400, false, '', false, {
    entryMode: 'cold', coldVerified: true,
  });
  await assert.rejects(p2.run(image), /取消/);
  assert.equal(b2.coldPulses, 1);
  assert.ok(b2.safeRestored >= 1);
  assert.equal(b2.erased, false);
});

test('invalid frame, wrong chip, and all-rate failure never erase', async () => {
  const badFrame = new SimBoard({ corruptSync: true });
  await assert.rejects(new S.Programmer(badFrame, () => {}, 0xf002, 2400, 2400).run(image), /校验/);
  assert.equal(badFrame.erased, false);

  const wrongChip = new SimBoard({ status: makeStatus(12, 11059200, 0xf001) });
  await assert.rejects(new S.Programmer(wrongChip, () => {}, 0xf002, 2400, 2400).run(image), /实际检测/);
  assert.equal(wrongChip.erased, false);

  const saved = Date.now;
  let now = 0;
  try {
    const allFail = new SimBoard({ failRates: [115200, 57600, 38400, 19200, 9600, 4800, 2400] });
    allFail.receive = async () => new Uint8Array(allFail.pending.splice(0, 128));
    Date.now = () => (now += 400);
    await assert.rejects(
      new S.Programmer(allFail, () => {}, 0xf002, 2400, 115200, false, '', false, { autoRate: true }).run(image),
      /超时/,
    );
    assert.equal(allFail.erased, false);
  } finally {
    Date.now = saved;
  }
});

test('after erase begins, disconnect or bad checksum does not retry erase or report success', async () => {
  const drop = new SimBoard({ dropOnWrite: true });
  let progress = 0;
  const p1 = new S.Programmer(drop, (_s, _d, n) => { progress = n; }, 0xf002, 2400, 2400, false, '', false, { autoRate: true });
  await assert.rejects(p1.run(image), /中断/);
  assert.equal(drop.eraseCount, 1);
  assert.notEqual(progress, 100);
  assert.equal(p1.writing, true);
  assert.equal(p1.result().verified, false);

  const badSum = new SimBoard({ badChecksum: true });
  const p2 = new S.Programmer(badSum, () => {}, 0xf002, 2400, 2400);
  await assert.rejects(p2.run(image), /校验和/);
  assert.equal(badSum.eraseCount, 1);
  assert.equal(p2.result().verified, false);
});

test('native Index bridge rejects key mode, shows DTR/RTS confirm, and emits targetInfo', async () => {
  const events = [];
  let dialog, opened = 0, coldCalls = 0;
  const board = new SimBoard({ maxRate: 57600 });
  class Adapter {
    static async open() { opened++; return new Adapter(); }
    async receive(ms) { return board.receive(ms); }
    async send(b) { return board.send(b); }
    async setRate(r) { return board.setRate(r); }
    async evenParity() {}
    async coldStart(ms) { coldCalls++; return board.coldStart(ms); }
    async safeLines() { return board.safeLines(); }
    close() {}
  }
  const helpers = {
    util: {
      Base64Helper: class {
        encodeToStringSync(b) { return Buffer.from(b).toString('base64'); }
        decodeSync(s) { return Uint8Array.from(Buffer.from(s, 'base64')); }
      },
      TextEncoder: class { encodeInto(s) { return new TextEncoder().encode(s); } },
    },
  };
  const host = {
    async setWindowKeepScreenOn() {},
    async setWindowLayoutFullScreen() {},
    async setWindowSystemBarProperties() {},
    on() {}, off() {},
    getWindowAvoidArea() { return { topRect: { height: 0 }, bottomRect: { height: 0 }, leftRect: { width: 0 }, rightRect: { width: 0 } }; },
  };
  class WebviewController {
    async runJavaScript(script) { events.push(JSON.parse(script.slice(script.indexOf('...') + 3, -1))); }
  }
  const deviceInfo = { deviceType: 'phone' };
  globalThis.canIUse = () => true;
  const { Index } = load('pages/Index.ets', {
    '@kit.ArkUI': { window: { getLastWindow: async () => host, AvoidAreaType: { TYPE_SYSTEM: 0, TYPE_CUTOUT: 1, TYPE_NAVIGATION_INDICATOR: 2 } } },
    '@kit.BasicServicesKit': { deviceInfo },
    '@kit.ArkWeb': { webview: { WebviewController } },
    '@kit.ArkTS': helpers,
    '../isp/CH340': { CH340: Adapter, usbLabel: () => 'CH340 已接入' },
    '../isp/Documents': {
      selectDocuments: async () => [], selectFolder: async () => [], saveDocument: async () => false,
      shareDocument: async () => 'saved', readSharedUris: async () => [], hasIncomingUris: () => false,
      takeIncomingUris: () => [], loadDraft: () => '', saveDraft: () => {},
    },
    '../isp/Stc': S,
    '../isp/Hex': H,
  }, (s) => s.replace('@Entry\n@Component\nstruct Index', 'export class Index').split('  build() {')[0] + '}');

  const page = new Index();
  page.getUIContext = () => ({
    getHostContext: () => ({ filesDir: 'private', cacheDir: '/cache' }),
    showAlertDialog: (obj) => { dialog = obj; },
  });
  const call = (op, args = {}) => page.handle(JSON.stringify({ op, ...args }));
  await call('ready');

  const opt = { chip: 0xf002, body: ':03000000020000FB\n:00000001FF\n', name: 'main.hex', boot: 2400, rate: 115200 };
  await call('flash', { ...opt, entryMode: 'key' });
  assert.equal(dialog, undefined);
  assert.equal(opened, 0);
  const keyErr = events.find((e) => e[0] === 'error');
  assert.ok(keyErr);
  assert.match(keyErr[1], /按键复位/);

  await call('detect', { ...opt, entryMode: 'cold', coldVerified: false });
  assert.equal(opened, 0);
  assert.equal(coldCalls, 0);
  assert.match(events.at(-1)[1], /DTR\/RTS/);

  await call('flash', { ...opt, entryMode: 'cold', coldVerified: false });
  assert.equal(dialog, undefined);
  assert.equal(opened, 0);
  assert.equal(coldCalls, 0);
  assert.match(events.at(-1)[1], /DTR\/RTS/);

  await call('flash', { ...opt, entryMode: 'cold', coldVerified: true, autoRate: true });
  assert.match(dialog.message, /DTR\/RTS/);
  assert.match(dialog.message, /自动协商/);
  assert.equal(coldCalls, 0);
  dialog.secondaryButton.action();
  for (let i = 0; i < 120 && page.occupied !== ''; i++) await S.waitMs(15);
  assert.equal(coldCalls, 1);
  const report = events.find(e => e[0] === 'ispDiagnostic')[1];
  assert.match(report, /已识别 F002/);
  assert.ok(!report.includes(opt.name) && !report.includes(opt.body));
  const infoEvt = events.find((e) => e[0] === 'targetInfo');
  assert.ok(infoEvt);
  const parsed = JSON.parse(infoEvt[1]);
  assert.equal(parsed.verified, true);
  assert.equal(parsed.coldOk, true);
  assert.equal(parsed.rate, 57600);
  page.aboutToDisappear();
});

(async () => {
  let n = 0;
  for (const [name, fn] of tests) {
    await fn();
    console.log('PASS', name);
    n++;
  }
  console.log('DEV7 TOTAL', n);
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
