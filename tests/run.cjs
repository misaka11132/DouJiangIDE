// Run with Node >= 18 and TypeScript 5.6.3. Never touches a USB device.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const ts = require('typescript');
const kit = {};
function load(name, imports = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../entry/src/main/ets/isp', name), 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2021,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText;
  const e = {};
  vm.runInThisContext('(function(exports,require){' + js + '\n})', { filename: name })(e, (key) => {
    if (!(key in imports)) throw Error('unknown import ' + key);
    return imports[key];
  });
  return e;
}
const H = load('Hex.ts');
const S = load('Stc.ts', { './Hex': H });
const { CH340 } = load('CH340.ets', { './Stc': S, '@kit.BasicServicesKit': kit });
const { parseHex } = H;
const { Programmer, Receiver, hostFrame, Target } = S;
const tests = [];
function test(label, fn) {
  tests.push([label, fn]);
}
function hexBytes(s) {
  return new Uint8Array(Buffer.from(s.replace(/\s+/g, ''), 'hex'));
}
function s16(a) {
  return a.reduce((q, x) => q + x, 0) & 65535;
}
function line(kind, addr, bytes) {
  const raw = [bytes.length, addr >> 8, addr & 255, kind, ...bytes];
  return ':' + Buffer.from([...raw, -s16(raw) & 255]).toString('hex') + '\n';
}
const eof = ':00000001FF\n';
const program = line(0, 0, [2, 0, 8, 0x80, 0xfe]);
const image = parseHex(program + eof);
test('Keil HEX with BOM / CRLF and sparse data', () => {
  const data = parseHex('\ufeff' + (program + line(0, 513, [3]) + eof).replaceAll('\n', '\r\n'));
  assert.equal(data.used, 6);
  assert.equal(data.length, 514);
  assert.equal(data.bytes.length, 1024);
  assert.equal(data.bytes[512], 255);
  assert.equal(data.bytes[513], 3);
});
test('8 KiB boundary, extended addresses, start records', () => {
  const data = parseHex(
    line(4, 0, [0, 0]) +
      program +
      line(2, 0, [1, 255]) +
      line(0, 15, [0x87]) +
      line(5, 0, [0, 0, 0, 0]) +
      eof,
  );
  assert.equal(data.bytes[8191], 0x87);
  assert.equal(data.bytes.length, 8192);
});
for (const [key, value] of Object.entries({
  bad_checksum: ':010000000000\n' + eof,
  extra: program + eof + eof,
  invalid_length: ':0200000000FE\n' + eof,
  empty: eof,
  missing_eof: program,
  missing_entry: line(0, 4, [12]) + eof,
  conflicting: program + line(0, 2, [3]) + eof,
  overrun: program + line(0, 8191, [1, 2]) + eof,
  high_address: program + line(4, 0, [0xff, 0xff]) + program + eof,
  malformed: 'not a hex file',
  invalid_kind: program + line(6, 0, []) + eof,
  blank: line(0, 0, [255]) + eof,
  over_limit: '0'.repeat(H.FILE_LIMIT + 1),
}))
  test('Reject ' + key, () => assert.throws(() => parseHex(value)));

