// SPDX-License-Identifier: GPL-3.0-or-later
import { gunzipSync, strFromU8 } from 'fflate';
import {
  initIcons,
  restoreLayout,
  getLayout,
  initMenus,
  dismissMenu,
  themes,
  initLogs,
  setFocus,
  showTree,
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
  validPath,
  validFolder,
  validDirPath,
  safeTitle,
  uniqueName,
  basename,
  checkFolder,
  checkCompileScope,
  checkSpace,
  MAX_IMPORT_FILES,
  workspaceArchive,
  fresh,
  encode,
  decode64,
  base64,
  utf,
  archive,
  readFolders,
} from './files.js';
import {
  keyOf,
  scopeKeyOf,
  underScope,
  locate,
  detectProjects,
  resolveProjectScope,
  scopeFiles,
  getProjectConfig,
  setProjectConfig,
  autoFoldLargeFolder,
  decodeWorkspace,
  appendFolders,
  drawWorkspace,
} from './workspace.js';
import { startEditor } from './editor.js';
import { initSerial } from './serial.js';
import { CHIPS, BOOT_RATES, ISP_RATES, getChip } from '../entry/src/main/ets/isp/Stc.ts';
import { parseHex } from '../entry/src/main/ets/isp/Hex.ts';
initIcons();
let project = fresh(),
  folders = [project],
  tabs = [],
  folded = new Set(),
  active = '',
  activeScope = '',
  scopeMode = 'auto',
  native = false,
  started = false,
  reading = false,
  openingWholeTree = false,
  dirty = false,
  rev = 0,
  buildSeq = 0,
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
  palette = 'mint',
  installed = false,
  detected = '',
  transfer = null,
  draftParts = '';
const SOFT_PROFILES = ['11x12', '11x6', '12x12', '12x6'];
let ispPrefs = { chip: 0xf002, boot: 2400, rate: 2400, soft: '' };
function normalizeIspPrefs(raw, fallback) {
  const chipId = CHIPS.some((c) => c.id === +raw?.chip)
    ? +raw.chip
    : CHIPS.some((c) => c.id === +fallback?.chip)
      ? +fallback.chip
      : 0xf002;
  const boot = BOOT_RATES.includes(+raw?.boot) ? +raw.boot : 2400;
  const rate = ISP_RATES.includes(+raw?.rate) ? +raw.rate : 2400;
  const candidate = typeof raw?.soft === 'string' ? raw.soft : fallback?.soft || '';
  const soft = chipId === 0xf002 && SOFT_PROFILES.includes(candidate) ? candidate : '';
  return { chip: chipId, boot, rate, soft };
}
const root = document.documentElement,
  article = document.querySelector('article');
