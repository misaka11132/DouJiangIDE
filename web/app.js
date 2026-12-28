// SPDX-License-Identifier: GPL-3.0-or-later
import { gunzipSync, strFromU8 } from 'fflate';
import {
  initIcons,
  initPanels,
  $,
  text,
  icon,
  el,
  on,
  toast,
  options,
  ask,
  log,
  panel,
  right,
  closeSides,
} from './ui.js';
import {
  starter,
  validSource,
  fresh,
  encode,
  decode64,
  base64,
  utf,
  archive,
  readProject,
} from './files.js';
import { startEditor } from './editor.js';
import { initSerial } from './serial.js';
import { CHIPS, BOOT_RATES, ISP_RATES, getChip } from '../entry/src/main/ets/isp/Stc.ts';
import { parseHex } from '../entry/src/main/ets/isp/Hex.ts';
initIcons();
initPanels();
let project = fresh(),
  native = false,
  started = false,
  reading = false,
  dirty = false,
  rev = 0,
  buildTask = null,
  firmware = null,
  isp = false;
let autoSave,
  uart,
  parts = '',
  incoming = [],
  workerURL,
  loadingNative = false;
let font = 16,
  night = false,
  draftParts = '';
const root = document.documentElement,
  article = document.querySelector('article');
const unpack = (id) => strFromU8(gunzipSync(decode64($(id).textContent)));
const chip = () => getChip(project.chip);
const post = (op, data = {}) => {
  if (!window.djDevice || typeof window.djDevice.post !== 'function') {
    toast('离线网页版可编译和导出 HEX，USB 功能请用鸿蒙应用。');
    return false;
  }
  try {
    window.djDevice.post(JSON.stringify({ op, ...data }));
    return true;
  } catch (e) {
    toast('系统接口调用失败 ' + e.message);
    return false;
  }
};
const editor = startEditor(
  $('editor'),
  (name, s) => {
    if (!name) return;
    project.files[name] = s;
    changed();
  },
  (l, c) => text('pos', '行 ' + l + '，列 ' + c),
);
function toastError(e) {
  const msg = e?.message || String(e);
  toast(msg);
  log(msg, 'err');
}
function save(show = false) {
  clearTimeout(autoSave);
  try {
    const content = JSON.stringify({ project, font, night });
    if (content.length > 1300000) throw Error('草稿过大，请用导出工程 ZIP 备份。');
    if (native) {
      if (!post('draft', { body: content })) throw Error('保存失败，请立即导出工程 ZIP。');
    } else {
      localStorage.setItem('doujiang.ide.v2', content);
      saved();
    }
    if (show) toast(native ? '正在保存本地草稿' : '已保存到本地草稿');
  } catch (e) {
    text('state', '请导出 ZIP 备份');
    if (show || native) toast('本地存储不可用，请导出工程 ZIP。');
  }
}
function saved() {
  if (dirty) return;
  text('state', '本地草稿已保存');
}
function schedule() {
  clearTimeout(autoSave);
  dirty = true;
  text('state', '正在编辑');
  autoSave = setTimeout(() => persist(), 500);
}
function persist(show = false) {
  dirty = false;
  save(show);
}
function prefs() {
  root.classList.toggle('dark', night);
  root.style.setProperty('--code', font + 'px');
  text('size', font);
  $('theme').replaceChildren(icon(night ? 'Sun' : 'Moon'));
  editor.resize();
}
function recover(content) {
  if (started) return;
  started = true;
  if (content)
    try {
      const state = JSON.parse(content),
        p = state.project;
      if (
        !p.files ||
        !Object.prototype.hasOwnProperty.call(p.files, p.active) ||
        Object.entries(p.files).some(([name, s]) => !validSource.test(name) || typeof s !== 'string')
      )
        throw Error();
      getChip(p.chip);
      project = p;
      font = Math.min(24, Math.max(12, +state.font || 16));
      night = !!state.night;
    } catch {
      toast('草稿无法读取，已打开新工程。');
    }
  prefs();
  loadProject(project, false);
  log('SDCC 4.2.0  ·  MCS-51  ·  离线编译器就绪', 'ok');
  log(content ? '恢复工程  ' + project.name : '已打开  ' + project.active + '    按 F7 编译');
  text('state', content ? '已恢复草稿' : '本地工程');
}
function changed() {
  rev++;
  if (firmware) {
    firmware = null;
    paintFirmware();
    log('工程已修改，已清除待烧录文件。', 'warn');
  }
  schedule();
  update();
}
function stopCompile() {
  if (!buildTask) return;
  clearTimeout(buildTask.timeout);
  buildTask.worker.terminate();
  buildTask = null;
  update();
}
function loadProject(p, saveIt = true) {
  stopCompile();
  project = p;
  $('chip').value = String(p.chip);
  $('language').value = p.compat ? '1' : '0';
  $('encoding').value = p.gbk ? '1' : '0';
  text('codec', p.gbk ? 'GBK' : 'UTF-8');
  text('title', p.name);
  $('title').title = p.name;
  text('footChip', chip().name);
  firmware = null;
  rev++;
  selectFile(p.active, true);
  paintFirmware();
  update();
  if (saveIt) persist();
}
function selectFile(name, reset = false) {
  if (!Object.prototype.hasOwnProperty.call(project.files, name)) return;
  project.active = name;
  editor.show(name, project.files[name], reset);
  drawFiles();
  closeSides();
  article.classList.remove('big');
  if (!reset) schedule();
}
function drawFiles() {
  $('files').replaceChildren();
  $('tabs').replaceChildren();
  for (const name of Object.keys(project.files)) {
    const row = el('div', 'file' + (name === project.active ? ' active' : ''));
    const ext = el('span', 'ext ' + name.slice(-1).toLowerCase(), name.slice(-1).toUpperCase());
    const file = el('button', 'fileName');
    file.append(ext, el('span', '', name));
    file.title = name;
    file.onclick = () => selectFile(name);
    const rename = el('button', 'icon'),
      del = el('button', 'icon');
    rename.title = '重命名';
    del.title = '删除';
    rename.append(icon('Pencil'));
    del.append(icon('Trash2'));
    rename.onclick = () => newFile(name);
    del.onclick = () => deleteFile(name);
    row.append(file, rename, del);
    $('files').append(row);
    const tab = el('button', name === project.active ? 'current' : '');
    tab.append(ext.cloneNode(true), name);
    tab.onclick = file.onclick;
    $('tabs').append(tab);
  }
  $('tabs').querySelector('.current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
async function newFile(old) {
  if (isp) return;
  const name = await ask(
    old ? '重命名文件' : '新建文件',
    '使用 .c 或 .h 扩展名。重命名后请同步修改引用。',
    '确定',
    old || 'module.c',
  );
  if (!name || name === old) return;
  if (!old && Object.keys(project.files).length >= 48) return toast('已达到 48 个文件的上限。');
  if (!validSource.test(name)) return toast('文件名支持中文、字母、数字、空格、点、横线与下划线。');
  if (Object.keys(project.files).some((x) => x !== old && x.toLowerCase() === name.toLowerCase()))
    return toast('已存在同名文件');
  project.files[name] = old ? project.files[old] : '';
  if (old) delete project.files[old];
  changed();
  selectFile(name, true);
}
async function deleteFile(name) {
  if (isp) return;
  if (Object.keys(project.files).length === 1) return toast('请至少保留一个文件。');
  if (!(await ask('删除 ' + name + '？', '只从当前草稿移除，已导出的文件不受影响。', '删除'))) return;
  delete project.files[name];
  changed();
  selectFile(name === project.active ? Object.keys(project.files)[0] : project.active, true);
}
async function newProject() {
  if (isp) return;
  const name = await ask('新建 C51 工程', '当前草稿会被替换，请先导出工程 ZIP。', '新建', 'C51_Project');
  if (!name) return;
  if (!/^[\w\u3400-\u9fff][\w .\u3400-\u9fff-]{0,50}$/.test(name)) return toast('请使用简短的项目名。');
  const p = fresh(name, '#include <reg52.h>\n\nvoid main(void)\n{\n    while (1) {\n    }\n}\n');
  p.chip = project.chip;
  loadProject(p);
  log('已新建  ' + name);
}
function write(name, data) {
  try {
    if (native) {
      post('save', { name, body: base64(data) });
      return;
    }
    const a = el('a', '');
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }));
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 20000);
  } catch (e) {
    toastError(e);
  }
}
function exportSource() {
  try {
    write(project.active, encode(project.files[project.active].replace(/\n/g, '\r\n'), project.gbk));
  } catch (e) {
    toastError(e);
  }
}
function exportArchive() {
  try {
    write(
      project.name.replace(/[^\w\u3400-\u9fff .-]/g, '_') + '.zip',
      archive(project, chip().capacity, firmware?.manual ? '' : firmware?.hex),
    );
  } catch (e) {
    toastError(e);
  }
}
function exportHex() {
  if (!firmware) return toast('请先编译工程或载入 HEX。');
  write('main.hex', utf(firmware.hex));
}
function openFiles(hexOnly = false) {
  if (isp || reading || buildTask) return;
  closeSides();
  parts = '';
  incoming = [];
  if (native) {
    reading = post('open');
    return;
  }
  $('picker').accept = hexOnly ? '.hex,.ihx' : '.c,.h,.uvproj,.zip,.hex,.ihx';
  $('picker').value = '';
  $('picker').click();
}
async function importFiles(items) {
  if (!items.length) return;
  if (isp || buildTask) return toast('请等待当前操作结束后重新打开。');
  try {
    const r = readProject(items);
    if (r.hex !== undefined) {
      firmware = null;
      paintFirmware();
      update();
      setFirmware(r.name, r.hex, true);
      right();
      log('已校验外部文件  ' + r.name + '  ·  ' + firmware.image.used + ' B', 'ok');
      return;
    }
    const p = r.project;
    let replace = true;
    const bare =
      Object.keys(project.files).length === 1 &&
      project.files['main.c'] === starter &&
      project.name === 'C51_Project';
    if (!bare || (!r.whole && !Object.keys(p.files).some((k) => /\.c$/i.test(k)))) {
      const choice = await ask(
        '导入 ' + p.name,
        '导入 ' + Object.keys(p.files).length + ' 个文件。替换会覆盖当前草稿，请先备份。',
        '替换工程',
        null,
        r.whole ? null : '添加到当前工程',
      );
      if (!choice) return;
      replace = choice !== 'alt';
    }
    if (!replace) {
      const existing = new Set(Object.keys(project.files).map((x) => x.toLowerCase()));
      if (Object.keys(p.files).some((x) => existing.has(x.toLowerCase())))
        throw Error('同名文件冲突，请先重命名。');
      Object.assign(project.files, p.files);
      changed();
      selectFile(p.active, true);
    } else {
      p.chip = project.chip;
      loadProject(p);
    }
    panel(false);
    log(
      '已导入  ' +
        p.name +
        '  ·  ' +
        Object.keys(p.files).length +
        ' 个文件  ·  ' +
        (p.gbk ? 'GBK' : 'UTF-8'),
      'ok',
    );
    if (r.device) log('工程目标 ' + r.device + '，按当前 C51 设置编译。烧录前请核对实物型号。', 'warn');
  } catch (e) {
    toastError(e);
  }
}
$('picker').onchange = async () => {
  const files = Array.from($('picker').files);
  if (files.reduce((sum, f) => sum + f.size, 0) > 2097152) return toast('导入上限为 2 MiB。');
  try {
    await importFiles(
      await Promise.all(
        files.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })),
      ),
    );
  } catch (e) {
    toastError(e);
  }
};
function paintFirmware() {
  const cap = chip().capacity,
    im = firmware?.image,
    bytes = im?.length || 0;
  text('fwName', firmware?.name || '等待编译');
  text(
    'fwInfo',
    im
      ? (firmware.manual ? '外部文件' : '当前工程') + ' · ' + im.used + ' B 有效数据'
      : '编译当前工程或载入 HEX',
  );
  $('used').style.width = (100 * bytes) / cap + '%';
  text('fwSize', bytes + ' B / ' + cap / 1024 + ' KiB   ·   ' + ((100 * bytes) / cap).toFixed(1) + '%');
}
function setFirmware(name, hex, manual) {
  const image = parseHex(hex, chip().capacity);
  firmware = { name, hex, image, manual, rev };
  paintFirmware();
  update();
}
function update() {
  const busy = !!uart?.busy();
  $('flash').title = native ? (firmware ? '烧录已选固件' : '先编译再确认烧录') : '导出已编译的 HEX';
  for (const id of [
    'chip',
    'boot',
    'rate',
    'language',
    'open',
    'pickHex',
    'openSide',
    'newProject',
    'newTab',
    'add',
  ])
    $(id).disabled = isp || !!buildTask;
  $('build').disabled = isp;
  $('build').title = buildTask ? '停止编译' : '编译当前工程  F7';
  text('compileLabel', buildTask ? '停止' : '编译');
  $('source').inert = isp;
  $('undo').disabled = $('redo').disabled = isp;
  $('detect').disabled = isp || busy || !!buildTask;
  $('exportHex').disabled = !firmware;
  $('burn').disabled = isp || busy || !firmware || !!buildTask;
  $('flash').disabled = !!buildTask || isp || (native && busy);
  text('flashLabel', native ? '烧录' : '导出 HEX');
  $('burn').hidden = !native;
  $('detect').hidden = !native;
  uart?.update();
}
function diag(s) {
  const m = s.match(/(?:^|\/)([^\/:\r\n]+\.[ch]):(\d+)[: ,]/i);
  const jump =
    m && Object.prototype.hasOwnProperty.call(project.files, m[1])
      ? () => {
          selectFile(m[1]);
          editor.jump(+m[2]);
        }
      : null;
  if (s.trim()) log(s, /error|undefined global|失败/i.test(s) ? 'err' : 'warn', jump);
}
function compile(thenFlash = false) {
  if (isp || reading) return;
  if (buildTask) {
    stopCompile();
    text('state', '已取消');
    log('已停止编译', 'warn');
    return;
  }
  closeSides();
  panel(false);
  article.classList.remove('big');
  persist();
  firmware = null;
  paintFirmware();
  update();
  const revision = rev,
    now = performance.now();
  $('output').replaceChildren();
  log('开始构建  ' + project.name + '  ·  ' + chip().name + '  ·  ' + (project.compat ? 'C51' : 'SDCC'));
  try {
    if (!workerURL)
      workerURL = URL.createObjectURL(new Blob([unpack('engine')], { type: 'text/javascript' }));
    const worker = new Worker(workerURL);
    buildTask = {
      worker,
      timeout: setTimeout(() => {
        stopCompile();
        log('编译超过 45 秒，已停止。请检查宏、头文件及工程大小。', 'err');
      }, 45000),
    };
    update();
    worker.onmessage = ({ data }) => {
      if (buildTask?.worker !== worker) return;
      if (data.status) {
        text('state', data.status);
        return;
      }
      stopCompile();
      data.log?.forEach(diag);
      if (revision !== rev) {
        log('编译期间源码已更改，结果已丢弃。请重新编译。', 'warn');
        text('state', '待重新编译');
        return;
      }
      if (!data.ok) {
        diag(data.message);
        text('state', '构建失败');
        return;
      }
      try {
        setFirmware('main.hex', data.hex, false);
        const im = firmware.image;
        log(
          '链接完成  ·  main.hex  ·  ' +
            im.used +
            ' B  ·  0000H – ' +
            (im.length - 1).toString(16).toUpperCase().padStart(4, '0') +
            'H',
        );
        log(
          '构建成功  ·  ' +
            ((performance.now() - now) / 1000).toFixed(2) +
            ' s  ·  ' +
            (native ? '可以烧录或导出 HEX' : '可导出 HEX'),
          'ok',
        );
        text('state', '构建成功');
        if (thenFlash === true && native && !document.hidden) program(true);
      } catch (e) {
        toastError(e);
        text('state', '构建失败');
      }
    };
    worker.onerror = (e) => {
      stopCompile();
      log('编译线程错误  ' + (e.message || '当前环境不支持本地 WebAssembly Worker。'), 'err');
      text('state', '构建失败');
    };
    worker.postMessage({ files: project.files, compat: project.compat, capacity: chip().capacity });
  } catch (e) {
    stopCompile();
    toastError(e);
    text('state', '构建失败');
  }
}
function stage(label, detail, n = 0, error = false) {
  text('stage', label);
  text('detail', detail);
  text('percent', n ? n + '%' : '');
  $('progress').style.width = n + '%';
  $('ispStatus').classList.toggle('error', error);
  $('cancel').hidden = !isp || n < 1 || n >= 12;
}
function program(write) {
  if (!native) return exportHex();
  if (isp || buildTask || reading || uart.busy()) return toast('请先关闭串口并等待当前操作完成。');
  if (write && (!firmware || firmware.rev !== rev)) {
    compile(true);
    return;
  }
  right();
  const data = { chip: project.chip, boot: +$('boot').value, rate: +$('rate').value };
  if (write) {
    data.body = firmware.hex;
    data.name = firmware.name;
  }
  isp = post(write ? 'flash' : 'detect', data);
  if (isp) {
    stage(write ? '等待确认' : '准备连接', write ? '确认后开始烧录。' : '等待 USB 授权。');
    update();
  }
}
function setupNative() {
  if (native || !window.djDevice || typeof window.djDevice.post !== 'function') return;
  native = true;
  text('usb', '等待 CH340');
  text('usbNote', '自动识别串口');
  stage('等待连接', '使用 USB 数据线连接 CH340。');
  loadingNative = post('ready');
  update();
}
window.djReceive = (kind, a = '', b = '', n = '0') => {
  switch (kind) {
    case 'native':
      setupNative();
      break;
    case 'draftPart':
      draftParts += a;
      break;
    case 'draft':
      loadingNative = false;
      recover(draftParts + a);
      draftParts = '';
      break;
    case 'saved':
      saved();
      break;
    case 'usb':
      text('usb', a);
      if (!isp && ['等待连接', '串口已接入'].includes($('stage').textContent))
        a.includes('已接入')
          ? stage('串口已接入', '可先检测芯片，检测不会擦写。')
          : stage('等待连接', '使用 USB 数据线连接 CH340。');
      document.querySelector('.signal').classList.toggle('ready', a.includes('已接入'));
      break;
    case 'progress':
      stage(a, b, +n);
      if (+n === 100 || +n === 3 || +n === 8 || +n === 12) log(a + '  ·  ' + b, +n === 100 ? 'ok' : '');
      break;
    case 'idle':
      isp = false;
      $('cancel').hidden = true;
      if ($('stage').textContent === '等待确认') stage('已取消', '未擦写。');
      update();
      break;
    case 'part':
      parts += a;
      break;
    case 'file':
      incoming.push({ name: a, data: decode64(parts) });
      parts = '';
      break;
    case 'opened':
      reading = false;
      importFiles(incoming);
      incoming = [];
      break;
    case 'export':
      if (a) toast('已导出 ' + a);
      break;
    case 'error': {
      if (['isp', 'flash', 'detect'].includes(b)) {
        isp = false;
        stage('操作中止', a, 0, true);
        update();
      }
      if (b === 'open') {
        reading = false;
        incoming = [];
        parts = '';
      }
      if (b === 'draft') text('state', '草稿未保存，请导出 ZIP');
      if (b === 'ready') recover('');
      toastError(Error(a));
      uart.receive(kind, a, b);
      break;
    }
    default:
      uart.receive(kind, a, b);
  }
};
options(
  'chip',
  CHIPS.map((c) => [c.id, c.name + '  ·  ' + c.capacity / 1024 + ' KiB']),
  0xf002,
);
options('boot', BOOT_RATES, 2400);
options('rate', ISP_RATES, 2400);
uart = initSerial(post, () => isp, update);
$('chip').onchange = () => {
  project.chip = +$('chip').value;
  text('footChip', chip().name);
  changed();
  paintFirmware();
  stage('型号已切换', chip().name + '  ·  请核对实物丝印。');
};
$('encoding').onchange = () => {
  project.gbk = !!+$('encoding').value;
  text('codec', project.gbk ? 'GBK' : 'UTF-8');
  schedule();
};
$('language').onchange = () => {
  project.compat = !!+$('language').value;
  changed();
};
on('build', () => compile());
on('flash', () =>
  native ? program(true) : firmware ? exportHex() : toast('先点「编译」，成功后再导出 HEX。'),
);
on('burn', () => program(true));
on('detect', () => program(false));
on('cancel', () => post('cancel'));
on('open', () => openFiles());
on('openSide', () => openFiles());
on('pickHex', () => openFiles(true));
on('save', () => persist(true));
on('exportHex', exportHex);
on('saveSource', exportSource);
on('saveZip', exportArchive);
on('add', () => newFile());
on('newTab', () => newFile());
on('newProject', newProject);
on('undo', editor.undo);
on('redo', editor.redo);
on('search', editor.search);
on('find', editor.search);
on('clear', () => {
  if ($('output').hidden) uart.clear();
  else $('output').replaceChildren();
});
on('theme', () => {
  night = !night;
  prefs();
  schedule();
});
on('smaller', () => {
  font = Math.max(12, font - 1);
  prefs();
  schedule();
});
on('bigger', () => {
  font = Math.min(24, font + 1);
  prefs();
  schedule();
});
on('about', async () => {
  const label = '豆浆IDE 2.0.0 · C51';
  const a = await ask(
    label,
    'SDCC 4.2.0 · MCS-51 / small\n编译和草稿均在本机完成。F7 编译，Ctrl+S 保存草稿，Ctrl+F 查找。打开 ZIP 可读取首个 Keil 4 目标的 C 文件与头文件。仅支持部分 C51 扩展，延时须实测。\n\nUSB 串口仅限鸿蒙应用和单个 CH340（1A86:7523）。下载会覆盖原程序，请提前备份。\n\n原创部分按 GPL-3.0-or-later 授权。',
    '开源许可',
  );
  if (a) ask(label, unpack('notices'), '关闭');
});
for (const b of document.querySelectorAll('[data-key]')) {
  b.onpointerdown = (e) => e.preventDefault();
  b.onclick = () => editor.type(b.dataset.key);
}
document.addEventListener(
  'keydown',
  (e) => {
    if (!$('veil').hidden || e.isComposing || e.repeat) return;
    const k = e.key.toLowerCase(),
      ctrl = e.ctrlKey || e.metaKey;
    if (k === 'f7') {
      e.preventDefault();
      compile();
    } else if (ctrl && k === 's') {
      e.preventDefault();
      e.shiftKey ? exportArchive() : persist(true);
    } else if (ctrl && k === 'o') {
      e.preventDefault();
      openFiles();
    } else if (ctrl && k === 'f') {
      e.preventDefault();
      editor.search();
    } else if (k === 'escape') closeSides();
  },
  true,
);
window.addEventListener('pagehide', () => {
  if (dirty) persist();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && dirty) persist();
});
function offline() {
  if (native || started) return;
  let value = '';
  try {
    value = localStorage.getItem('doujiang.ide.v2');
  } catch {}
  recover(value);
  text('usb', '离线网页版');
  text('usbNote', '仅编辑、编译与导出');
  stage('本地编译', '导出 HEX 后，用鸿蒙版连接 CH340 烧录。');
  $('connect').disabled = true;
  $('serialTab').hidden = true;
}
if (window.djDevice) setupNative();
else if (location.protocol === 'file:' || location.protocol.startsWith('http')) offline();
else setTimeout(() => (window.djDevice ? setupNative() : offline()), 650);
setTimeout(() => {
  if (!started) {
    recover('');
    if (loadingNative) toast('未能加载本地草稿，请重新启动应用。');
  }
}, 3000);