// STC89C52RC 4.3C, reference capture in stcgal/doc/reverse-engineering/stc89c52rc.txt.
const oldRaw = hexBytes(
  '68 00 3B 00 25 E6 25 E6 25 E6 25 E6 25 E6 25 E6 25 E2 25 E6 43 43 FC F0 02 82' +
    ' 00'.repeat(31) +
    ' ED 16',
);
const newRaw = hexBytes(
  '46 b9 68 00 29 50 fd 84 1e 11 4d 05 8e 96 27 7c 04 47 01 7f 40 81 72 43 00 f0 51 05 80 00 ff ff ff ff 38 20 20 02 19 60 0d a0 16',
);
const oldStatus = [...oldRaw.slice(3, -2)];
const newStatus = [...newRaw.slice(5, -3)];
function packet(data, modern = false) {
  const temp = [104, 0, data.length + (modern ? 6 : 5), ...data];
  const c = s16(temp);
  if (modern) temp.push(c >> 8);
  return Uint8Array.from([70, 185, ...temp, c & 255, 22]);
}
test('Recorded legacy status, power-up noise, fragmented USB', () => {
  const rx = new Receiver();
  rx.feed(new Uint8Array([0, 0, 70, 185]));
  assert.equal(rx.take(true, false), undefined);
  for (let i = 0; i < oldRaw.length - 1; i++) {
    rx.feed(oldRaw.slice(i, i + 1));
    assert.equal(rx.take(true, false), undefined);
  }
  rx.feed(oldRaw.slice(-1));
  const t = new Target(rx.take(true, false));
  assert.equal(t.version, '4.3C');
  assert.equal(t.id, 0xf002);
  assert.equal(t.options, 252);
  assert.ok(t.hz > 19900000 && t.hz < 20100000);
});
test('Real 7.2.5C trace has F051, do not alias to F002', () => {
  const rx = new Receiver();
  rx.feed(newRaw);
  assert.throws(() => new Target(rx.take(true, false)), /F051/);
});
test('Legacy and modern command framing agrees with recorded packets', () => {
  assert.deepEqual(
    hostFrame(hexBytes('80 00 00 36 01 f0 02'), false),
    hexBytes('46 B9 6A 00 0C 80 00 00 36 01 F0 02 1F 16'),
  );
  assert.deepEqual(
    hostFrame(hexBytes('05 00 00 46 b9'), true),
    hexBytes('46 b9 6a 00 0b 05 00 00 46 b9 01 79 16'),
  );
});
test('Corrupt frame and invalid length rejected', () => {
  for (const bytes of [hexBytes('68 00 06 80 EF 16'), hexBytes('68 00 06 80 EE 00'), hexBytes('68 00 00')]) {
    const rx = new Receiver();
    rx.feed(bytes);
    assert.throws(() => rx.take(false, false));
  }
});
class Board {
  constructor(status = oldStatus) {
    this.status = status;
    this.modern = status[0] === 80;
    this.pending = [];
    this.commands = [];
    this.blocks = [];
    this.bad = '';
    this.erased = false;
    this.parity = false;
  }
  async evenParity() {
    this.parity = true;
  }
  async receive() {
    return new Uint8Array(this.pending.splice(0, 9));
  }
  async send(b) {
    if (b.length === 1) {
      assert.equal(b[0], 127);
      assert.equal(this.pending.length, 0);
      this.pending = [0, ...packet(this.status, this.modern)];
      return;
    }
    assert.equal(this.parity, this.modern);
    assert.equal(b[2], 106);
    assert.equal(b.length, 2 + b[4]);
    assert.equal(b.at(-1), 22);
    const end = b.length - (this.modern ? 3 : 2);
    const checksum = s16(b.slice(2, end));
    assert.equal(b[end], this.modern ? checksum >> 8 : checksum & 255);
    if (this.modern) assert.equal(b[end + 1], checksum & 255);
    const d = [...b.slice(5, end)];
    const cmd = d[0];
    this.commands.push(d);
    let reply = [cmd];
    if (cmd === 0xff || cmd === 0x82) return;
    if (this.bad === 'pong' && cmd === 128) reply = [0x77];
    if (cmd === 0x84 || cmd === 3) {
      this.erased = true;
      reply = [this.modern ? 3 : 128];
      if (this.bad === 'disconnect') throw Error('USB 已断开');
    }
    if (cmd === 0 || cmd === 34 || cmd === 2) {
      assert.ok(this.erased);
      const addr = this.modern ? d[1] * 256 + d[2] : d[3] * 256 + d[4];
      assert.equal(addr, this.blocks.length * 128);
      const page = d.slice(this.modern ? 5 : 7);
      assert.equal(page.length, 128);
      this.blocks.push(page);
      reply = this.modern ? [2, 84] : [128, (s16(page) + (this.bad === 'sum' ? 1 : 0)) & 255];
      if (this.bad === 'new-nak') reply = [2, 0];
    }
    if (cmd === 0x8d || cmd === 4) {
      this.option = d[this.modern ? 5 : 1];
      if (this.bad === 'config') reply = [0x01];
    }
    this.pending = [...packet(reply, this.modern)];
  }
}
function run(b, file, fn = () => {}) {
  const p = new Programmer(b, fn);
  return p.run(file);
}
test('Read-only check sends no erasing or writing commands', async () => {
  const b = new Board();
  await run(b);
  assert.deepEqual(
    b.commands.map((x) => x[0]),
    [143, 142, 128, 128, 128, 128, 130],
  );
  assert.equal(b.erased, false);
});
test('F002 6.6C full 8192-byte transfer with 64 block checksums', async () => {
  const data = parseHex(program + line(0, 8191, [7]) + eof);
  const status = oldStatus.slice();
  status[17] = 0x66;
  const b = new Board(status);
  let progress = 0;
  await run(b, data, (_s, _d, p) => {
    assert.ok(p >= progress);
    progress = p;
  });
  assert.equal(progress, 100);
  assert.deepEqual(b.blocks.flat(), [...data.bytes]);
  assert.equal(b.option, 252);
  assert.equal(b.commands.find((x) => x[0] === 132)[1], 32);
});
test('Synthetic F002 wide-checksum variant, preserves options', async () => {
  const status = newStatus.slice();
  status[21] = 2;
  const b = new Board(status);
  await run(b, image);
  assert.deepEqual(
    b.commands.map((x) => x[0]),
    [1, 5, 3, 34, 2, 2, 2, 4, 255],
  );
  assert.equal(b.option, 253);
  assert.deepEqual(b.blocks.flat(), [...image.bytes]);
});
test('Other chip and unreliable handshake stop before erase', async () => {
  for (const b of [new Board(newStatus), new Board([...oldStatus.slice(0, 21), 3]), new Board()]) {
    b.bad = 'pong';
    await assert.rejects(run(b, image));
    assert.equal(b.erased, false);
  }
});
test('User cancels before erase', async () => {
  const b = new Board();
  let p = new Programmer(b, (_t, _h, n) => {
    if (n === 8) p.cancel();
  });
  await assert.rejects(p.run(image), /取消/);
  assert.equal(b.erased, false);
});
for (const problem of ['sum', 'disconnect', 'config', 'new-nak'])
  test('No false success on ' + problem, async () => {
    const newer = newStatus.slice();
    newer[21] = 2;
    const b = new Board(problem === 'new-nak' ? newer : oldStatus);
    b.bad = problem;
    let progress = 0;
    await assert.rejects(
      run(b, image, (_t, _h, n) => {
        progress = n;
      }),
    );
    assert.notEqual(progress, 100);
    assert.ok(!b.commands.find((x) => x[0] === 130 || x[0] === 255));
  });