const unpack = (id) => strFromU8(gunzipSync(decode64($(id).textContent)));
const chip = () => getChip(project.chip);
const activeScopeKey = () => scopeKeyOf(project, activeScope);
const activeConfig = () => getProjectConfig(project, activeScope);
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
    if (!name || name !== active) return;
    project.files[project.active] = s;
    changed();
  },
  (l, c) => text('pos', '行 ' + l + '，列 ' + c),
  () => {
    const files = scopeFiles(project, activeScope);
    const prefix = activeScope ? activeScope + '/' : '';
    const rel = prefix && project.active.startsWith(prefix) ? project.active.slice(prefix.length) : project.active;
    return { name: activeScopeKey(), files, active: Object.hasOwn(files, rel) ? rel : '' };
  },
);
function toastError(e) {
  const msg = e?.message || String(e);
  toast(msg);
  log(msg, 'err');
}
function save(show = false) {
  clearTimeout(autoSave);
  try {
    const content = JSON.stringify({
      folders,
      current: project.name,
      activeKey: active,
      tabs,
      folded: [...folded],
      font,
      palette,
      layout: getLayout(),
      isp: ispPrefs,
      views: editor.snapshot(),
    });
    if (content.length > 1300000) throw Error('草稿过大，请导出工作区 ZIP。');
    if (native) {
      if (!post('draft', { body: content })) throw Error('保存失败，请立即备份工作区 ZIP。');
    } else {
      localStorage.setItem('doujiang.ide.v2', content);
      saved();
    }
    if (show) toast(native ? '正在保存本地草稿' : '已保存到本地草稿');
  } catch (e) {
    text('state', '请导出 ZIP 备份');
    if (show || native) toast('本地存储不可用，请备份工作区 ZIP。');
  }
}
function saved() {
  if (dirty || buildTask) return;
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
  const dark = themes.find((t) => t[0] === palette)?.[2] || false;
  root.classList.toggle('dark', dark);
  root.dataset.palette = palette;
  for (const b of $('themes').querySelectorAll('button'))
    b.setAttribute('aria-pressed', b.dataset.theme === palette);
  if (native) post('palette', { name: dark ? 'dark' : 'light' });
  root.style.setProperty('--code', font + 'px');
  text('size', font);
  editor.resize();
}
function recover(content) {
  if (started) return;
  started = true;
  let first = project.active;
  if (content)
    try {
      const state = JSON.parse(content);
      const w = decodeWorkspace(state, getChip);
      ({ project, folders, tabs, folded } = w);
      first = w.active;
      font = Math.min(24, Math.max(12, +state.font || 16));
      palette = themes.some((t) => t[0] === state.palette) ? state.palette : state.night ? 'night' : 'mint';
      ispPrefs = normalizeIspPrefs(state.isp, project);
      editor.restoreViews(state.views);
      restoreLayout(state.layout);
    } catch {
      ispPrefs = normalizeIspPrefs(null, project);
      toast('草稿无法读取，请导入备份。');
    }
  else ispPrefs = normalizeIspPrefs(null, project);
  prefs();
  applyFolder(project);
  if (first) selectFile(first, project, true);
  else drawFiles();
  log('SDCC 4.2.0  ·  MCS-51  ·  离线编译器就绪', 'ok');
  log(content ? '恢复工作区  ' + project.name : '已打开  ' + project.active + '    按 F7 编译');
  text('state', content ? '已恢复草稿' : '本地工作区');
}
function changed() {
  rev++;
  if (firmware) {
    firmware = null;
    paintFirmware();
    log('编译内容已更改，已清除待烧录文件。', 'warn');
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
function drawScopeSelect() {
  const sel = $('scopeSelect');
  if (!sel) return;
  const { scope: autoScope } = resolveProjectScope({ ...project, projectMode: 'auto' }, project.active);
  const autoLabel = scopeKeyOf(project, autoScope);
  const items = [new Option('自动 · ' + autoLabel, '__auto__')];
  for (const f of folders) {
    const detected = detectProjects(f);
    for (const sc of detected) items.push(new Option(scopeKeyOf(f, sc), f.name + '\0' + sc));
    if (f.projectMode === 'manual' && !detected.includes(f.manualProject || '')) {
      const m = f.manualProject || '';
      items.push(new Option(scopeKeyOf(f, m) + '（手动）', f.name + '\0' + m));
    }
  }
  sel.replaceChildren(...items);
  sel.value = scopeMode === 'manual' ? project.name + '\0' + activeScope : '__auto__';
}
function applyFolder(p, filePath = p.active) {
  p.chip = ispPrefs.chip;
  p.soft = ispPrefs.chip === 0xf002 ? ispPrefs.soft : '';
  const resolved = resolveProjectScope(p, filePath);
  const prevKey = activeScopeKey();
  const nextKey = scopeKeyOf(p, resolved.scope);
  const scopeChanged = p !== project || resolved.scope !== activeScope;
  project = p;
  activeScope = resolved.scope;
  scopeMode = resolved.mode;
  if (scopeChanged) {
    stopCompile();
    firmware = null;
    rev++;
    $('output').replaceChildren();
    log(
      '当前编译项目  ' +
        nextKey +
        '  ·  ' +
        getChip(p.chip).name +
        (scopeMode === 'manual' ? '  ·  手动指定' : '  ·  自动识别'),
    );
    if (native && prevKey !== nextKey) stage('等待操作', '已切换编译项目，请确认目标型号。');
  }
  const cfg = activeConfig();
  $('chip').value = String(p.chip);
  $('boot').value = p.soft ? '2400' : String(ispPrefs.boot);
  $('rate').value = String(ispPrefs.rate);
  $('language').value = cfg.compat ? '1' : '0';
  $('encoding').value = cfg.gbk ? '1' : '0';
  text('codec', cfg.gbk ? 'GBK' : 'UTF-8');
  text('footChip', chip().name);
  drawScopeSelect();
  paintFirmware();
}
function pinScope(folder, dirPath) {
  if (isp || buildTask || !folders.includes(folder)) return;
  if (dirPath === null) {
    folder.projectMode = 'auto';
    folder.manualProject = '';
    toast('已恢复自动识别编译项目');
  } else {
    folder.projectMode = 'manual';
    folder.manualProject = dirPath;
    toast('已指定编译项目：' + scopeKeyOf(folder, dirPath));
  }
  const targetFile = folder === project && active ? project.active : folder.active;
  applyFolder(folder, targetFile);
  drawFiles();
  schedule();
}
function selectFile(name, p = project, initial = false) {
  if (isp || !folders.includes(p) || !Object.hasOwn(p.files, name)) return;
  const key = keyOf(p, name);
  if (!tabs.includes(key)) tabs.push(key);
  if (key !== active) {
    p.active = name;
    applyFolder(p, name);
    active = key;
    editor.show(key, p.files[name]);
    $('editor').hidden = false;
    editor.resize();
  }
  if (!initial) {
    let prefix = p.name;
    for (const part of name.split('/')) {
      folded.delete(prefix + '/');
      folded.delete(prefix);
      prefix += '/' + part;
    }
    closeSides();
    article.classList.remove('big');
    schedule();
  }
  drawFiles();
}
function drawFiles() {
  drawScopeSelect();
  drawWorkspace({
    folders,
    project,
    scope: activeScope,
    scopeMode,
    active,
    tabs,
    folded,
    select: selectFile,
    close: closeTab,
    rename: newFile,
    deleteFile,
    remove: removeFolder,
    pinScope,
    schedule,
  });
  $('empty').hidden = !!active;
  $('editor').hidden = !active;
  $('touchKeys').hidden = !active;
  if (!active) text('pos', '');
  update();
}
function chooseNext(index) {
  const next = locate(folders, tabs[Math.min(index, tabs.length - 1)]);
  if (next) selectFile(next.file, next.folder);
  else {
    active = '';
    stopCompile();
    if (firmware && !firmware.manual) {
      firmware = null;
      paintFirmware();
    }
    editor.show('', '');
    drawFiles();
    schedule();
  }
}
function closeTab(key) {
  if (isp) return;
  const index = tabs.indexOf(key);
  if (index < 0) return;
  tabs.splice(index, 1);
  // Source and its undo history stay in the workspace.
  if (active === key) chooseNext(index);
  else {
    drawFiles();
    schedule();
  }
}
async function newFile(old) {
  if (isp || buildTask) return;
  const p = project;
  const name = await ask(
    old ? '重命名文件' : '新建文件',
    '保存到 ' + p.name + '。支持相对路径，如 src/led.c 或 include/led.h。重命名后请同步修改引用。',
    '确定',
    old || 'module.c',
  );
  if (!name || name === old || isp || p !== project) return;
  if (!validPath(name)) return toast('请使用简短的相对路径和 .c 或 .h 扩展名。');
  const files = { ...p.files };
  if (old) delete files[old];
  if (Object.hasOwn(files, name)) return toast('已存在同名文件');
  files[name] = old ? p.files[old] : '';
  try {
    checkFolder(files, true);
    checkSpace(folders.map((f) => (f === p ? { ...p, files } : f)));
  } catch (e) {
    return toastError(e);
  }
  p.files = files;
  if (old) {
    const from = keyOf(p, old),
      to = keyOf(p, name);
    tabs = tabs.map((k) => (k === from ? to : k));
    editor.rename(from, to);
  }
  changed();
  selectFile(name);
}
async function deleteFile(name) {
  if (isp || buildTask) return;
  const p = project;
  if (Object.keys(p.files).length === 1) return toast('最后一个文件可随文件夹一起移出工作区。');
  if (
    !(await ask(
      '删除 ' + name + '？',
      '将删除工作区里的副本及编辑记录，原文件不受影响。仅关闭标签请点上方的 ×。',
      '删除',
    )) ||
    isp ||
    p !== project
  )
    return;
  const key = keyOf(p, name);
  delete p.files[name];
  if (p.active === name) p.active = Object.keys(p.files)[0];
  editor.forget(key);
  changed();
  if (tabs.includes(key)) closeTab(key);
  else drawFiles();
}
async function removeFolder(p) {
  if (isp || buildTask) return;
  if (
    !(await ask(
      '移出 ' + p.name + '？',
      '将移除工作区里的全部草稿和标签。未导出的改动会丢失，原目录不会被删除。',
      '移出',
    )) ||
    isp
  )
    return;
  const prefix = p.name + '/';
  const wasCurrent = p === project;
  folders = folders.filter((f) => f !== p);
  tabs = tabs.filter((k) => !k.startsWith(prefix));
  folded = new Set([...folded].filter((k) => !k.startsWith(prefix)));
  for (const n of Object.keys(p.files)) editor.forget(keyOf(p, n));
  if (!folders.length) folders.push(fresh());
  if (wasCurrent) {
    active = '';
    const next = locate(folders, tabs.at(-1));
    const folder = next?.folder || folders[0];
    selectFile(next?.file || folder.active, folder);
  } else drawFiles();
  persist();
}
async function newProject() {
  if (isp || buildTask) return;
  const name = await ask(
    '新建文件夹',
    '将在工作区中新增一个独立编译的目录。',
    '新建',
    uniqueName('C51_Project', folders),
  );
  if (!name || isp) return;
  if (!validFolder.test(name) || safeTitle(name) !== name) return toast('请使用简短的文件夹名称。');
  const p = fresh(name, '#include <reg52.h>\n\nvoid main(void)\n{\n    while (1) {\n    }\n}\n');
  try {
    folders = appendFolders(folders, [p], ispPrefs.chip, ispPrefs.soft);
    selectFile(p.active, p);
    persist();
  } catch (e) {
    toastError(e);
  }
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
    write(
      basename(project.active),
      encode(project.files[project.active].replace(/\n/g, '\r\n'), activeConfig().gbk),
    );
  } catch (e) {
    toastError(e);
  }
}
function exportArchive(sourceOnly = false) {
  try {
    const cfg = activeConfig();
    const scoped = {
      name: basename(activeScope) || project.name,
      files: scopeFiles(project, activeScope),
      gbk: cfg.gbk,
    };
    const validHex = !firmware?.manual && firmware?.scopeKey === activeScopeKey() && firmware?.rev === rev ? firmware.hex : '';
    write(
      scoped.name.replace(/[^\w\u3400-\u9fff .-]/g, '_') + (sourceOnly ? '-src.zip' : '.zip'),
      archive(scoped, chip().capacity, validHex, sourceOnly),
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
function openFolder(wholeTree = false) {
  if (isp || reading || buildTask) return;
  closeSides();
  parts = '';
  incoming = [];
  openingWholeTree = wholeTree;
  if (native) {
    reading = post('folder');
    return;
  }
  const picker = $(wholeTree ? 'workspacePicker' : 'folderPicker');
  if (!('webkitdirectory' in picker))
    return toast('此浏览器不支持文件夹选择，请将目录压成 ZIP 后打开。');
  picker.value = '';
  picker.click();
}
async function importFiles(items, folder = false, wholeTree = false) {
  if (!items.length) return;
  if (isp || buildTask) return toast('请等待当前操作结束后重新打开。');
  try {
    const records = readFolders(items, folder, wholeTree);
    const r = records[0];
    if (r.hex !== undefined) {
      firmware = null;
      paintFirmware();
      update();
      setFirmware(r.name, r.hex, true);
      right();
      log('已校验外部文件  ' + r.name + '  ·  ' + firmware.image.used + ' B', 'ok');
      return;
    }
    const p = r.project,
      batch = records.map((rec) => rec.project);
    const bare =
      folders.length === 1 &&
      Object.keys(project.files).length === 1 &&
      project.files['main.c'] === starter &&
      project.name === 'C51_Project';
    if (!folder && (!bare || (!r.whole && !Object.keys(p.files).some((n) => /\.c$/i.test(n))))) {
      const choice = await ask(
        '导入 ' + p.name + (records.length > 1 ? ' 等 ' + records.length + ' 个目录' : ''),
        '新目录将单独编译，已有草稿保持不变。' +
          (!r.whole ? '也可把选中的文件合并到 ' + project.name + '。' : ''),
        '添加到工作区',
        null,
        r.whole ? null : '并入当前目录',
      );
      if (!choice || isp || buildTask) return;
      if (choice === 'alt') {
        if (Object.keys(p.files).some((n) => Object.hasOwn(project.files, n)))
          throw Error('同名文件冲突，请先重命名。');
        const files = { ...project.files, ...p.files };
        checkFolder(files, true);
        checkSpace(folders.map((f) => (f === project ? { ...f, files } : f)));
        project.files = files;
        changed();
        selectFile(p.active);
        persist();
        return;
      }
    }
    folders = appendFolders(folders, batch, ispPrefs.chip, ispPrefs.soft);
    for (const f of batch) {
      const names = Object.keys(f.files);
      const maxSeg = Math.max(...names.map((n) => n.split('/').length));
      if (wholeTree || names.length > 10 || maxSeg >= 4) autoFoldLargeFolder(f, folded, f.active);
    }
    selectFile(p.active, p);
    persist();
    panel(false);
    const detectedCount = batch.reduce((s, x) => s + detectProjects(x).length, 0);
    log(
      '已添加 ' +
        records.length +
        ' 个文件夹  ·  ' +
        batch.reduce((s, x) => s + Object.keys(x.files).length, 0) +
        ' 个文件  ·  识别到 ' +
        detectedCount +
        ' 个编译项目',
      'ok',
    );
    if (r.device) log('工程目标 ' + r.device + '，烧录前请核对实物型号。', 'warn');
    if (detectedCount > 1) toast('已识别 ' + detectedCount + ' 个独立项目，点击文件或下拉框切换编译范围。');
  } catch (e) {
    toastError(e);
  }
}
for (const id of ['picker', 'folderPicker', 'workspacePicker'])
  $(id).onchange = async () => {
    const folder = id !== 'picker';
    const wholeTree = id === 'workspacePicker';
    let files = Array.from($(id).files);
    if (folder)
      files = files.filter(
        (f) =>
          /\.(c|h|uvproj)$/i.test(f.name) &&
          !/(^|\/)(\.|node_modules\/|__MACOSX\/)/.test(f.webkitRelativePath),
      );
    if (!files.length) return toast('请选择包含 .c 或 .h 的目录。');
    if (files.length > MAX_IMPORT_FILES || files.reduce((sum, f) => sum + f.size, 0) > 2097152)
      return toast('一次最多导入 ' + MAX_IMPORT_FILES + ' 个文件、2 MiB。');
    try {
      await importFiles(
        await Promise.all(
          files.map(async (f) => ({
            name: folder ? f.webkitRelativePath : f.name,
            data: new Uint8Array(await f.arrayBuffer()),
          })),
        ),
        folder,
        wholeTree,
      );
    } catch (e) {
      toastError(e);
    }
  };
// The compile option describes the new image. The trigger describes the
// running image. Never infer a running listener from a saved project or HEX.
function modeUI() {
  const soft = project.soft || '';
  $('entryMode').hidden = project.chip !== 0xf002;
  $('soft').value = soft;
  $('useClock').hidden = !native || !detected || detected === soft;
  if (detected)
    text(
      'useClock',
      '采用检测值 · ' +
        $('soft')
          .querySelector('option[value="' + detected + '"]')
          .text.split('·')[1],
    );
  $('entryStep').value = installed ? 'ready' : 'first';
  $('detect').hidden = !native || (installed && !!soft);
  $('stepLine').hidden = !soft || !native;
  $('testSoft').hidden = !soft || !native || !installed;
  $('softHelp').hidden = !soft;
  $('boot').value = soft ? '2400' : String(ispPrefs.boot);
  $('rate').value = String(ispPrefs.rate);
  if (!soft) return;
  const advice = firmware?.manual
    ? '外部 HEX 保持原样。写入普通固件后需重新安装监听。'
    : !native
      ? '仅编译时加入监听。烧录请用鸿蒙版。'
      : installed
        ? '使用板上监听进入 ISP。可先验证，不擦写。'
        : '首次须写入含监听的固件。点烧录，等提示后只开关一次单片机电源，保持 USB 连接。';
  text('softHelp', advice);
}
function paintFirmware() {
  modeUI();
  const cap = chip().capacity,
    im = firmware?.image,
    bytes = im?.length || 0;
  text('fwName', firmware?.name || '等待编译');
  text(
    'fwInfo',
    im
      ? (firmware.manual ? '外部文件' : (firmware.scopeKey || activeScopeKey()) + (project.soft ? ' · 含软复位' : '')) +
          ' · ' +
          im.used +
          ' B 有效数据'
      : '编译当前项目或载入 HEX',
  );
  $('used').style.width = (100 * bytes) / cap + '%';
  text('fwSize', bytes + ' B / ' + cap / 1024 + ' KiB   ·   ' + ((100 * bytes) / cap).toFixed(1) + '%');
}
function setFirmware(name, hex, manual, scopeKey = '') {
  const image = parseHex(hex, chip().capacity);
  firmware = { name, hex, image, manual, rev, scopeKey: manual ? '' : scopeKey || activeScopeKey() };
  paintFirmware();
  update();
}
function update() {
  const busy = !!uart?.busy();
  $('flash').title = firmware ? '烧录已选固件' : '先编译再确认烧录';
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
    'openFolder',
    'openWorkspace',
    'scopeSelect',
    'soft',
    'add',
  ])
    $(id).disabled = isp || !!buildTask;
  $('boot').disabled = isp || !!buildTask || !!project.soft;
  $('files').inert = isp;
  $('build').classList.toggle('compiling', !!buildTask);
  $('build').disabled = isp || (!active && !buildTask);
  $('saveSource').disabled = !active;
  $('find').disabled = $('search').disabled = !active || isp;
  $('flash').hidden = !native;
  $('entryStep').disabled = $('useClock').disabled = isp || !!buildTask;
  $('testSoft').disabled = isp || busy || !!buildTask;
  text(
    'exportNote',
    (activeConfig().gbk ? 'GBK' : 'UTF-8') +
      ' · ' +
      (firmware?.manual ? '外部 HEX 单独导出' : firmware ? 'Keil 工程附当前 HEX' : '编译成功后可导出 HEX'),
  );
  $('build').title = buildTask ? '停止编译' : '编译当前目录  F7';
  text('compileLabel', buildTask ? '停止' : '编译');
  $('source').inert = isp;
  $('undo').disabled = $('redo').disabled = isp || !active;
  $('detect').disabled = isp || busy || !!buildTask;
  $('exportHex').disabled = !firmware;
  $('burn').disabled = isp || busy || !firmware || !!buildTask;
  $('flash').disabled = !!buildTask || isp || (native && busy) || (!active && !firmware);
  text('flashLabel', '烧录');
  $('focus').disabled = isp;
  $('burn').hidden = !native;
  $('detect').hidden = !native || (installed && !!project.soft);
  uart?.update();
}
function diag(s, owner = project, ownerScope = activeScope) {
  const m = s.match(/^(?:\/src\/)?([^:\r\n]+\.[ch]):(\d+)[: ,]/i);
  const full = m ? (ownerScope ? ownerScope + '/' + m[1] : m[1]) : '';
  const jump =
    m && Object.prototype.hasOwnProperty.call(owner.files, full)
      ? () => {
          if (isp || !folders.includes(owner) || !Object.hasOwn(owner.files, full)) return;
          selectFile(full, owner);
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
  if (!active) return toast('请打开一个源文件选择编译项目。');
  const owner = project,
    ownerScope = activeScope,
    scopeKey = activeScopeKey(),
    cfg = activeConfig(),
    files = scopeFiles(owner, ownerScope);
  try {
    checkCompileScope(files);
  } catch (e) {
    firmware = null;
    paintFirmware();
    update();
    return toastError(e);
  }
  closeSides();
  panel(false);
  article.classList.remove('big');
  persist();
  firmware = null;
  paintFirmware();
  update();
  const seq = ++buildSeq,
    revision = rev,
    now = performance.now();
  $('output').replaceChildren();
  log('开始构建  ' + scopeKey + '  ·  ' + chip().name + '  ·  ' + (cfg.compat ? 'C51' : 'SDCC'));
  try {
    if (!workerURL)
      workerURL = URL.createObjectURL(new Blob([unpack('engine')], { type: 'text/javascript' }));
    const worker = new Worker(workerURL);
    buildTask = {
      seq,
      worker,
      timeout: setTimeout(() => {
        stopCompile();
        log('编译超过 45 秒，已停止。请检查宏、头文件及工程大小。', 'err');
      }, 45000),
    };
    update();
    worker.onmessage = ({ data }) => {
      if (buildTask?.worker !== worker || buildTask.seq !== seq) return;
      if (data.status) {
        text('state', data.status);
        return;
      }
      stopCompile();
      data.log?.forEach((line) => diag(line, owner, ownerScope));
      if (revision !== rev || scopeKey !== activeScopeKey()) {
        log('编译期间源码或编译项目已变化，结果已丢弃。请重新编译。', 'warn');
        text('state', '待重新编译');
        return;
      }
      if (!data.ok) {
        diag(data.message, owner, ownerScope);
        text('state', '构建失败');
        return;
      }
      try {
        setFirmware('main.hex', data.hex, false, scopeKey);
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
      if (buildTask?.worker !== worker || buildTask.seq !== seq) return;
      stopCompile();
      log('编译线程错误  ' + (e.message || '当前环境不支持本地 WebAssembly Worker。'), 'err');
      text('state', '构建失败');
    };
    worker.postMessage({
      files,
      chip: owner.chip,
      soft: owner.soft || '',
      compat: cfg.compat,
      capacity: chip().capacity,
    });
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
  if (isp || error) $('ispStatus').scrollIntoView({ block: 'nearest' });
}
function program(write, probe = false) {
  if (!native) return;
  if (isp || buildTask || reading || uart.busy()) return toast('请先关闭串口并等待当前操作完成。');
  if (write && (!firmware || firmware.rev !== rev || (!firmware.manual && firmware.scopeKey !== activeScopeKey()))) {
    compile(true);
    return;
  }
  right();
  const data = {
    chip: project.chip,
    probe,
    soft: !!project.soft && (probe || installed),
    boot: +$('boot').value,
    rate: +$('rate').value,
  };
  if (write) {
    data.profile = firmware.manual ? '' : project.soft || '';
    data.body = firmware.hex;
    data.name = firmware.manual ? firmware.name : activeScopeKey() + ' / ' + firmware.name;
  }
  transfer = { write, probe, profile: data.profile || '' };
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
    case 'safeArea': {
      const edges = JSON.parse(a);
      for (const [i, side] of ['top', 'right', 'bottom', 'left'].entries())
        root.style.setProperty('--inset-' + side, Math.ceil(edges[i] / (devicePixelRatio || 1)) + 'px');
      break;
    }
    case 'target':
      detected = ['11x12', '11x6', '12x12', '12x6'].includes(a) ? a : '';
      if (transfer?.probe && b === 'ack') installed = true;
      modeUI();
      break;
    case 'usb':
      if (!isp && !a.includes('已接入') && (installed || detected)) {
        installed = false;
        detected = '';
        modeUI();
      }
      text('usb', a);
      if (!isp && ['等待连接', '串口已接入'].includes($('stage').textContent))
        a.includes('已接入')
          ? stage('串口已接入', '可先检测芯片，检测不会擦写。')
          : stage('等待连接', '使用 USB 数据线连接 CH340。');
      document.querySelector('.signal').classList.toggle('ready', a.includes('已接入'));
      break;
    case 'progress':
      stage(a, b, +n);
      if (transfer?.write && (+n === 12 || +n === 100)) {
        installed = +n === 100 && !!transfer.profile;
        modeUI();
      }
      if (+n === 100 || (+n > 0 && +n <= 12)) log(a + '  ·  ' + b, +n === 100 ? 'ok' : '');
      break;
    case 'idle':
      transfer = null;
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
    case 'opened': {
      reading = false;
      const whole = openingWholeTree;
      openingWholeTree = false;
      importFiles(incoming, a === 'folder', whole);
      incoming = [];
      break;
    }
    case 'export':
      if (a) toast('已导出 ' + a);
      break;
    case 'error': {
      if (['isp', 'flash', 'detect'].includes(b)) {
        isp = false;
        transfer = null;
        stage('操作中止', a, 0, true);
        update();
      }
      if (b === 'open' || b === 'folder') {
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
initPanels(() => {
  if (started) schedule();
});
initLogs(uart);
initMenus((id) => {
  palette = id;
  prefs();
  schedule();
});
$('entryStep').onchange = () => {
  installed = $('entryStep').value === 'ready';
  modeUI();
};
on('testSoft', () => program(false, true));
on('useClock', () => {
  if (detected) {
    $('soft').value = detected;
    $('soft').onchange();
  }
});
$('editor').addEventListener(
  'wheel',
  (e) => {
    if (!e.ctrlKey || !e.deltaY) return;
    e.preventDefault();
    $(e.deltaY < 0 ? 'bigger' : 'smaller').click();
  },
  { passive: false },
);

$('chip').onchange = () => {
  const next = +$('chip').value;
  ispPrefs.chip = next;
  if (next !== 0xf002) ispPrefs.soft = '';
  project.chip = ispPrefs.chip;
  project.soft = ispPrefs.soft;
  text('footChip', chip().name);
  changed();
  paintFirmware();
  stage('型号已切换', chip().name + '  ·  请核对实物丝印。');
};
$('boot').onchange = () => {
  const next = +$('boot').value;
  if (!BOOT_RATES.includes(next)) return;
  ispPrefs.boot = next;
  schedule();
};
$('rate').onchange = () => {
  const next = +$('rate').value;
  if (!ISP_RATES.includes(next)) return;
  ispPrefs.rate = next;
  schedule();
};
$('encoding').onchange = () => {
  const gbk = !!+$('encoding').value;
  setProjectConfig(project, activeScope, { gbk });
  text('codec', gbk ? 'GBK' : 'UTF-8');
  schedule();
};
$('language').onchange = () => {
  setProjectConfig(project, activeScope, { compat: !!+$('language').value });
  changed();
};
$('scopeSelect').onchange = () => {
  const val = $('scopeSelect').value;
  if (val === '__auto__') return pinScope(project, null);
  const sep = val.indexOf('\0');
  const fname = sep >= 0 ? val.slice(0, sep) : val;
  const sc = sep >= 0 ? val.slice(sep + 1) : '';
  const target = folders.find((f) => f.name === fname);
  if (target) pinScope(target, sc);
};
$('soft').onchange = async () => {
  const choice = $('soft').value;
  const external = !!firmware?.manual;
  if (
    choice &&
    !project.soft &&
    !(await ask(
      '启用软复位烧录？',
      external
        ? '将保留当前外部 HEX。若板上程序已有监听，IDE 可通过串口触发复位。烧入普通 HEX 后，下次需要手动上电。\n\n此设置也适用于该目录后续编译，会占用串口和定时器 2 并开启总中断。'
        : '仅适用于 STC89C52RC。可先在手动模式点「只检测芯片」，按检测结果中的时钟参考选择。\n\n编译会为固件加入串口监听，不改源码。监听占用 UART、P3.0/P3.1、定时器 2 和串口中断，会开启总中断。普通串口实验请选手动。\n\n首次需按提示重新上电。以后通过串口指令自动复位。外部 HEX 不会添加监听。',
      external ? '保留 HEX 并启用' : active ? '启用并重新编译' : '启用',
    ))
  ) {
    modeUI();
    return;
  }
  ispPrefs.soft = choice;
  project.soft = choice;
  if (external) {
    schedule();
    paintFirmware();
    update();
    return;
  }
  changed();
  paintFirmware();
  if (choice && active) compile();
};
on('openFolder', () => openFolder(false));
on('openWorkspace', () => openFolder(true));
on('showFiles', () => {
  showTree();
  folded.clear();
  drawFiles();
  $('files').querySelector('.fileName')?.focus();
});
on('reopen', () => selectFile(project.active));
on('saveAll', () => {
  try {
    write(
      'C51_Workspace.zip',
      workspaceArchive(folders, (id) => getChip(id).capacity),
    );
  } catch (e) {
    toastError(e);
  }
});
on('build', () => compile());
on('flash', () => program(true));
on('burn', () => program(true));
on('detect', () => program(false));
on('cancel', () => post('cancel'));
on('open', () => openFiles());
on('openSide', () => openFiles());
on('pickHex', () => openFiles(true));
on('save', () => persist(true));
on('exportHex', exportHex);
on('saveSource', exportSource);
on('saveZip', () => exportArchive());
on('saveDir', () => exportArchive(true));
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
  const label = '豆浆IDE ' + __APP_VERSION__ + ' · C51';
  const a = await ask(
    label,
    'SDCC 4.2.0 · MCS-51 / small\n编译和草稿均在本机完成。F7 编译，Ctrl+S 保存草稿，Ctrl+Shift+S 导出，Ctrl+F 查找。\n输入 del 后按 Tab 可补全，Ctrl+空格打开候选。Ctrl+D 复制行，Ctrl+Shift+K 删除行，Ctrl+/ 注释。Ctrl+滚轮缩放，F11 专注编辑。拖选日志后按 Delete 删除选中记录。\n\n关闭标签不删除文件。点击左侧文件切换编译目录。打开 ZIP 可读取首个 Keil 4 目标的 C 文件与头文件。仅支持部分 C51 扩展，延时须实测。\n\nUSB 串口仅限鸿蒙应用和单个 CH340（1A86:7523）。下载会覆盖原程序，请提前备份。\n\n原创部分按 GPL-3.0-or-later 授权。',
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
    if (!$('veil').hidden || e.isComposing || e.keyCode === 229 || e.repeat) return;
    const k = e.key.toLowerCase(),
      ctrl = e.ctrlKey || e.metaKey;
    if (k === 'f11' && !isp) {
      e.preventDefault();
      dismissMenu();
      $('focus').click();
    } else if (k === 'escape' && dismissMenu(true)) {
      e.preventDefault();
    } else if (k === 'f7') {
      dismissMenu();
      e.preventDefault();
      compile();
    } else if (ctrl && k === 'w' && active && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      closeTab(active);
    } else if (ctrl && k === 's') {
      e.preventDefault();
      e.shiftKey ? $('export').click() : persist(true);
    } else if (ctrl && k === 'o') {
      e.preventDefault();
      openFiles();
    } else if (ctrl && k === 'f' && active && !isp) {
      e.preventDefault();
      editor.search();
    } else if (ctrl && k === 'h' && active && !isp) {
      e.preventDefault();
      editor.search(true);
    } else if (k === 'escape') {
      if (!document.querySelector('.cm-tooltip-autocomplete,.cm-search')) setFocus(false);
      closeSides();
    }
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
