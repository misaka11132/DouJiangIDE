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
let shareMode = 'ok';
let savedCalls = 0;
const shareCalls = [];
const mockFiles = new Map();
let chosen = [], pickerOptions;
const fileIo = {
  OpenMode: { CREATE: 1, WRITE_ONLY: 2, TRUNC: 4, READ_ONLY: 0 },
  openSync: (fd) => ({ fd }),
  closeSync: () => {},
  mkdirSync: () => {},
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
  async open(uri) {
    const entry = mockFiles.get(uri);
    if (!entry) throw Error('missing mock file ' + uri);
    return { fd: uri, name: entry.name };
  },
  async stat(fd) {
    return { size: mockFiles.get(fd).data.length };
  },
  async read(fd, buf) {
    const data = mockFiles.get(fd).data;
    new Uint8Array(buf).set(data);
    return data.length;
  },
  async write(_fd, buf) {
    savedCalls++;
    return buf.byteLength;
  },
  async close(file) {
    mockFiles.get(file.fd).closed++;
  },
};
const documents = load('isp/Documents.ets', {
  '@kit.ArkTS': helpers,
  '@kit.CoreFileKit': {
    fileIo,
    fileUri: { getUriFromPath: (p) => 'file://share' + p },
    picker: {
      DocumentSaveOptions: class {},
      DocumentSelectOptions: class {},
      DocumentViewPicker: class {
        async select(opts) { pickerOptions = opts; return chosen; }
        async save() {
          return ['file://saved/out'];
        }
      },
    },
  },
});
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
const deviceInfo = { deviceType: 'phone' };
let usbStatus = 'CH340 已接入';
globalThis.canIUse = () => true;
const { Index } = load(
  'pages/Index.ets',
  {
    '@kit.ArkUI': win,
    '@kit.BasicServicesKit': { deviceInfo },
    '@kit.ArkWeb': { webview: { WebviewController } },
    '@kit.ArkTS': helpers,
    '../isp/CH340': { CH340: Adapter, usbLabel: () => usbStatus },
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
    getHostContext: () => ({
      filesDir: 'private',
      cacheDir: '/cache',
      async startAbility(want) {
        if (shareMode === 'fail') throw Error('no share target');
        shareCalls.push(want);
      },
    }),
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
  deviceInfo.deviceType = '2in1';
  await call('palette', { name: 'light' });
  assert.equal(darkInk, '#FFFFFF');
  deviceInfo.deviceType = 'phone';
  globalThis.canIUse = () => false;
  await call('palette', { name: 'light' });
  assert.equal(darkInk, '#FFFFFF');
  globalThis.canIUse = () => true;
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
  for (const state of ['等待 CH340', '请只接一块板', '后台']) {
    await call('flash', { ...opt, entryMode: 'cold', coldVerified: true });
    assert.equal(page.pending, true);
    if (state === '后台') {
      page.onPageHide();
      page.onPageShow();
    } else {
      usbStatus = state;
      page.refresh();
      usbStatus = 'CH340 已接入';
      page.refresh();
    }
    dialog.secondaryButton.action();
    assert.equal(opened, 0);
    assert.equal(page.pending, false);
    assert.equal(events.at(-1)[0], 'idle');
  }
  console.log('PASS disconnect, ambiguous USB and background invalidate pending write confirmation');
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
  // dev.4: shareDocument (system + fallback + invalid name rejection) and incoming Want URIs
  await call('share', { name: '../evil.c', body: 'YQ==' });
  assert.equal(events.at(-1)[0], 'error');
  await call('share', { name: 'notes.md', body: Buffer.from('# hi').toString('base64') });
  assert.equal(events.at(-1)[0], 'shared');
  assert.equal(events.at(-1)[1], 'system');
  assert.equal(shareCalls[0].action, 'ohos.want.action.sendData');
  assert.equal(shareCalls[0].type, 'text/markdown');
  shareMode = 'fail';
  mockFiles.set('file://saved/out', { name: 'notes.txt', data: Buffer.alloc(0), closed: 0 });
  await call('share', { name: 'notes.txt', body: Buffer.from('hi').toString('base64') });
  assert.equal(events.at(-1)[0], 'shared');
  assert.equal(events.at(-1)[1], 'saved');
  assert.equal(savedCalls, 1);
  const { zipSync } = require('../web/node_modules/fflate');
  const zip = zipSync({ 'main.c': Buffer.from('void main(void){}') });
  chosen = ['file://docs/archive'];
  const archive = { name: '示例.ZIP', data: zip, closed: 0 };
  mockFiles.set(chosen[0], archive);
  for (const zipOnly of [true, false]) {
    events.length = 0;
    await call('open', { zipOnly });
    assert.equal(pickerOptions.maxSelectNumber, zipOnly ? 1 : 48);
    assert.match(pickerOptions.fileSuffixFilters[0], /\.zip/);
    assert.equal(events.find(e => e[0] === 'part')[1], Buffer.from(zip).toString('base64'));
    assert.equal(events.find(e => e[0] === 'file')[1], archive.name);
    assert.equal(events.at(-1)[0], 'opened');
  }
  archive.data = Buffer.alloc(2097153);
  await call('open', { zipOnly: true });
  assert.match(events.at(-1)[1], /2 MiB/);
  archive.name = 'wrong.c';
  await call('open', { zipOnly: true });
  assert.match(events.at(-1)[1], /ZIP/);
  assert.equal(archive.closed, 4);
  archive.name = 'ok.zip';
  archive.data = zip;
  const read = fileIo.read;
  fileIo.read = async () => { throw Error('read failed'); };
  await call('open', { zipOnly: true });
  assert.match(events.at(-1)[1], /读取文件失败.*read failed/);
  assert.equal(archive.closed, 5);
  fileIo.read = read;
  const write = fileIo.writeSync;
  fileIo.writeSync = () => 0;
  await call('draft', { body: 'incomplete' });
  assert.match(events.at(-1)[1], /草稿未写完整/);
  assert.equal(documents.loadDraft({ filesDir: 'private' }), data);
  fileIo.writeSync = write;
  chosen = [];
  await call('open', { zipOnly: true });
  assert.equal(events.at(-1)[0], 'opened');
  console.log('PASS ZIP picker filters, original bytes, size/type limits and cancellation');
  // Queue incoming external URIs (bad scheme rejected, deduped, delivered as opened('external') after draft)
  mockFiles.set('file://ext/demo.md', { name: 'demo.md', data: Buffer.from('# external'), closed: 0 });
  documents.queueIncomingUris(['/etc/passwd', 'file://ext/demo.md', 'file://ext/demo.md']);
  assert.equal(documents.hasIncomingUris(), true);
  events.length = 0;
  await call('ready');
  await until(() => events.some((e) => e[0] === 'opened'));
  assert.deepEqual(events.find((e) => e[0] === 'opened'), ['opened', 'external', '', '0']);
  assert.equal(mockFiles.get('file://ext/demo.md').closed, 1);
  // Unsupported extension rejected cleanly
  mockFiles.set('file://ext/bad.exe', { name: 'bad.exe', data: Buffer.from('MZ'), closed: 0 });
  await assert.rejects(documents.readSharedUris(['file://ext/bad.exe']), /不支持/);
  assert.equal(mockFiles.get('file://ext/bad.exe').closed, 1);
  // EntryAbility Want URI capture across string, array, mixed array, null/undefined and non-string params
  const queuedBatches = [];
  const abilityMod = load('entryability/EntryAbility.ets', {
    '@kit.AbilityKit': { AbilityConstant: {}, UIAbility: class {}, Want: {} },
    '@kit.ArkUI': { window: {} },
    '../isp/Documents': { queueIncomingUris: (list) => queuedBatches.push(list) },
  });
  const ability = new abilityMod.default();
  const logged = [];
  const originalError = console.error;
  try {
    console.error = msg => logged.push(msg);
    ability.onWindowStageCreate({ loadContent() { throw Error('sync failure'); } });
    ability.onWindowStageCreate({ loadContent: async () => { throw Error('async failure'); } });
    await Promise.resolve();
    assert.equal(logged.length, 2);
    assert.match(logged[0], /sync failure/);
    assert.match(logged[1], /async failure/);
  } finally { console.error = originalError; }
  ability.onCreate({}, {});
  ability.onCreate({ uri: '', parameters: { 'ability.params.stream': '', 'ohos.aafwk.param.stream': null } }, {});
  ability.onCreate({ parameters: { 'ability.params.stream': 42, 'ohos.aafwk.param.stream': { bad: true } } }, {});
  ability.onCreate({ parameters: { 'ability.params.stream': true } }, {});
  assert.equal(queuedBatches.length, 0);
  ability.onCreate(
    {
      uri: 'file://ext/main.c',
      parameters: {
        'ability.params.stream': ['file://ext/a.h', 123, true, null, undefined, {}, '', 'content://ext/b.md'],
        'ohos.aafwk.param.stream': 'datashare://ext/c.hex',
      },
    },
    {},
  );
  ability.onNewWant({ parameters: { 'ability.params.stream': 'file://ext/single.txt' } }, {});
  ability.onNewWant(
    { parameters: { 'ohos.aafwk.param.stream': ['file://ext/x.zip', 0, false, 'file://ext/y.asm'] } },
    {},
  );
  assert.deepEqual(queuedBatches, [
    ['file://ext/main.c', 'file://ext/a.h', 'content://ext/b.md', 'datashare://ext/c.hex'],
    ['file://ext/single.txt'],
    ['file://ext/x.zip', 'file://ext/y.asm'],
  ]);
  console.log('PASS dev.4 share fallback, filename guard and external URI open isolation');
  page.aboutToDisappear();
  assert.deepEqual(Object.keys(listeners), []);
  console.log('PASS first-write confirmation, no trigger, probe-write refused, clean shutdown');
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
