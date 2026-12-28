// Runtime test of the real page controller with only ArkUI, the file chooser and the
// USB adapter replaced. No USB device needed. The ArkUI render tree is tested by Hvigor.
const fs = require('node:fs'),
  ts = require('typescript'),
  vm = require('node:vm'),
  assert = require('node:assert/strict'),
  path = require('node:path');
const ets = path.join(__dirname, '../entry/src/main/ets');
function load(file, imports, patch = (s) => s) {
  const src = patch(fs.readFileSync(path.join(ets, file), 'utf8'));
  const out = ts.transpileModule(src, {
    compilerOptions: { target: ts.ScriptTarget.ES2021, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInThisContext('(function(exports,require){' + out + '\n})', { filename: file })(exports, (id) => {
    if (!imports[id]) throw Error(id);
    return imports[id];
  });
  return exports;
}
const helpers = {
  util: {
    Base64Helper: class {
      encodeToStringSync(b) {
        return Buffer.from(b).toString('base64');
      }
      decodeSync(s) {
        return Uint8Array.from(Buffer.from(s, 'base64'));
      }
    },
    TextEncoder: class {
      encodeInto(s) {
        return new TextEncoder().encode(s);
      }
    },
  },
};
const disk = new Map();
const fileIo = {
  OpenMode: { CREATE: 1, WRITE_ONLY: 2, TRUNC: 4 },
  openSync: (fd) => ({ fd }),
  closeSync: () => {},
  writeSync(fd, d) {
    const b = Buffer.from(d);
    disk.set(fd, b);
    return b.length;
  },
  renameSync(a, b) {
    disk.set(b, disk.get(a));
    disk.delete(a);
  },
  accessSync: (f) => disk.has(f),
  readTextSync: (f) => disk.get(f).toString('utf8'),
};
const documents = load('isp/Documents.ets', { '@kit.ArkTS': helpers, '@kit.CoreFileKit': { fileIo } });
const H = load('isp/Hex.ts', {}),
  S = load('isp/Stc.ts', { './Hex': H });
const events = [],
  writes = [];
let pendingRx,
  closed = 0,
  opened = 0,
  dialog,
  openedArgs;
class Adapter {
  static async open(...args) {
    opened++;
    openedArgs = args;
    return new Adapter();
  }
  async receive() {
    await S.waitMs(5);
    const value = pendingRx;
    pendingRx = null;
    return value || new Uint8Array();
  }
  async send(bytes) {
    writes.push(...bytes);
  }
  close() {
    closed++;
  }
}
const listeners = {};
let darkInk = '',
  fullScreen = false;
const host = {
  async setWindowKeepScreenOn() {},
  async setWindowLayoutFullScreen(value) {
    fullScreen = value;
  },
  async setWindowSystemBarProperties(p) {
    darkInk = p.statusBarContentColor;
  },
  on(type, fn) {
    listeners[type] = fn;
  },
  off(type, fn) {
    if (listeners[type] === fn) delete listeners[type];
  },
  getWindowAvoidArea(mode) {
    return {
      topRect: { height: mode === 1 ? 60 : 20 },
      bottomRect: { height: mode === 2 ? 31 : 0 },
      leftRect: { width: mode === 1 ? 8 : 0 },
      rightRect: { width: 0 },
    };
  },
};
const win = {
  window: {
    getLastWindow: async () => host,
    AvoidAreaType: { TYPE_SYSTEM: 0, TYPE_CUTOUT: 1, TYPE_NAVIGATION_INDICATOR: 2 },
  },
};
class WebviewController {
  async runJavaScript(script) {
    // Only the JSON array from the native event crosses into page code.
    events.push(JSON.parse(script.slice(script.indexOf('...') + 3, -1)));
  }
}
const { Index } = load(
  'pages/Index.ets',
  {
    '@kit.ArkUI': win,
    '@kit.ArkWeb': { webview: { WebviewController } },
    '@kit.ArkTS': helpers,
    '../isp/CH340': { CH340: Adapter, usbLabel: () => 'CH340 已接入' },
    '../isp/Documents': documents,
    '../isp/Stc': S,
    '../isp/Hex': H,
  },
  (s) => s.replace('@Entry\n@Component\nstruct Index', 'export class Index').split('  build() {')[0] + '}',
);
async function until(ok) {
  for (let k = 0; k < 100; k++) {
    if (ok()) return;
    await S.waitMs(5);
  }
  throw Error('timeout');
}
(async () => {
  const page = new Index();
  page.getUIContext = () => ({
    getHostContext: () => ({ filesDir: 'private' }),
    showAlertDialog: (obj) => {
      dialog = obj;
    },
  });
  const call = (op, args = {}) => page.handle(JSON.stringify({ op, ...args }));
  await call('ready');
  await until(() => listeners.avoidAreaChange);
  assert.equal(fullScreen, true);
  assert.deepEqual(JSON.parse(events.find((x) => x[0] === 'safeArea')[1]), [60, 0, 31, 8]);
  await call('palette', { name: 'dark' });
  assert.equal(darkInk, '#FFFFFF');
  console.log('PASS fullscreen request, combined safe insets, system color contrast');
  const data = JSON.stringify({ text: '中文'.repeat(20000), special: '" \n </script> $applet' });
  await call('draft', { body: data });
  await call('ready');
  assert.equal(
    events
      .filter((q) => q[0] === 'draftPart')
      .map((q) => q[1])
      .join(''),
    data,
  );
  assert.equal(disk.size, 1);
  console.log('PASS native draft, exact Unicode, chunked transfer');
  const opt = {
    chip: 0xf002,
    body: ':03000000020000FB\n:00000001FF\n',
    name: 'main.hex',
    boot: 2400,
    rate: 2400,
  };
  await call('flash', { ...opt, body: 'invalid' });
  assert.equal(dialog, undefined);
  await call('flash', opt);
  assert.equal(opened, 0);
  assert.ok(dialog);
  dialog.primaryButton.action();
  assert.equal(opened, 0);
  assert.equal(page.pending, false);
  console.log('PASS malformed firmware rejected and no hardware access before confirm');
  const open = call('connect', { bits: 8, parity: 'N', stop: 1, rate: 115200 });
  await until(() => page.uart);
  assert.deepEqual(openedArgs, [115200, 8, 'N', 1, true]);
  await call('detect', opt);
  assert.equal(opened, 1);
  assert.equal(events.at(-1)[0], 'error');
  await call('send', { body: 'AAE=' });
  assert.deepEqual(writes, [0, 1]);
  pendingRx = Uint8Array.of(0, 255, 13, 10);
  await until(() => events.some((ev) => ev[0] === 'rx'));
  assert.equal(events.find((ev) => ev[0] === 'rx')[1], 'AP8NCg==');
  page.onPageHide();
  await open;
  assert.equal(closed, 1);
  assert.equal(page.occupied, '');
  console.log('PASS native TX/RX, ISP excluded while serial active, release on hide');
  page.onPageShow();
  await call('flash', opt);
  dialog.secondaryButton.action();
  await until(() => writes.length > 2);
  assert.equal(writes[2], 0x7f);
  await call('cancel');
  await until(() => page.occupied === '');
  assert.equal(closed, 2);
  assert.ok(writes.slice(2).every((v) => v === 0x7f));
  console.log('PASS confirmed start and cancellation before erase');
  writes.length = 0;
  await call('flash', { ...opt, soft: true, profile: '11x12' });
  assert.match(dialog.message, /软复位/);
  assert.equal(writes.length, 0);
  dialog.secondaryButton.action();
  await until(() => writes.length >= S.SOFT_ISP.length);
  await call('cancel');
  await until(() => page.occupied === '');
  assert.deepEqual(writes.slice(0, 8), S.SOFT_ISP);
  assert.ok(writes.slice(8).every((x) => x === 127));
  console.log('PASS native soft trigger only after explicit confirmation');
  writes.length = 0;
  await call('flash', { ...opt, profile: '11x12', soft: false });
  assert.match(dialog.message, /首次写入/);
  dialog.secondaryButton.action();
  await until(() => writes.length > 0);
  await call('cancel');
  await until(() => page.occupied === '');
  assert.ok(writes.every((byte) => byte === 0x7f));
  const before = opened;
  await call('flash', { ...opt, probe: true, soft: true });
  assert.equal(opened, before);
  assert.match(events.at(-1)[1], /禁止写入/);
  page.aboutToDisappear();
  assert.deepEqual(Object.keys(listeners), []);
  console.log('PASS first-write confirmation, no trigger, probe-write refused, clean shutdown');
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