function sampleBoard(mode = 12, hz = 11059200) {
  const status = oldStatus.slice();
  status[17] = 0x66;
  status[19] = mode === 12 ? 0xfd : 0xfc;
  const ticks = Math.round((hz * 7) / (2400 * mode));
  for (let i = 1; i <= 15; i += 2) {
    status[i] = ticks >> 8;
    status[i + 1] = ticks & 255;
  }
  const b = new Board(status);
  const send = b.send.bind(b);
  b.frames = [];
  b.send = async (bytes) => {
    b.frames.push([...bytes]);
    if (b.frames.length === 1) assert.deepEqual([...bytes], S.SOFT_ISP);
    else await send(bytes);
  };
  return b;
}
test('Opt-in STC89C52RC trigger, correct 12T / 6T detection, normal checks and write', async () => {
  for (const [mode, hz, profile] of [
    [12, 11059200, '11x12'],
    [6, 11059200, '11x6'],
    [12, 12000000, '12x12'],
    [6, 12000000, '12x6'],
  ]) {
    const b = sampleBoard(mode, hz);
    const target = new Target(b.status);
    assert.equal(target.clockProfile(), profile);
    assert.match(target.info(), /软复位参考/);
    await new Programmer(b, () => {}, 0xf002, 2400, 2400, true, profile).run(image);
    assert.deepEqual(b.frames[1], [127]);
    assert.deepEqual(b.blocks.flat(), [...image.bytes]);
    assert.equal(b.option, b.status[19]);
  }
});
test('First install uses manual sync, validates the listener profile before erase', async () => {
  for (const mode of [12, 6]) {
    const b = new Board(sampleBoard(mode).status),
      events = [];
    const task = new Programmer(b, (title, detail) => events.push(title), 0xf002, 2400, 2400, false, '11x12');
    if (mode === 12) {
      await task.run(image);
      assert.ok(b.erased);
      assert.equal(task.detectedProfile, '11x12');
      assert.ok(events.at(-1).includes('已写入监听'));
    } else {
      await assert.rejects(task.run(image), /时钟不匹配/);
      assert.equal(b.erased, false);
      assert.equal(b.commands.length, 0);
    }
    assert.match(events[0], /首次写入/);
    assert.equal(task.acknowledged, false);
  }
});
test('Non-writing probe detects optional preamble, supports v2.0.1 too', async () => {
  for (const variant of ['split', 'combined', 'legacy']) {
    const b = sampleBoard(),
      events = [];
    const read = b.receive.bind(b);
    let tick = 0;
    b.receive = async () => {
      if (++tick === 1 && variant === 'split') return Uint8Array.of(0xa5);
      if (tick === 2 && variant === 'split') return Uint8Array.of(0x5a, ...(await read()));
      if (tick === 1 && variant === 'combined') return Uint8Array.of(0xa5, 0x5a, ...(await read()));
      return read();
    };
    const send = b.send.bind(b);
    b.send = async (bytes) => {
      if (bytes.length === 1 && b.pending.length && variant === 'split') return;
      await send(bytes);
    };
    const task = new Programmer(b, (s) => events.push(s), 0xf002, 2400, 2400, true, '', true);
    await task.run();
    assert.equal(task.acknowledged, variant !== 'legacy');
    assert.ok(events.at(-1).includes('未擦写'));
    assert.equal(b.erased, false);
    assert.equal(b.blocks.length, 0);
    assert.equal(task.detectedProfile, '11x12');
  }
  const b = sampleBoard();
  await assert.rejects(
    new Programmer(b, () => {}, 0xf002, 2400, 2400, true, '', true).run(image),
    /验证模式禁止/,
  );
  assert.equal(b.frames.length, 0);
});
test('Listener acknowledgement alone cannot authorize erase or prove ROM sync', async () => {
  const saved = Date.now;
  let t = 0;
  try {
    Date.now = () => (t += 180);
    for (const probe of [false, true]) {
      const events = [],
        b = sampleBoard();
      b.receive = async () => Uint8Array.of(0xa5, 0x5a);
      b.send = async () => {};
      const task = new Programmer(b, (s) => events.push(s), 0xf002, 2400, 2400, true, '', probe);
      await assert.rejects(task.run(probe ? undefined : image), /收到监听应答，但未等到 STC/);
      assert.ok(task.acknowledged);
      assert.equal(b.erased, false);
      assert.equal(
        events.some((s) => s.includes('尚未进入')),
        !probe,
      );
    }
  } finally {
    Date.now = saved;
  }
});
test('First-write timeout and read-only probe give different guidance and never erase', async () => {
  const saved = Date.now;
  let t = 0;
  try {
    Date.now = () => (t += 230);
    for (const probe of [true, false]) {
      const events = [],
        b = new Board();
      b.send = async () => {};
      const task = new Programmer(
        b,
        (s) => events.push(s),
        0xf002,
        2400,
        2400,
        probe,
        probe ? '' : '11x12',
        probe,
      );
      await assert.rejects(task.run(probe ? undefined : image), probe ? /验证未擦写/ : /首次写入超时/);
      assert.equal(b.erased, false);
      assert.equal(events.length, 1);
    }
  } finally {
    Date.now = saved;
  }
});
test('No erase for unsupported clock, incorrect soft profile or wrong chip', async () => {
  for (const b of [sampleBoard(6), sampleBoard(12, 16000000), sampleBoard(12, 12000000)]) {
    await assert.rejects(
      new Programmer(b, () => {}, 0xf002, 2400, 2400, true, '11x12').run(image),
      /时钟不匹配/,
    );
    assert.equal(b.erased, false);
    assert.equal(b.commands.length, 0);
  }
  assert.throws(() => new Programmer(new Board(), () => {}, 0xf001, 2400, 2400, true), /仅支持/);
  assert.throws(() => new Programmer(new Board(), () => {}, 0xf002, 4800, 2400, true), /2400/);
});
test('Soft cancellation before trigger sends no bytes', async () => {
  const b = sampleBoard();
  const task = new Programmer(
    b,
    (_, __, n) => {
      if (n === 2) task.cancel();
    },
    0xf002,
    2400,
    2400,
    true,
  );
  await assert.rejects(task.run(image), /取消/);
  assert.equal(b.frames.length, 0);
});
test('No soft reply offers one manual fallback and times out without erasing', async () => {
  const b = sampleBoard(),
    frames = [],
    events = [];
  b.receive = async () => new Uint8Array();
  b.send = async (bytes) => {
    frames.push([...bytes]);
  };
  const saved = Date.now;
  let now = 0;
  try {
    Date.now = () => (now += 300);
    const task = new Programmer(b, (s) => events.push(s), 0xf002, 2400, 2400, true);
    await assert.rejects(task.run(image), /未等到/);
    assert.equal(task.writing, false);
    assert.deepEqual(frames[0], S.SOFT_ISP);
    assert.ok(frames.slice(1).every((a) => a.length === 1 && a[0] === 127));
    assert.equal(events.filter((e) => e.includes('尚未收到 STC')).length, 1);
  } finally {
    Date.now = saved;
  }
});
test('Folder picker recurses only in granted tree, filters non-source and symlinks, rejects oversize', async () => {
  const disk = {
    '/granted': ['a', 'b', 'readme', 'outside.c', '.git'],
    '/granted/a': ['main.c', 'old.hex'],
    '/granted/b': ['main.c', 'inc'],
    '/granted/b/inc': ['led.h'],
  };
  let size = 2,
    closed = 0;
  const module = load('Documents.ets', {
    '@kit.ArkTS': {
      util: {
        Base64Helper: class {
          encodeToStringSync(b) {
            return Buffer.from(b).toString('base64');
          }
        },
      },
    },
    '@kit.CoreFileKit': {
      fileUri: {
        FileUri: class {
          constructor(uri) {
            assert.equal(uri, 'file://docs/granted');
            this.path = '/granted';
            this.name = 'C51';
          }
        },
      },
      fileIo: {
        OpenMode: { READ_ONLY: 0 },
        listFile: async (dir) => [...disk[dir]],
        lstat: async (f) => ({
          isSymbolicLink: () => f === '/granted/outside.c',
          isDirectory: () => !!disk[f],
          isFile: () => !disk[f],
        }),
        open: async (path) => ({ fd: path }),
        close: async () => {
          closed++;
        },
        stat: async () => ({ size }),
        read: async () => 2,
      },
      picker: {
        DocumentSelectMode: { FOLDER: 1 },
        DocumentSelectOptions: class {},
        DocumentViewPicker: class {
          async select(options) {
            assert.equal(options.selectMode, 1);
            return ['file://docs/granted'];
          }
        },
      },
    },
  });
  try {
    globalThis.canIUse = () => false;
    await assert.rejects(module.selectFolder({}), /ZIP/);
    globalThis.canIUse = () => true;
    const docs = await module.selectFolder({});
    assert.deepEqual(
      docs.map((x) => x.name),
      ['C51/a/main.c', 'C51/b/inc/led.h', 'C51/b/main.c'],
    );
    size = 600000;
    await assert.rejects(module.selectFolder({}), /文件过大/);
    assert.equal(closed, 4);
  } finally {
    delete globalThis.canIUse;
  }
});
function mockUSB() {
  const track = { released: 0, closed: 0, commands: [], bad: false };
  const device = {
    name: '1/2',
    vendorId: 0x1a86,
    productId: 0x7523,
    configs: [
      {
        interfaces: [
          {
            endpoints: [
              { address: 129, attributes: 3 },
              { address: 130, attributes: 2, maxPacketSize: 32 },
              { address: 2, attributes: 2 },
            ],
          },
        ],
      },
    ],
  };
  kit.usbManager = {
    getDevices: () => [device],
    connectDevice: () => ({}),
    hasRight: () => false,
    requestRight: async () => true,
    claimInterface: () => 0,
    releaseInterface: () => track.released++,
    closePipe: () => track.closed++,
    usbControlTransfer: async (_p, f) => {
      track.commands.push([f.bRequest, f.wValue, f.wIndex]);
      return track.bad ? -1 : f.wLength;
    },
    bulkTransfer: async (_p, ep, b) => {
      if (ep.address === 130) return -1;
      assert.equal(ep.address, 2);
      return b.length;
    },
  };
  return track;
}
test('USB endpoints, authorization, setup and cleanup', async () => {
  const t = mockUSB();
  const port = await CH340.open();
  await port.send(new Uint8Array([127]));
  await port.evenParity();
  port.close();
  port.close();
  assert.equal(t.released, 1);
  assert.equal(t.closed, 1);
  assert.deepEqual(t.commands[2], [0x9a, 0x1312, 0xd981]);
  assert.deepEqual(t.commands.at(-1), [0x9a, 0x2518, 0xdb]);
});
test('USB API exceptions report their stage and still close the claimed pipe', async () => {
  for (const [api, stage] of [['getDevices', /枚举/], ['requestRight', /授权/],
    ['connectDevice', /连接/], ['usbControlTransfer', /控制传输/], ['bulkTransfer', /接收/]]) {
    const t = mockUSB();
    kit.usbManager[api] = () => { throw Error('driver'); };
    await assert.rejects(CH340.open(), stage);
    const claimed = api.endsWith('Transfer') ? 1 : 0;
    assert.equal(t.closed, claimed);
    assert.equal(t.released, claimed);
  }
  const t = mockUSB();
  const port = await CH340.open();
  kit.usbManager.bulkTransfer = async () => { throw Error('driver'); };
  await assert.rejects(port.send(Uint8Array.of(1)), /发送/);
  kit.usbManager.releaseInterface = () => { throw Error('already removed'); };
  port.close();
  assert.equal(t.closed, 1);
});
test('Failed USB initialization closes pipe', async () => {
  const t = mockUSB();
  t.bad = true;
  await assert.rejects(CH340.open());
  assert.equal(t.released, 1);
  assert.equal(t.closed, 1);
});
test('No device, duplicate USB bridges and denied permission', async () => {
  mockUSB();
  const [dev] = kit.usbManager.getDevices();
  for (const a of [[], [dev, dev], [dev]]) {
    kit.usbManager.getDevices = () => a;
    kit.usbManager.requestRight = async () => false;
    await assert.rejects(CH340.open());
  }
});
test('No reply cannot reach erase', async () => {
  const b = new Board();
  b.receive = async () => new Uint8Array(0);
  b.send = async (b) => assert.equal(b.length, 1);
  const old = Date.now;
  let clock = 0;
  Date.now = () => (clock += 1000);
  try {
    await assert.rejects(run(b, image), /应答/);
    assert.equal(b.erased, false);
  } finally {
    Date.now = old;
  }
});
test('Simulated full file picker to CH340 to MCU session', async () => {
  const track = mockUSB();
  const board = new Board();
  const text = program + eof;
  const contents = Buffer.from(text);
  let closed = 0;
  const fsMock = {
    OpenMode: { READ_ONLY: 0 },
    open: async () => ({ fd: 15, name: 'TEST.HEX' }),
    stat: async () => ({ size: contents.length }),
    read: async (fd, b) => {
      new Uint8Array(b).set(contents);
      return contents.length;
    },
    close: async () => {
      closed++;
    },
  };
  const fw = load('Documents.ets', {
    '@kit.ArkTS': {
      util: {
        Base64Helper: class {
          encodeToStringSync(b) {
            return Buffer.from(b).toString('base64');
          }
        },
      },
    },
    '@kit.CoreFileKit': {
      fileIo: fsMock,
      picker: {
        DocumentSelectOptions: class {},
        DocumentViewPicker: class {
          async select() {
            return ['file://only-in-memory'];
          }
        },
      },
    },
  });
  const [item] = await fw.selectDocuments({});
  assert.equal(closed, 1);
  assert.equal(item.name, 'TEST.HEX');
  kit.usbManager.bulkTransfer = async (_p, ep, b) => {
    if (ep.address === 130) {
      const data = await board.receive();
      b.set(data);
      return data.length || -1;
    }
    await board.send(b);
    return b.length;
  };
  const port = await CH340.open();
  try {
    await run(port, parseHex(Buffer.from(item.body, 'base64').toString()));
  } finally {
    port.close();
  }
  assert.deepEqual(board.blocks.flat(), [...image.bytes]);
  assert.equal(track.closed, 1);
  fsMock.open = async () => ({ name: 'file.bin' });
  await assert.rejects(fw.selectDocuments({}), /HEX/);
  assert.equal(closed, 2);
  fsMock.open = async () => ({ name: 'bad.hex' });
  fsMock.read = async () => 1;
  await assert.rejects(fw.selectDocuments({}), /完整/);
  assert.equal(closed, 3);
});
test('Interleaved return frames retained', () => {
  const rx = new Receiver();
  rx.feed(hexBytes('46 b9 68 00 07 01 00 70 16 46 b9 68 00 07 05 00 74 16'));
  assert.deepEqual([...rx.take(false, true)], [1]);
  assert.deepEqual([...rx.take(false, true)], [5]);
  assert.equal(rx.pending(), false);
});
test('Corrupt boot status cannot trigger flash writes', async () => {
  const b = new Board();
  b.send = async (data) => {
    assert.equal(data.length, 1);
    b.pending = [...oldRaw];
    b.pending[27] ^= 1;
  };
  await assert.rejects(run(b, image), /校验/);
  assert.equal(b.erased, false);
});

for (const c of S.CHIPS) {
  test('Selected chip ' + c.name + ' accepts its own last code byte and echoes the ID', async () => {
    const status = oldStatus.slice();
    status[20] = c.id >> 8;
    status[21] = c.id & 255;
    const b = new Board(status),
      payload = parseHex(program + line(0, c.capacity - 1, [123]) + eof, c.capacity);
    const p = new Programmer(b, () => {}, c.id);
    await p.run(payload);
    assert.equal(b.blocks.length, c.capacity / 128);
    assert.deepEqual(b.commands[2].slice(-2), [c.id >> 8, c.id & 255]);
    assert.equal(b.commands.find((a) => a[0] === 132)[1], c.capacity / 256);
    assert.equal(b.blocks.at(-1).at(-1), 123);
    assert.throws(() => parseHex(program + line(0, c.capacity, [123]) + eof, c.capacity));
  });
}
test('Mismatch between two supported chips stops before handshake or erase', async () => {
  const b = new Board();
  await assert.rejects(new Programmer(b, () => {}, 0xf001).run(image), /实际检测/);
  assert.equal(b.erased, false);
  assert.deepEqual(b.commands, []);
});
test('A masked 32K file cannot be sent to an 8K target', async () => {
  const big = parseHex(program + line(0, 16000, [1]) + eof, 32768);
  const b = new Board();
  await assert.rejects(run(b, big), /容量/);
  assert.equal(b.erased, false);
});
test('Transfer speed probe temporarily returns to handshake baud', async () => {
  const b = new Board(),
    rates = [];
  b.setRate = async (n) => rates.push(n);
  await new Programmer(b, () => {}, 0xf002, 2400, 9600).run(image);
  assert.deepEqual(rates, [9600, 2400, 9600]);
  assert.equal(b.erased, true);
});
test('Failed speed transition never erases', async () => {
  const b = new Board();
  b.setRate = async () => {
    throw Error('baud failure');
  };
  await assert.rejects(new Programmer(b, () => {}, 0xf002, 2400, 9600).run(image), /baud/);
  assert.equal(b.erased, false);
});
test('CH340 variable rates, 7E2 and two exact bytes', async () => {
  const t = mockUSB();
  const transmitted = [];
  kit.usbManager.bulkTransfer = async (_p, ep, b) => {
    assert.equal(ep.address, 2);
    transmitted.push(...b);
    return b.length;
  };
  const port = await CH340.open(9600, 7, 'E', 2, true);
  assert.deepEqual(t.commands[2], [154, 0x1312, 0xb282]);
  assert.deepEqual(t.commands[3], [154, 0x0f2c, 0x0c]);
  assert.deepEqual(t.commands.at(-1), [154, 0x2518, 0xde]);
  await port.setRate(115200);
  assert.equal(t.commands.at(-2)[2], 0xcc83);
  await port.send(Uint8Array.of(0, 1));
  assert.deepEqual(transmitted, [0, 1]);
  port.close();
  await assert.rejects(port.send(Uint8Array.of(255)), /关闭/);
});
test('Unsupported serial configuration is rejected', async () => {
  mockUSB();
  await assert.rejects(CH340.open(1234));
  await assert.rejects(CH340.open(9600, 9));
  assert.throws(() => new Programmer(new Board(), () => {}, 0xf001, 1234, 9600));
  assert.throws(() => new Programmer(new Board(), () => {}, 0xffff));
});
(async () => {
  let n = 0;
  for (const [name, fn] of tests) {
    await fn();
    console.log('PASS', name);
    n++;
  }
  console.log('TOTAL', n);
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
