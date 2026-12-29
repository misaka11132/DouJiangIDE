// SPDX-License-Identifier: GPL-3.0-or-later
import { gunzipSync, strFromU8 } from 'fflate';
import {
  initIcons,
  restoreLayout,
  getLayout,
  initMenus,
  dismissMenu,
  showMenu,
  showOptions,
  appearance,
  deviceDark,
  paintTheme,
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
  IMPORT_EXT_RE,
  isSourceFile,
  isMarkdownFile,
  fileGbk,
  compileFiles,
  inspectZip,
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
  collectDirs,
  detectProjects,
  resolveProjectScope,
  scopeFiles,
  getProjectConfig,
  setProjectConfig,
  autoFoldLargeFolder,
  decodeWorkspace,
  appendFolders,
  drawWorkspace,
  searchWorkspace,
  drawSearchResults,
} from './workspace.js';
import { startEditor } from './editor.js';
import { parseDiagnostic } from './diagnostics.js';
import { renderMarkdown } from './markdown.js';
import { initSerial } from './serial.js';
import { createHistory, diffLines, packAndWriteDraft, REASON_LABELS } from './history.js';
import { CHIPS, BOOT_RATES, ISP_RATES, getChip, supportsKeyReset, resolveEntryMode } from '../entry/src/main/ets/isp/Stc.ts';
import { parseHex } from '../entry/src/main/ets/isp/Hex.ts';
initIcons();
let project = fresh(),
  folders = [project],
  tabs = [],
  folded = new Set(),
  unsaved = new Set(),
  recentWorkspaces = [],
  active = '',
  activeScope = '',
  scopeMode = 'auto',
  mdMode = 'edit',
  mdTimer = null,
  native = false,
  started = false,
  reading = false,
  openingWholeTree = false,
  dirty = false,
  rev = 0,
  buildSeq = 0,
  buildTask = null,
  firmware = null,
  isp = false,
  lintWorker = null,
  lintURL = null,
  lintTimer = null,
  lintSeq = 0,
  lintDiags = [],
  buildDiags = [],
  probFilter = 'all',
  probCurOnly = false,
  probShowEn = true,
  probSel = -1;
let autoSave,
  autoSnapTimer,
  uart,
  parts = '',
  incoming = [],
  workerURL,
  draftWritable = false,
  fileHistory = createHistory(),
  histTargetKey = '',
  histSelectedId = '',
  histMode = 'content',
  restoringSnapshot = false,
  quotaWarned = false;
const baselineCaptured = new Set(),
  lastAutoSnap = new Map();
let font = 16,
  palette = 'dark',
  accent = 'blue',
  installed = false,
  coldConfirmed = false,
  coldSessionOk = false,
  ispDiagnostic = '',
  detected = '',
  transfer = null,
  draftParts = '';
const SOFT_PROFILES = ['11x12', '11x6', '12x12', '12x6'];
const ALLOWED_ISP_MODES = ['smart', 'cold', 'soft', 'manual'];
let ispPrefs = { chip: 0xf002, boot: 2400, rate: 2400, soft: '' };
let ispExt = { mode: 'smart', autoRate: true, devices: {} };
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
function chipKey(id) {
  return '0x' + (+id).toString(16).toUpperCase();
}
function normalizeIspExt(raw, legacyIsp) {
  const mode = ALLOWED_ISP_MODES.includes(raw?.mode) ? raw.mode : 'smart';
  // Preserve explicit fixed rates when migrating drafts created before autoRate existed.
  const autoRate = typeof raw?.autoRate === 'boolean'
    ? raw.autoRate
    : !(legacyIsp && ISP_RATES.includes(+legacyIsp.rate));
  const devices = {};
  if (raw?.devices && typeof raw.devices === 'object') {
    for (const [k, v] of Object.entries(raw.devices)) {
      if (!v || typeof v !== 'object' || !/^0x[0-9A-F]{4}$/.test(k)) continue;
      const boot = BOOT_RATES.includes(+v.boot) ? +v.boot : 2400;
      const rate = ISP_RATES.includes(+v.rate) ? +v.rate : 2400;
      const hz = Number.isFinite(+v.hz) && +v.hz >= 1000000 && +v.hz <= 41000000 ? Math.round(+v.hz) : 0;
      const clockMode = v.clockMode === '6T' || v.clockMode === '12T' ? v.clockMode : '';
      const profile = SOFT_PROFILES.includes(v.profile) ? v.profile : '';
      const version = typeof v.version === 'string' ? v.version.slice(0, 16) : '';
      const entryMode = v.entryMode === 'cold' || v.entryMode === 'soft' || v.entryMode === 'manual' ? v.entryMode : 'manual';
      devices[k] = {
        boot,
        rate,
        hz,
        clockMode,
        profile,
        version,
        entryMode,
        coldOk: v.coldOk === true,
        updatedAt: Number.isFinite(+v.updatedAt) ? +v.updatedAt : 0,
      };
    }
  }
  return { mode, autoRate, devices };
}
function currentMemo() {
  return ispExt.devices[chipKey(project.chip)] || null;
}
function effectiveEntryMode() {
  const mode = ALLOWED_ISP_MODES.includes(ispExt.mode) ? ispExt.mode : 'smart';
  const useSoft = (mode === 'soft' || mode === 'smart') && !!project.soft;
  const coldVerified = mode === 'cold'
    ? coldConfirmed || coldSessionOk
    : coldSessionOk;
  return { mode, useSoft, coldVerified };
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
    const prev = project.files[project.active];
    if (!restoringSnapshot && !baselineCaptured.has(active) && typeof prev === 'string' && prev !== s) {
      fileHistory.capture(active, prev, 'init');
      baselineCaptured.add(active);
    }
    project.files[project.active] = s;
    unsaved.add(active);
    syncDirtyMarks();
    if (isMarkdownFile(project.active) && mdMode !== 'edit') {
      clearTimeout(mdTimer);
      mdTimer = setTimeout(syncMarkdownView, 80);
    }
    changed();
    if (!restoringSnapshot) scheduleAutoSnapshot(active);
  },
  (l, c, count) => text('pos', '行 ' + l + '，列 ' + c + (count ? ' · 已选 ' + count : '')),
  () => {
    const files = scopeFiles(project, activeScope);
    const prefix = activeScope ? activeScope + '/' : '';
    const rel = prefix && project.active.startsWith(prefix) ? project.active.slice(prefix.length) : project.active;
    return { name: activeScopeKey(), files, active: Object.hasOwn(files, rel) ? rel : '' };
  },
  null,
  (d) => applyDiagFix(d),
);
function allProblems() {
  const seen = new Set();
  const merged = [];
  for (const d of [...buildDiags, ...lintDiags]) {
    if (!d || (d.severity !== 'error' && d.severity !== 'warning')) continue;
    const key = `${d.source}|${d.fullFile}|${d.line}|${d.col}|${d.code}|${d.zh}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(d);
  }
  const rank = { error: 0, warning: 1 };
  merged.sort(
    (a, b) =>
      (rank[a.severity] ?? 2) - (rank[b.severity] ?? 2) ||
      (a.fullFile || '').localeCompare(b.fullFile || '') ||
      (a.line || 0) - (b.line || 0) ||
      (a.col || 0) - (b.col || 0),
  );
  return merged;
}
function filteredProblems() {
  const all = allProblems();
  const rel = activeScope && project.active.startsWith(activeScope + '/')
    ? project.active.slice(activeScope.length + 1)
    : project.active;
  return all.filter((d) => {
    if (probFilter === 'error' && d.severity !== 'error') return false;
    if (probFilter === 'warning' && d.severity !== 'warning') return false;
    if (probCurOnly && d.file && d.file !== rel && d.fullFile !== project.active) return false;
    return true;
  });
}
function syncEditorDiags() {
  const all = allProblems();
  const byFull = new Map();
  for (const d of all) {
    if (!d.fullFile || !d.line) continue;
    const k = keyOf(project, d.fullFile);
    if (!byFull.has(k)) byFull.set(k, []);
    byFull.get(k).push(d);
  }
  editor.clearDiagnostics();
  for (const [k, list] of byFull) editor.setDiagnostics(k, list);
  if (active && !byFull.has(active)) editor.setDiagnostics(active, []);
}
function jumpToDiag(d) {
  if (!d || isp) return;
  if (d.fullFile && Object.hasOwn(project.files, d.fullFile)) {
    selectFile(d.fullFile, project);
    if (d.line > 0) editor.jump(d.line, d.col || 1);
  } else if (d.file && Object.hasOwn(project.files, d.file)) {
    selectFile(d.file, project);
    if (d.line > 0) editor.jump(d.line, d.col || 1);
  }
}
function applyDiagFix(d) {
  if (!d?.fix || isp) return;
  const target = d.fullFile && Object.hasOwn(project.files, d.fullFile) ? d.fullFile : d.file;
  if (target && Object.hasOwn(project.files, target)) {
    if (project.active !== target) selectFile(target, project);
  }
  const ok = editor.applyFix(d.fix);
  if (ok) toast('已修复：' + d.fix.label + '（可按 Ctrl+Z 撤销）');
  else toast('该位置内容已变化或已修复，未作改动。');
}
function renderProblems() {
  const all = allProblems();
  const errCount = all.filter((d) => d.severity === 'error').length;
  const warnCount = all.filter((d) => d.severity === 'warning').length;
  const total = all.length;
  const badge = $('probBadge');
  if (badge) {
    badge.textContent = total > 99 ? '99+' : String(total);
    badge.hidden = total === 0;
    badge.classList.toggle('hasErr', errCount > 0);
    badge.classList.toggle('hasWarn', errCount === 0 && warnCount > 0);
  }
  if ($('probCountAll')) text('probCountAll', String(total));
  if ($('probCountErr')) text('probCountErr', String(errCount));
  if ($('probCountWarn')) text('probCountWarn', String(warnCount));
  for (const b of document.querySelectorAll('.probFilter')) {
    b.classList.toggle('active', b.dataset.filter === probFilter);
  }
  const listEl = $('probList');
  if (!listEl) return;
  const items = filteredProblems();
  if (probSel >= items.length) probSel = items.length - 1;
  listEl.replaceChildren();
  if (!items.length) {
    listEl.append(
      el(
        'div',
        'probEmpty',
        total ? '当前筛选条件下没有问题。' : '未发现编译或静态检查问题。',
      ),
    );
    return;
  }
  items.forEach((d, idx) => {
    const row = el('div', 'probRow ' + (d.severity === 'error' ? 'err' : 'warn') + (idx === probSel ? ' selected' : ''));
    row.setAttribute('role', 'listitem');
    row.tabIndex = 0;
    const head = el('div', 'probHead');
    head.append(
      el('span', 'probSev', d.severity === 'error' ? '错误' : '警告'),
      el('span', 'probSrc', d.source === 'build' ? '编译' : '检查'),
      el('span', 'probMsg', d.zh || d.en || d.raw),
    );
    if (d.file) {
      const loc = d.file + (d.asmLine ? ` (asm:${d.asmLine})` : d.line ? `:${d.line}${d.col ? ':' + d.col : ''}` : '');
      head.append(el('span', 'probLoc', loc));
    }
    row.append(head);
    if (d.hint) row.append(el('div', 'probHint', '建议：' + d.hint));
    if (probShowEn && (d.en || d.raw) && (d.en || d.raw) !== d.zh) {
      row.append(el('div', 'probRaw', d.raw || d.en));
    }
    if (d.fix) {
      const acts = el('div', 'probActions');
      const btn = el('button', 'probFixBtn', '修复：' + d.fix.label);
      btn.type = 'button';
      btn.onclick = (e) => {
        e.stopPropagation();
        applyDiagFix(d);
      };
      acts.append(btn);
      row.append(acts);
    }
    const open = () => {
      probSel = idx;
      for (const n of listEl.querySelectorAll('.probRow')) n.classList.remove('selected');
      row.classList.add('selected');
      jumpToDiag(d);
    };
    row.onclick = () => {
      if (getSelection().isCollapsed) open();
    };
    row.onkeydown = (e) => {
      if (e.key === 'Enter') open();
    };
    listEl.append(row);
  });
}
function clearScopeDiags() {
  clearTimeout(lintTimer);
  lintSeq++;
  lintDiags = [];
  buildDiags = [];
  probSel = -1;
  editor.clearDiagnostics();
  renderProblems();
}
function scheduleLint(delay = 260) {
  clearTimeout(lintTimer);
  const seq = ++lintSeq;
  if (!active || !isSourceFile(project.active)) {
    lintDiags = [];
    syncEditorDiags();
    renderProblems();
    return;
  }
  const owner = project,
    ownerScope = activeScope,
    scopeKey = activeScopeKey(),
    revision = rev,
    cfg = activeConfig();
  const rel = ownerScope && owner.active.startsWith(ownerScope + '/')
    ? owner.active.slice(ownerScope.length + 1)
    : owner.active;
  const files = compileFiles(scopeFiles(owner, ownerScope));
  if (!Object.hasOwn(files, rel)) return;
  lintTimer = setTimeout(() => {
    if (seq !== lintSeq || scopeKey !== activeScopeKey() || revision !== rev) return;
    if (typeof __LINT_WORKER__ !== 'string' || typeof Worker !== 'function') return;
    try {
      if (!lintWorker) {
        if (!lintURL)
          lintURL = URL.createObjectURL(new Blob([__LINT_WORKER__], { type: 'text/javascript' }));
        lintWorker = new Worker(lintURL);
        lintWorker.onmessage = ({ data }) => {
          if (!data || data.seq !== lintSeq || data.scopeKey !== activeScopeKey() || data.rev !== rev) return;
          lintDiags = Array.isArray(data.items) ? data.items : [];
          syncEditorDiags();
          renderProblems();
        };
        lintWorker.onerror = () => {
          lintWorker?.terminate();
          lintWorker = null;
        };
      }
      lintWorker.postMessage({
        seq,
        scopeKey,
        rev: revision,
        files,
        activeFile: rel,
        scope: ownerScope,
        compat: cfg.compat,
      });
    } catch {
      /* Static check failure must never affect editing or official compile. */
    }
  }, delay);
}
function syncDirtyMarks() {
  for (const tab of $('tabs').querySelectorAll('.tab[data-key]')) {
    const k = tab.dataset.key;
    const isDirty = unsaved.has(k);
    tab.classList.toggle('dirty', isDirty);
    const btn = tab.querySelector('.tabName');
    if (btn) {
      btn.title = k;
      btn.setAttribute('aria-label', k + (isDirty ? '（未保存）' : ''));
      let mark = btn.querySelector('.dirtyMark');
      if (isDirty && !mark) {
        mark = el('span', 'dirtyMark', '*');
        const small = btn.querySelector('small');
        if (small) btn.insertBefore(mark, small);
        else btn.append(mark);
      } else if (!isDirty && mark) mark.remove();
    }
  }
  for (const row of $('files').querySelectorAll('.file[data-key]')) {
    const k = row.dataset.key;
    const isDirty = unsaved.has(k);
    row.classList.toggle('dirty', isDirty);
    const btn = row.querySelector('.fileName');
    if (btn) {
      let mark = btn.querySelector('.dirtyMark');
      if (isDirty && !mark) btn.append(el('span', 'dirtyMark', '*'));
      else if (!isDirty && mark) mark.remove();
    }
  }
  $('save').title = unsaved.size ? '保存草稿（' + unsaved.size + ' 个未保存）  Ctrl+S' : '保存草稿  Ctrl+S';
}
function workspaceId(list = folders) {
  return list.map((f) => f.name).join(' + ').slice(0, 120) || 'C51_Project';
}
function recordRecent() {
  const id = workspaceId(folders);
  const entry = {
    id,
    label: id,
    folderCount: folders.length,
    fileCount: folders.reduce((s, f) => s + Object.keys(f.files).length, 0),
    scope: activeScopeKey(),
    updatedAt: Date.now(),
    snapshot: {
      folders: JSON.parse(JSON.stringify(folders)),
      current: project.name,
      activeKey: active,
      tabs: tabs.slice(),
      folded: [...folded],
      views: editor.snapshot(),
    },
  };
  recentWorkspaces = [entry, ...recentWorkspaces.filter((r) => r.id !== id)].slice(0, 6);
}
function sanitizeRecent(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list.slice(0, 6)) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id.length) continue;
    const snap = item.snapshot && typeof item.snapshot === 'object' ? item.snapshot : null;
    if (!snap || !Array.isArray(snap.folders) || !snap.folders.length) continue;
    out.push({
      id: item.id.slice(0, 120),
      label: String(item.label || item.id).slice(0, 120),
      folderCount: Number(item.folderCount) || snap.folders.length,
      fileCount: Number(item.fileCount) || 0,
      scope: String(item.scope || '').slice(0, 160),
      updatedAt: Number(item.updatedAt) || 0,
      snapshot: snap,
    });
  }
  return out;
}
function openRecentMenu() {
  const menu = $('recentMenu');
  menu.replaceChildren(el('h3', '', '最近工作区'));
  const curId = workspaceId(folders);
  if (!recentWorkspaces.length) {
    menu.append(el('p', '', '暂无最近工作区记录。保存或打开实训目录后会自动记住。'));
  } else {
    for (const item of recentWorkspaces) {
      const b = el('button', 'recentItem');
      b.dataset.recentId = item.id;
      const top = el('div', 'recentTitle');
      top.append(el('span', '', item.label));
      if (item.id === curId) top.append(el('small', '', '当前'));
      const meta = el(
        'div',
        'recentMeta',
        item.folderCount + ' 个目录 · ' + item.fileCount + ' 个文件' + (item.scope ? ' · ' + item.scope : ''),
      );
      b.append(top, meta);
      b.disabled = item.id === curId;
      b.onclick = () => {
        dismissMenu(true);
        restoreRecent(item.id);
      };
      menu.append(b);
    }
    menu.append(el('hr', ''));
    const clearBtn = el('button', '', '清空最近记录');
    clearBtn.onclick = () => {
      recentWorkspaces = [];
      dismissMenu(true);
      schedule();
      toast('已清空最近工作区记录');
    };
    menu.append(clearBtn);
  }
  showMenu($('wsMore'), menu);
}
async function restoreRecent(id) {
  if (isp || buildTask) return toast('请等待当前操作结束后切换工作区。');
  const entry = recentWorkspaces.find((r) => r.id === id);
  if (!entry?.snapshot) return toast('该最近工作区记录不可用。');
  if (unsaved.size > 0) {
    const names = [...unsaved].slice(0, 3).map(basename).join('、');
    const choice = await ask(
      '切换最近工作区？',
      '当前工作区有 ' +
        unsaved.size +
        ' 个未保存文件（' +
        names +
        (unsaved.size > 3 ? ' 等' : '') +
        '）。切换前会将当前工作区存入最近记录。',
      '保存并切换',
      null,
      '保留草稿直接切换',
    );
    if (!choice || isp || buildTask) return;
    if (choice === true) {
      unsaved.clear();
      syncDirtyMarks();
    }
  }
  recordRecent();
  try {
    const cloned = JSON.parse(JSON.stringify(entry.snapshot));
    const w = decodeWorkspace(cloned, getChip);
    stopCompile();
    firmware = null;
    rev++;
    unsaved.clear();
    clearScopeDiags();
    baselineCaptured.clear();
    lastAutoSnap.clear();
    ({ project, folders, tabs, folded } = w);
    active = '';
    editor.restoreViews(cloned.views);
    editor.show('', '', true);
    applyFolder(project, w.active || project.active);
    if (w.active) selectFile(w.active, project, true);
    else drawFiles();
    recordRecent();
    persist(false);
    log('已切换到最近工作区  ' + entry.label + '  ·  ISP 偏好已保留', 'ok');
    toast('已切换到工作区：' + entry.label);
  } catch (e) {
    toastError(e);
  }
}
function captureAutoIfDue(key, minGapMs = 15000) {
  const hit = locate(folders, key);
  if (!hit) return;
  const now = Date.now();
  if (now - (lastAutoSnap.get(key) || 0) < minGapMs) return;
  const res = fileHistory.capture(key, hit.folder.files[hit.file], 'auto', { ts: now });
  if (res.saved) lastAutoSnap.set(key, now);
}
function scheduleAutoSnapshot(key) {
  clearTimeout(autoSnapTimer);
  autoSnapTimer = setTimeout(() => {
    captureAutoIfDue(key, 15000);
    schedule();
  }, 15000);
}
function migrateFileTracking(from, to) {
  fileHistory.rename(from, to);
  if (baselineCaptured.has(from)) {
    baselineCaptured.delete(from);
    baselineCaptured.add(to);
  }
  if (lastAutoSnap.has(from)) {
    lastAutoSnap.set(to, lastAutoSnap.get(from));
    lastAutoSnap.delete(from);
  }
}
function formatHistTime(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function closeHistory() {
  if ($('historyVeil')) $('historyVeil').hidden = true;
  histTargetKey = '';
  histSelectedId = '';
}
function renderHistoryPreview(entry, currentContent) {
  const box = $('histPreview');
  const meta = $('histSelMeta');
  const restoreBtn = $('histRestore');
  if (!box) return;
  box.replaceChildren();
  for (const b of document.querySelectorAll('.histModeBtns button[data-hmode]')) {
    b.setAttribute('aria-pressed', String(b.dataset.hmode === histMode));
  }
  if (!entry) {
    if (meta) meta.textContent = '';
    if (restoreBtn) restoreBtn.disabled = true;
    box.append(el('div', 'histEmpty', '选择左侧快照可预览内容或查看与当前编辑版本的差异。'));
    return;
  }
  const same = entry.content === currentContent;
  const lines = entry.content.split('\n').length;
  if (meta)
    meta.textContent = `${REASON_LABELS[entry.reason] || entry.reason} · ${formatHistTime(entry.ts)} · ${lines} 行 · ${formatSize(entry.bytes)}${same ? '（与当前一致）' : ''}`;
  if (restoreBtn) restoreBtn.disabled = isp || !!buildTask || same;
  if (histMode === 'diff') {
    const diff = diffLines(entry.content, currentContent);
    if (same) {
      box.append(el('div', 'histEmpty', '此快照与当前编辑内容完全一致。'));
      return;
    }
    const frag = document.createDocumentFragment();
    for (const row of diff) {
      const cls = row.op === '+' ? 'diffRow add' : row.op === '-' ? 'diffRow del' : 'diffRow';
      const line = el('div', cls);
      line.append(el('span', 'diffMark', row.op), el('span', '', row.text));
      frag.append(line);
    }
    box.append(frag);
  } else {
    box.append(el('pre', 'histCode', entry.content));
  }
}
function renderHistoryModal() {
  const hit = locate(folders, histTargetKey);
  if (!hit) return closeHistory();
  const currentContent = hit.folder.files[hit.file];
  const items = fileHistory.list(histTargetKey);
  const st = fileHistory.stats(histTargetKey);
  text('histTitle', '文件历史 · ' + histTargetKey);
  text(
    'histMeta',
    `本文件 ${items.length} 条 · 共 ${st.totalCount} 条 · 已用 ${formatSize(st.totalBytes)} / ${formatSize(st.maxBytes)}`,
  );
  const listEl = $('histList');
  listEl.replaceChildren();
  if (!items.length) {
    histSelectedId = '';
    listEl.append(
      el('div', 'histEmpty', '该文件暂无历史快照。\n编辑、保存、编译时会自动记录，也可点「立即快照」手动保存。'),
    );
    renderHistoryPreview(null, currentContent);
    return;
  }
  if (!items.some((x) => x.id === histSelectedId)) histSelectedId = items[0].id;
  for (const item of items) {
    const btn = el('button', 'histItem' + (item.id === histSelectedId ? ' selected' : ''));
    btn.type = 'button';
    btn.role = 'option';
    btn.dataset.snapId = item.id;
    btn.setAttribute('aria-selected', String(item.id === histSelectedId));
    const top = el('div', 'histItemTop');
    const rCls = 'histReason' + (item.reason === 'before-restore' || item.reason === 'crash-recovery' ? ' backup' : '');
    top.append(el('span', rCls, REASON_LABELS[item.reason] || item.reason), el('span', 'histSize', formatSize(item.bytes)));
    btn.append(top, el('div', 'histTime', formatHistTime(item.ts)));
    btn.onclick = () => {
      histSelectedId = item.id;
      renderHistoryModal();
    };
    listEl.append(btn);
  }
  const selected = items.find((x) => x.id === histSelectedId) || items[0];
  renderHistoryPreview(selected, currentContent);
}
function openHistory(targetFolder = project, targetFile = project.active) {
  if (isp || buildTask) return toast('请等待当前操作完成后查看文件历史。');
  if (!targetFolder || !targetFile || !Object.hasOwn(targetFolder.files, targetFile)) {
    return toast('请先打开一个文件。');
  }
  histTargetKey = keyOf(targetFolder, targetFile);
  histSelectedId = '';
  histMode = 'content';
  $('historyVeil').hidden = false;
  renderHistoryModal();
}
function restoreSelectedSnapshot() {
  if (isp || buildTask || !histTargetKey || !histSelectedId) return;
  const hit = locate(folders, histTargetKey);
  if (!hit) return closeHistory();
  const { folder, file } = hit;
  const cur = folder.files[file];
  const res = fileHistory.restore(histTargetKey, histSelectedId, cur);
  if (!res) return toast('未找到该历史快照。');
  folder.files[file] = res.content;
  unsaved.add(histTargetKey);
  baselineCaptured.add(histTargetKey);
  restoringSnapshot = true;
  try {
    editor.setContent(histTargetKey, res.content);
  } finally {
    restoringSnapshot = false;
  }
  if (histTargetKey === active && isMarkdownFile(file) && mdMode !== 'edit') {
    syncMarkdownView();
  }
  syncDirtyMarks();
  changed();
  closeHistory();
  const note = res.backup?.saved ? '，恢复前内容已自动备份' : '';
  log('已恢复文件历史  ' + histTargetKey + (res.backup?.saved ? '  ·  恢复前内容已自动备份' : ''), 'ok');
  toast('已恢复历史版本' + note + '，旧 HEX 已失效。');
}
function toastError(e) {
  const msg = e?.message || String(e);
  toast(msg);
  log(msg, 'err');
}
function save(show = false) {
  clearTimeout(autoSave);
  const base = {
    folders,
    current: project.name,
    activeKey: active,
    tabs,
    folded: [...folded],
    unsaved: [...unsaved],
    sessionClean: unsaved.size === 0 && !dirty,
    font,
    palette,
    accent,
    layout: getLayout(),
    isp: ispPrefs,
    ispExt,
    serialPrefs: uart ? uart.getPrefs() : undefined,
    views: editor.snapshot(),
  };
  const res = packAndWriteDraft(base, {
    recent: recentWorkspaces.slice(0, 6),
    history: fileHistory,
    write: (content) => {
      if (native) {
        if (!post('draft', { body: content })) throw Error('保存失败，请立即备份工作区 ZIP。');
      } else {
        localStorage.setItem('doujiang.ide.v2', content);
      }
    },
  });
  if (res.ok) {
    if (!native) saved();
    if (res.trimmed) {
      text('state', '存储紧张 · 已精简旧历史并保留当前草稿');
      if (show || !quotaWarned) {
        quotaWarned = true;
        toast('本地存储配额紧张，已自动精简旧历史并保留当前工作区。');
      }
    } else if (show) {
      toast(native ? '正在保存本地草稿' : '已保存到本地草稿');
    }
  } else {
    text('state', '存储空间不足，请导出 ZIP 备份');
    toast('本地存储配额不足，当前内容仍在编辑区，请立即导出 ZIP 备份。');
  }
}
function saved() {
  if (dirty || buildTask) return;
  text('state', unsaved.size ? '已自动留存草稿 · ' + unsaved.size + ' 未保存' : '本地草稿已保存');
}
function schedule() {
  clearTimeout(autoSave);
  dirty = true;
  text('state', '正在编辑');
  autoSave = setTimeout(() => persist(), 500);
}
function persist(show = false) {
  if (!draftWritable) {
    clearTimeout(autoSave);
    text('state', '草稿未保存，请导出 ZIP');
    if (show) toast('未能读取原草稿，已暂停保存。请先导出工作区 ZIP，再重启重试。');
    return;
  }
  dirty = false;
  if (show) {
    const toSnap = new Set(unsaved);
    if (active) toSnap.add(active);
    for (const k of toSnap) {
      const hit = locate(folders, k);
      if (hit) fileHistory.capture(k, hit.folder.files[hit.file], 'save');
    }
    unsaved.clear();
    if ($('recoveryBar')) $('recoveryBar').hidden = true;
    recordRecent();
    syncDirtyMarks();
  }
  save(show);
}
function prefs() {
  const dark = paintTheme(palette, accent);
  if (native) post('palette', { name: dark ? 'dark' : 'light' });
  root.style.setProperty('--code', font + 'px');
  text('size', font);
  editor.resize();
}
function recover(content) {
  if (started) return;
  started = true;
  // An empty response is a new workspace. A failed or late read must never overwrite a draft.
  draftWritable = content !== null;
  let first = project.active;
  let abnormalExit = false;
  if (content)
    try {
      const state = JSON.parse(content);
      const w = decodeWorkspace(state, getChip);
      ({ project, folders, tabs, folded } = w);
      first = w.active;
      font = Math.min(24, Math.max(12, +state.font || 16));
      ({ palette, accent } = appearance(state));
      ispPrefs = normalizeIspPrefs(state.isp, project);
      ispExt = normalizeIspExt(state.ispExt, state.isp);
      uart?.applyPrefs(state.serialPrefs);
      unsaved = new Set(
        (Array.isArray(state.unsaved) ? state.unsaved : []).filter((k) => locate(folders, k)),
      );
      recentWorkspaces = sanitizeRecent(state.recent);
      fileHistory = createHistory(state.fileHistory || state.history);
      if (state.sessionClean === false && unsaved.size > 0) {
        abnormalExit = true;
        for (const k of unsaved) {
          const hit = locate(folders, k);
          if (hit) fileHistory.capture(k, hit.folder.files[hit.file], 'crash-recovery');
        }
      }
      editor.restoreViews(state.views);
      restoreLayout(state.layout);
    } catch {
      ispPrefs = normalizeIspPrefs(null, project);
      ispExt = normalizeIspExt(null, null);
      fileHistory = createHistory();
      draftWritable = false;
    }
  else {
    ispPrefs = normalizeIspPrefs(null, project);
    ispExt = normalizeIspExt(null, null);
    uart?.applyPrefs(null);
    fileHistory = createHistory();
  }
  prefs();
  applyFolder(project);
  if (first) selectFile(first, project, true);
  else drawFiles();
  log('SDCC 4.2.0  ·  MCS-51  ·  离线编译器就绪', 'ok');
  if (!draftWritable) {
    text('state', '草稿读取失败，已暂停保存');
    toastError(Error('未能读取原草稿，已暂停保存。请先导出工作区 ZIP，再重启重试。'));
    return;
  }
  log(content ? '恢复工作区  ' + project.name : '已打开  ' + project.active + '    按 F7 编译');
  if (abnormalExit) {
    const msg = '检测到上次异常退出，已自动恢复 ' + unsaved.size + ' 个未保存文件的草稿。';
    if ($('recoveryBar') && $('recoveryMsg')) {
      text('recoveryMsg', msg);
      $('recoveryBar').hidden = false;
    }
    log(msg, 'warn');
    text('state', '已从异常退出恢复草稿');
  } else {
    text('state', content ? '已恢复草稿' : '本地工作区');
  }
}
function changed() {
  rev++;
  if (buildDiags.length) {
    buildDiags = [];
    syncEditorDiags();
    renderProblems();
  }
  if (firmware) {
    firmware = null;
    paintFirmware();
    log('编译内容已更改，已清除待烧录文件。', 'warn');
  }
  schedule();
  update();
  if (started) scheduleLint();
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
  const link = $('scopeLink');
  const mode = scopeMode === 'manual' ? '锁定' : '自动';
  link.title = '编译项目 · ' + mode + ' · ' + activeScopeKey();
  link.setAttribute('aria-label', link.title);
  link.querySelector('span').textContent = mode + ' · ' + (activeScope ? basename(activeScope) : project.name);
  const items = [new Option('自动识别 · ' + autoLabel, '__auto__')];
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
    clearScopeDiags();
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
  $('rate').value = ispExt.autoRate ? '0' : String(ispPrefs.rate);
  $('ispMode').value = ispExt.mode;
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
  // A root switch must move the editor too: edits are written to project.active.
  if (folder !== project) return selectFile(folder.active, folder);
  applyFolder(folder);
  drawFiles();
  scheduleLint();
  schedule();
}
function selectFile(name, p = project, initial = false) {
  if (isp || !folders.includes(p) || !Object.hasOwn(p.files, name)) return;
  const key = keyOf(p, name);
  if (!tabs.includes(key)) tabs.push(key);
  if (key !== active) {
    if (!initial && active && unsaved.has(active)) captureAutoIfDue(active, 0);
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
  scheduleLint(120);
}
function showTreeMenu(items, trigger) {
  const menu = $('treeMenu');
  menu.replaceChildren();
  for (const item of items) {
    if (item === '-') {
      menu.append(el('hr', ''));
      continue;
    }
    const b = el('button', item.danger ? 'danger' : '', item.label);
    b.role = 'menuitem';
    b.onclick = () => {
      dismissMenu(true);
      if (!isp && !buildTask) item.run();
    };
    menu.append(b);
  }
  showMenu(trigger, menu);
}
function openDirMenu(folder, dirPath, e) {
  if (isp || buildTask) return;
  const isPinned = folder === project && scopeMode === 'manual' && activeScope === dirPath;
  const isRoot = !dirPath;
  showTreeMenu(
    [
      {
        label: isPinned ? '恢复自动识别项目' : '设为当前编译项目',
        run: () => pinScope(folder, isPinned ? null : dirPath),
      },
      '-',
      { label: '新建文件', run: () => newFile(null, folder, dirPath) },
      { label: '新建子目录', run: () => newDir(folder, dirPath) },
      { label: isRoot ? '重命名文件夹' : '重命名 / 移动目录', run: () => moveDir(folder, dirPath) },
      { label: '复制目录', run: () => copyDir(folder, dirPath) },
      '-',
      {
        label: isRoot ? '移出工作区' : '删除目录',
        danger: true,
        run: () => (isRoot ? removeFolder(folder) : deleteDir(folder, dirPath)),
      },
    ],
    e,
  );
}
function openFileMenu(folder, name, e) {
  if (isp || buildTask) return;
  showTreeMenu(
    [
      { label: '文件历史', run: () => openHistory(folder, name) },
      '-',
      { label: '重命名文件', run: () => newFile(name, folder) },
      { label: '移动文件', run: () => moveFile(name, folder) },
      { label: '复制文件', run: () => copyFile(name, folder) },
      '-',
      { label: '删除文件', danger: true, run: () => deleteFile(name, folder) },
    ],
    e,
  );
}
function runWorkspaceSearch() {
  const input = $('wsQuery');
  if (!input) return;
  const q = input.value.trim();
  const resBox = $('wsResults');
  if (!q) {
    resBox.hidden = true;
    $('files').hidden = false;
    return;
  }
  const mode = $('wsMode')?.value || 'all';
  const result = searchWorkspace(folders, q, mode);
  drawSearchResults(resBox, result, (hit) => {
    selectFile(hit.file, hit.folder);
    if (hit.kind === 'content') editor.jump(hit.line);
  });
  $('files').hidden = true;
  resBox.hidden = false;
}
function syncMarkdownView() {
  const isMd = !!active && isMarkdownFile(project.active);
  const modeBar = $('mdModes');
  const pane = $('sourcePane');
  const preview = $('mdPreview');
  if (!modeBar || !pane || !preview) return;
  modeBar.hidden = !isMd;
  if (!isMd) {
    pane.hidden = !active;
    $('editor').hidden = !active;
    preview.hidden = true;
    pane.classList.remove('mdSplit', 'mdPreviewOnly');
    return;
  }
  pane.hidden = false;
  for (const b of modeBar.querySelectorAll('button[data-md]'))
    b.setAttribute('aria-pressed', String(b.dataset.md === mdMode));
  const showEdit = mdMode !== 'preview';
  const showPrev = mdMode !== 'edit';
  $('editor').hidden = !showEdit;
  preview.hidden = !showPrev;
  pane.classList.toggle('mdSplit', mdMode === 'split');
  pane.classList.toggle('mdPreviewOnly', mdMode === 'preview');
  if (showPrev) {
    renderMarkdown(preview, project.files[project.active] || '', {
      file: project.active,
      assets: project.assets,
      onOpenLink: (targetPath) => {
        const hit = Object.keys(project.files).find((k) => k.toLowerCase() === targetPath.toLowerCase());
        if (hit) selectFile(hit, project);
        else toast('工作区未找到链接文件：' + targetPath);
      },
    });
  }
  if (showEdit) editor.resize();
}
function drawFiles() {
  if (!$('treeMenu').hidden) dismissMenu();
  drawScopeSelect();
  drawWorkspace({
    folders,
    project,
    scope: activeScope,
    scopeMode,
    active,
    tabs,
    folded,
    unsaved,
    select: selectFile,
    close: closeTab,
    dirMenu: openDirMenu,
    fileMenu: openFileMenu,
    schedule,
  });
  if ($('wsQuery')?.value.trim()) runWorkspaceSearch();
  $('empty').hidden = !!active;
  $('touchKeys').hidden = !active || (isMarkdownFile(project.active) && mdMode === 'preview');
  syncMarkdownView();
  if (!active) text('pos', '');
  syncDirtyMarks();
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
  const hadUnsaved = unsaved.has(key);
  tabs.splice(index, 1);
  if (hadUnsaved) {
    persist(false);
    if (draftWritable) toast('「' + basename(key) + '」有未保存改动（已留存本地草稿，可随时重开或按 Ctrl+S 保存）');
    else toast('改动仅保留在本次会话，请导出工作区 ZIP。');
  }
  // Source and its undo history stay in the workspace.
  if (active === key) chooseNext(index);
  else {
    drawFiles();
    schedule();
  }
}
function expandAncestors(folder, relPath) {
  let prefix = folder.name;
  folded.delete(prefix + '/');
  for (const part of relPath.split('/')) {
    if (!part) continue;
    folded.delete(prefix + '/' + part);
    prefix += '/' + part;
  }
}
function copySuggestion(name, existing) {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  const occupied = new Set(Object.keys(existing).map((k) => k.toLowerCase()));
  let i = 1,
    candidate = stem + '_copy' + ext;
  while (occupied.has(candidate.toLowerCase())) candidate = stem + '_copy' + ++i + ext;
  return candidate;
}
function copyDirSuggestion(dirPath, existingDirs) {
  const occupied = new Set([...existingDirs].map((d) => d.toLowerCase()));
  let i = 1,
    candidate = dirPath + '_copy';
  while (occupied.has(candidate.toLowerCase())) candidate = dirPath + '_copy' + ++i;
  return candidate;
}
function resolveTargetFile(raw, defaultFolder) {
  const clean = raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const slash = clean.indexOf('/');
  if (slash > 0) {
    const dest = folders.find((f) => f.name === clean.slice(0, slash));
    if (dest && validPath(clean.slice(slash + 1))) return { folder: dest, file: clean.slice(slash + 1) };
  }
  return { folder: defaultFolder, file: clean };
}
async function newFile(old, targetFolder = project, prefixDir = '') {
  if (isp || buildTask) return;
  const p = targetFolder || project;
  const initial = old || (prefixDir ? prefixDir + '/module.c' : 'module.c');
  const name = await ask(
    old ? '重命名文件' : '新建文件',
    '保存到 ' + p.name + '。支持相对路径，如 src/led.c、include/led.h、README.md、notes.txt、config.json 或 boot.asm。重命名后请同步修改引用。',
    '确定',
    initial,
  );
  if (!name || name === old || isp || !folders.includes(p)) return;
  if (!validPath(name)) return toast('请使用简短的相对路径和 .c、.h、.md、.txt、.json 或 .asm 扩展名。');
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
    if (unsaved.has(from)) {
      unsaved.delete(from);
      unsaved.add(to);
    }
    if (active === from) active = to;
    if (p.active === old) p.active = name;
    editor.rename(from, to);
    migrateFileTracking(from, to);
    if (p.encodings?.[old]) {
      p.encodings[name] = p.encodings[old];
      delete p.encodings[old];
    }
    if (p === project) applyFolder(p, p.active);
  }
  changed();
  selectFile(name, p);
}
async function moveFile(file, srcFolder = project) {
  if (isp || buildTask || !folders.includes(srcFolder) || !Object.hasOwn(srcFolder.files, file)) return;
  const raw = await ask(
    '移动文件',
    '输入新相对路径（同目录如 sub/' +
      basename(file) +
      '，跨工作区目录可写 目标文件夹/' +
      basename(file) +
      '）。',
    '移动',
    file,
  );
  if (!raw || isp || !folders.includes(srcFolder)) return;
  const { folder: dstFolder, file: dstFile } = resolveTargetFile(raw, srcFolder);
  if (dstFolder === srcFolder && dstFile === file) return;
  if (!validPath(dstFile)) return toast('目标路径无效，请使用简短的 .c、.h、.md、.txt、.json 或 .asm 路径。');
  if (dstFolder !== srcFolder && Object.keys(srcFolder.files).length <= 1)
    return toast('不能移空最后一个文件，请先保留至少一个文件或直接复制。');
  if (Object.hasOwn(dstFolder.files, dstFile)) return toast('目标位置已存在同名文件。');
  const nextFolders = folders.map((f) => {
    if (f === srcFolder && f === dstFolder) {
      const files = { ...f.files };
      delete files[file];
      files[dstFile] = f.files[file];
      return { ...f, files };
    }
    if (f === srcFolder) {
      const files = { ...f.files };
      delete files[file];
      return { ...f, files };
    }
    if (f === dstFolder) {
      return { ...f, files: { ...f.files, [dstFile]: srcFolder.files[file] } };
    }
    return f;
  });
  try {
    for (const f of nextFolders) if (f === srcFolder || f === dstFolder) checkFolder(f.files, true);
    checkSpace(nextFolders);
  } catch (e) {
    return toastError(e);
  }
  const content = srcFolder.files[file];
  const enc = srcFolder.encodings?.[file];
  delete srcFolder.files[file];
  if (srcFolder.encodings) delete srcFolder.encodings[file];
  dstFolder.files[dstFile] = content;
  if (enc) {
    if (!dstFolder.encodings) dstFolder.encodings = {};
    dstFolder.encodings[dstFile] = enc;
  }
  if (srcFolder.active === file) srcFolder.active = Object.keys(srcFolder.files)[0];
  const from = keyOf(srcFolder, file),
    to = keyOf(dstFolder, dstFile);
  tabs = tabs.map((k) => (k === from ? to : k));
  if (unsaved.has(from)) {
    unsaved.delete(from);
    unsaved.add(to);
  }
  if (active === from) active = to;
  editor.rename(from, to);
  migrateFileTracking(from, to);
  dstFolder.active = dstFile;
  applyFolder(dstFolder, dstFile);
  changed();
  selectFile(dstFile, dstFolder);
  toast('已移动到 ' + to);
}
async function copyFile(file, srcFolder = project) {
  if (isp || buildTask || !folders.includes(srcFolder) || !Object.hasOwn(srcFolder.files, file)) return;
  const raw = await ask(
    '复制文件',
    '输入副本路径（支持同目录相对路径或 目标文件夹/相对路径）。',
    '复制',
    copySuggestion(file, srcFolder.files),
  );
  if (!raw || isp || !folders.includes(srcFolder)) return;
  const { folder: dstFolder, file: dstFile } = resolveTargetFile(raw, srcFolder);
  if (!validPath(dstFile)) return toast('副本路径无效，请使用简短的 .c、.h、.md、.txt、.json 或 .asm 路径。');
  if (Object.hasOwn(dstFolder.files, dstFile)) return toast('目标位置已存在同名文件。');
  const files = { ...dstFolder.files, [dstFile]: srcFolder.files[file] };
  try {
    checkFolder(files, true);
    checkSpace(folders.map((f) => (f === dstFolder ? { ...dstFolder, files } : f)));
  } catch (e) {
    return toastError(e);
  }
  dstFolder.files = files;
  changed();
  selectFile(dstFile, dstFolder);
  toast('已复制到 ' + keyOf(dstFolder, dstFile));
}
async function newDir(folder = project, parentPath = '') {
  if (isp || buildTask || !folders.includes(folder)) return;
  const raw = await ask(
    '新建子目录',
    '在 ' + folder.name + ' 中新建目录，支持多级路径（如 a/b/c）。',
    '新建',
    parentPath ? parentPath + '/sub' : 'sub',
  );
  if (!raw || isp || !folders.includes(folder)) return;
  const dir = raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!validDirPath(dir)) return toast('目录路径无效或层级超过上限（最多 12 层）。');
  const dirs = collectDirs(folder);
  const lower = dir.toLowerCase();
  if ([...dirs].some((d) => d.toLowerCase() === lower)) return toast('该目录已存在。');
  if (Object.keys(folder.files).some((f) => f.toLowerCase() === lower)) return toast('目录与现有文件重名。');
  folder.dirs = [...new Set([...(folder.dirs || []), dir])];
  expandAncestors(folder, dir);
  drawFiles();
  schedule();
  toast('已新建目录 ' + keyOf(folder, dir));
}
async function moveDir(folder = project, dirPath = '') {
  if (isp || buildTask || !folders.includes(folder)) return;
  if (!dirPath) {
    const next = await ask('重命名文件夹', '修改工作区根目录名称。', '确定', folder.name);
    if (!next || next === folder.name || isp || !folders.includes(folder)) return;
    if (!validFolder.test(next) || safeTitle(next) !== next) return toast('请使用简短的文件夹名称。');
    if (folders.some((f) => f !== folder && f.name.toLowerCase() === next.toLowerCase()))
      return toast('已存在同名工作区目录。');
    const oldPrefix = folder.name + '/',
      newPrefix = next + '/';
    for (const f of Object.keys(folder.files)) {
      editor.rename(oldPrefix + f, newPrefix + f);
      migrateFileTracking(oldPrefix + f, newPrefix + f);
    }
    fileHistory.renamePrefix(oldPrefix, newPrefix);
    tabs = tabs.map((k) => (k.startsWith(oldPrefix) ? newPrefix + k.slice(oldPrefix.length) : k));
    unsaved = new Set([...unsaved].map((k) => (k.startsWith(oldPrefix) ? newPrefix + k.slice(oldPrefix.length) : k)));
    folded = new Set([...folded].map((k) => (k.startsWith(oldPrefix) ? newPrefix + k.slice(oldPrefix.length) : k)));
    if (active.startsWith(oldPrefix)) active = newPrefix + active.slice(oldPrefix.length);
    folder.name = next;
    changed();
    applyFolder(folder, folder.active);
    drawFiles();
    return;
  }
  const raw = await ask(
    '重命名 / 移动目录',
    '输入 ' + folder.name + ' 内的新目录路径，目录下全部源码和子目录将同步移动。',
    '确定',
    dirPath,
  );
  if (!raw || isp || !folders.includes(folder)) return;
  const next = raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (next === dirPath) return;
  if (!validDirPath(next)) return toast('目标目录路径无效或层级超限。');
  if (next.toLowerCase().startsWith(dirPath.toLowerCase() + '/')) return toast('不能将目录移动到自身子目录内。');
  const existingDirs = collectDirs(folder);
  const nextLower = next.toLowerCase();
  if ([...existingDirs].some((d) => d.toLowerCase() === nextLower)) return toast('目标目录已存在。');
  if (Object.keys(folder.files).some((f) => f.toLowerCase() === nextLower)) return toast('目标路径与现有文件重名。');
  const rewrite = (p) => (p === dirPath ? next : p.startsWith(dirPath + '/') ? next + p.slice(dirPath.length) : p);
  const nextFiles = {};
  const renames = [];
  for (const [k, v] of Object.entries(folder.files)) {
    const nk = rewrite(k);
    nextFiles[nk] = v;
    if (nk !== k) renames.push([k, nk]);
  }
  try {
    checkFolder(nextFiles, true);
    checkSpace(folders.map((f) => (f === folder ? { ...folder, files: nextFiles } : f)));
  } catch (e) {
    return toastError(e);
  }
  folder.files = nextFiles;
  if (Array.isArray(folder.dirs)) folder.dirs = [...new Set(folder.dirs.map(rewrite).filter(validDirPath))];
  if (Array.isArray(folder.manifests)) folder.manifests = [...new Set(folder.manifests.map(rewrite))];
  if (folder.configs) {
    const nc = {};
    for (const [k, v] of Object.entries(folder.configs)) nc[rewrite(k)] = v;
    folder.configs = nc;
  }
  if (folder.encodings) {
    const ne = {};
    for (const [k, v] of Object.entries(folder.encodings)) ne[rewrite(k)] = v;
    folder.encodings = ne;
  }
  if (folder.assets) {
    const na = {};
    for (const [k, v] of Object.entries(folder.assets)) na[rewrite(k)] = v;
    folder.assets = na;
  }
  if (folder.manualProject) folder.manualProject = rewrite(folder.manualProject);
  folder.active = rewrite(folder.active);
  for (const [oldF, newF] of renames) {
    const from = keyOf(folder, oldF),
      to = keyOf(folder, newF);
    tabs = tabs.map((k) => (k === from ? to : k));
    if (unsaved.has(from)) {
      unsaved.delete(from);
      unsaved.add(to);
    }
    if (active === from) active = to;
    editor.rename(from, to);
    migrateFileTracking(from, to);
  }
  const fPrefix = folder.name + '/';
  folded = new Set(
    [...folded].map((k) => (k.startsWith(fPrefix) ? fPrefix + rewrite(k.slice(fPrefix.length)) : k)),
  );
  expandAncestors(folder, next);
  changed();
  if (folder === project) applyFolder(folder, folder.active);
  drawFiles();
  toast('已移动目录到 ' + keyOf(folder, next));
}
async function copyDir(folder = project, dirPath = '') {
  if (isp || buildTask || !folders.includes(folder)) return;
  if (!dirPath) {
    const name = await ask('复制文件夹', '在工作区创建该目录的完整副本。', '复制', uniqueName(folder.name + '_copy', folders));
    if (!name || isp || !folders.includes(folder)) return;
    if (!validFolder.test(name) || safeTitle(name) !== name) return toast('请使用简短的文件夹名称。');
    const clone = JSON.parse(JSON.stringify(folder));
    clone.name = name;
    try {
      folders = appendFolders(folders, [clone], ispPrefs.chip, ispPrefs.soft);
      selectFile(clone.active, clone);
      persist();
      toast('已复制目录 ' + clone.name);
    } catch (e) {
      toastError(e);
    }
    return;
  }
  const dirs = collectDirs(folder);
  const raw = await ask('复制目录', '输入 ' + folder.name + ' 内的目标目录路径。', '复制', copyDirSuggestion(dirPath, dirs));
  if (!raw || isp || !folders.includes(folder)) return;
  const dest = raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!validDirPath(dest)) return toast('目标目录路径无效或层级超限。');
  if (dest.toLowerCase() === dirPath.toLowerCase() || dest.toLowerCase().startsWith(dirPath.toLowerCase() + '/'))
    return toast('不能复制到自身目录内。');
  if ([...dirs].some((d) => d.toLowerCase() === dest.toLowerCase())) return toast('目标目录已存在。');
  const nextFiles = { ...folder.files };
  for (const [k, v] of Object.entries(folder.files)) {
    if (k.startsWith(dirPath + '/')) nextFiles[dest + k.slice(dirPath.length)] = v;
  }
  const nextDirs = [...(folder.dirs || [])];
  if (nextDirs.includes(dirPath) || Object.keys(nextFiles).length === Object.keys(folder.files).length) nextDirs.push(dest);
  for (const d of folder.dirs || []) {
    if (d.startsWith(dirPath + '/')) nextDirs.push(dest + d.slice(dirPath.length));
  }
  try {
    checkFolder(nextFiles, true);
    checkSpace(folders.map((f) => (f === folder ? { ...folder, files: nextFiles, dirs: nextDirs } : f)));
  } catch (e) {
    return toastError(e);
  }
  folder.files = nextFiles;
  if (nextDirs.length) folder.dirs = [...new Set(nextDirs)];
  if (Array.isArray(folder.manifests)) {
    const added = folder.manifests
      .filter((m) => m === dirPath || m.startsWith(dirPath + '/'))
      .map((m) => (m === dirPath ? dest : dest + m.slice(dirPath.length)));
    if (added.length) folder.manifests = [...new Set([...folder.manifests, ...added])];
  }
  if (folder.configs) {
    for (const [k, v] of Object.entries(folder.configs)) {
      if (k === dirPath || k.startsWith(dirPath + '/')) {
        folder.configs[k === dirPath ? dest : dest + k.slice(dirPath.length)] = { ...v };
      }
    }
  }
  if (folder.encodings) {
    for (const [k, v] of Object.entries(folder.encodings)) {
      if (k.startsWith(dirPath + '/')) folder.encodings[dest + k.slice(dirPath.length)] = v;
    }
  }
  if (folder.assets) {
    for (const [k, v] of Object.entries(folder.assets)) {
      if (k.startsWith(dirPath + '/')) folder.assets[dest + k.slice(dirPath.length)] = v;
    }
  }
  expandAncestors(folder, dest);
  changed();
  drawFiles();
  toast('已复制目录到 ' + keyOf(folder, dest));
}
async function deleteDir(folder = project, dirPath = '') {
  if (isp || buildTask || !folders.includes(folder) || !dirPath) return;
  const affected = Object.keys(folder.files).filter((f) => f.startsWith(dirPath + '/'));
  if (affected.length >= Object.keys(folder.files).length)
    return toast('该目录包含全部源码，请直接移出整个工作区文件夹。');
  const dirtyAffected = affected.filter((f) => unsaved.has(keyOf(folder, f)));
  if (
    !(await ask(
      '删除目录 ' + dirPath + '？',
      (dirtyAffected.length
        ? '注意：包含 ' +
          dirtyAffected.length +
          ' 个未保存文件（' +
          dirtyAffected.slice(0, 3).map(basename).join('、') +
          '）。\n'
        : '') +
        '将删除目录内 ' +
        affected.length +
        ' 个工作区文件及编辑记录，原磁盘文件不受影响。',
      '删除',
    )) ||
    isp ||
    !folders.includes(folder)
  )
    return;
  for (const f of affected) {
    const k = keyOf(folder, f);
    delete folder.files[f];
    unsaved.delete(k);
    editor.forget(k);
    fileHistory.remove(k);
    baselineCaptured.delete(k);
    lastAutoSnap.delete(k);
    tabs = tabs.filter((t) => t !== k);
    if (active === k) active = '';
  }
  if (Array.isArray(folder.dirs))
    folder.dirs = folder.dirs.filter((d) => d !== dirPath && !d.startsWith(dirPath + '/'));
  if (Array.isArray(folder.manifests))
    folder.manifests = folder.manifests.filter((m) => m !== dirPath && !m.startsWith(dirPath + '/'));
  if (folder.configs) {
    for (const k of Object.keys(folder.configs)) {
      if (k === dirPath || k.startsWith(dirPath + '/')) delete folder.configs[k];
    }
  }
  const fPrefix = folder.name + '/';
  folded = new Set(
    [...folded].filter(
      (k) => !(k === fPrefix + dirPath || k.startsWith(fPrefix + dirPath + '/')),
    ),
  );
  if (folder.projectMode === 'manual' && (folder.manualProject === dirPath || folder.manualProject.startsWith(dirPath + '/'))) {
    folder.projectMode = 'auto';
    folder.manualProject = '';
  }
  if (!Object.hasOwn(folder.files, folder.active)) folder.active = Object.keys(folder.files)[0];
  changed();
  if (!active) {
    const next = locate(folders, tabs.at(-1));
    if (next) selectFile(next.file, next.folder);
    else {
      applyFolder(folder, folder.active);
      editor.show('', '');
      drawFiles();
    }
  } else {
    if (folder === project) applyFolder(folder, project.active);
    drawFiles();
  }
  toast('已删除目录 ' + dirPath);
}
async function deleteFile(name, targetFolder = project) {
  if (isp || buildTask) return;
  const p = targetFolder || project;
  if (!folders.includes(p) || !Object.hasOwn(p.files, name)) return;
  if (Object.keys(p.files).length === 1) return toast('最后一个文件可随文件夹一起移出工作区。');
  if (
    !(await ask(
      '删除 ' + name + '？',
      '将删除工作区里的副本及编辑记录，原文件不受影响。仅关闭标签请点上方的 ×。',
      '删除',
    )) ||
    isp ||
    !folders.includes(p)
  )
    return;
  const key = keyOf(p, name);
  delete p.files[name];
  if (p.encodings) delete p.encodings[name];
  unsaved.delete(key);
  if (p.active === name) p.active = Object.keys(p.files)[0];
  editor.forget(key);
  fileHistory.remove(key);
  baselineCaptured.delete(key);
  lastAutoSnap.delete(key);
  changed();
  if (tabs.includes(key)) closeTab(key);
  else drawFiles();
}
async function removeFolder(p) {
  if (isp || buildTask) return;
  const prefix = p.name + '/';
  const dirtyInFolder = [...unsaved].filter((k) => k.startsWith(prefix));
  if (
    !(await ask(
      '移出 ' + p.name + '？',
      (dirtyInFolder.length
        ? '注意：该目录包含 ' +
          dirtyInFolder.length +
          ' 个未保存文件（' +
          dirtyInFolder.slice(0, 3).map(basename).join('、') +
          '）。\n'
        : '') + '将移除工作区里的全部草稿和标签。未导出的改动会丢失，原目录不会被删除。',
      '移出',
    )) ||
    isp
  )
    return;
  const wasCurrent = p === project;
  folders = folders.filter((f) => f !== p);
  tabs = tabs.filter((k) => !k.startsWith(prefix));
  unsaved = new Set([...unsaved].filter((k) => !k.startsWith(prefix)));
  folded = new Set([...folded].filter((k) => !k.startsWith(prefix)));
  for (const n of Object.keys(p.files)) {
    const fk = keyOf(p, n);
    editor.forget(fk);
    baselineCaptured.delete(fk);
    lastAutoSnap.delete(fk);
  }
  fileHistory.removePrefix(prefix);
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
function shareSource() {
  if (!active) return toast('请先打开要分享的文件。');
  if (!native) return toast('当前环境不支持系统分享，请使用导出功能保存文件。');
  try {
    const data = encode(project.files[project.active].replace(/\n/g, '\r\n'), fileGbk(project, project.active, activeConfig().gbk));
    post('share', { name: basename(project.active), body: base64(data) });
  } catch (e) {
    toastError(e);
  }
}
function exportSource() {
  try {
    write(
      basename(project.active),
      encode(project.files[project.active].replace(/\n/g, '\r\n'), fileGbk(project, project.active, activeConfig().gbk)),
    );
  } catch (e) {
    toastError(e);
  }
}
function scopeAssets(folder, scope = '') {
  if (!folder?.assets) return undefined;
  if (!scope) return { ...folder.assets };
  const prefix = scope + '/';
  const out = {};
  for (const [k, v] of Object.entries(folder.assets)) {
    if (k.startsWith(prefix)) out[k.slice(prefix.length)] = v;
  }
  return Object.keys(out).length ? out : undefined;
}
function scopeEncodings(folder, scope = '') {
  if (!folder?.encodings) return undefined;
  if (!scope) return { ...folder.encodings };
  const prefix = scope + '/';
  const out = {};
  for (const [k, v] of Object.entries(folder.encodings)) {
    if (k.startsWith(prefix)) out[k.slice(prefix.length)] = v;
  }
  return Object.keys(out).length ? out : undefined;
}
function exportArchive(sourceOnly = false) {
  try {
    const cfg = activeConfig();
    const scoped = {
      name: basename(activeScope) || project.name,
      files: scopeFiles(project, activeScope),
      assets: scopeAssets(project, activeScope),
      encodings: scopeEncodings(project, activeScope),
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
function openFiles(kind = '') {
  if (isp || reading || buildTask) return;
  closeSides();
  parts = '';
  incoming = [];
  if (native) {
    reading = post('open', { zipOnly: kind === 'zip' });
    return;
  }
  $('picker').accept = kind === 'zip' ? '.zip' : kind === 'hex' ? '.hex,.ihx' : '.c,.h,.md,.txt,.json,.asm,.uvproj,.zip,.hex,.ihx';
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
function formatSize(n) {
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KiB';
  return (n / 1048576).toFixed(2) + ' MiB';
}
function renderZipPreview(info) {
  const box = $('zipPreview');
  if (!box) return;
  box.replaceChildren();
  const meta = el('div', 'zipMeta');
  meta.append(
    el('span', '', info.fileCount + ' 个文件'),
    el('span', '', info.dirCount + ' 个目录'),
    el('span', '', '识别 ' + info.projectCount + ' 个项目'),
    el('span', '', '解压 ' + formatSize(info.totalBytes)),
  );
  if (info.skipped.length) meta.append(el('span', '', '跳过 ' + info.skipped.length + ' 项'));
  box.append(meta);
  for (const w of info.warnings) box.append(el('div', 'zipWarn', '提示：' + w));
  const limit = 120;
  for (const entry of info.entries.slice(0, limit)) {
    const row = el('div', 'zipRow');
    row.append(
      el('span', 'zipName', entry.name),
      el('span', 'zipTag', entry.encoding),
      el('span', 'zipSize', formatSize(entry.size)),
    );
    row.title = entry.name;
    box.append(row);
  }
  if (info.entries.length > limit)
    box.append(el('div', 'zipWarn', '仅显示前 ' + limit + ' 项，其余 ' + (info.entries.length - limit) + ' 项将一并安全导入。'));
  for (const sk of info.skipped.slice(0, 12)) {
    const row = el('div', 'zipRow');
    row.append(el('span', 'zipName', sk.name), el('span', 'zipTag', sk.reason));
    box.append(row);
  }
  box.hidden = false;
}
async function importFiles(items, folder = false, wholeTree = false, external = false) {
  if (!items.length) return;
  if (isp || buildTask) return toast('请等待当前操作结束后重新打开。');
  try {
    let preExtracted = null;
    if (items.some((i) => /\.zip$/i.test(i.name))) {
      if (items.length !== 1) throw Error('请逐次添加 ZIP。每个 ZIP 可以包含多个目录。');
      const zipItem = items[0];
      const info = inspectZip(zipItem.data);
      const pending = ask(
        '预览压缩包 · ' + zipItem.name,
        '导入前请核对目录结构、编码与文件数量。同名目录将自动重命名，不会覆盖已有工程。' +
          (unsaved.size > 0 ? '\n当前有 ' + unsaved.size + ' 个未保存文件，不会被覆盖。' : ''),
        '导入工作区',
      );
      renderZipPreview(info);
      const confirmed = await pending;
      if (!confirmed || isp || buildTask) return;
      preExtracted = { title: zipItem.name.slice(0, -4), items: info.items };
    }
    const records = readFolders(items, folder, wholeTree, preExtracted);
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
    if (!preExtracted && !folder && (external || !bare || (!r.whole && !Object.keys(p.files).some((n) => /\.c$/i.test(n))))) {
      const choice = await ask(
        (external ? '打开外部文件 · ' : '导入 ') + p.name + (records.length > 1 ? ' 等 ' + records.length + ' 个目录' : ''),
        (external ? '来自系统打开方式或第三方分享。' : '') +
          '新目录将单独隔离，已有工程和未保存草稿保持不变。' +
          (unsaved.size > 0 ? '\n当前有 ' + unsaved.size + ' 个未保存文件，不会被覆盖。' : '') +
          (!r.whole && !external ? '也可把选中的文件合并到 ' + project.name + '。' : ''),
        '添加到工作区',
        null,
        r.whole || external ? null : '并入当前目录',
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
    if (!bare) recordRecent();
    folders = appendFolders(folders, batch, ispPrefs.chip, ispPrefs.soft);
    for (const f of batch) {
      const names = Object.keys(f.files);
      const maxSeg = Math.max(...names.map((n) => n.split('/').length));
      if (wholeTree || names.length > 10 || maxSeg >= 4) autoFoldLargeFolder(f, folded, f.active);
    }
    selectFile(p.active, p);
    recordRecent();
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
    $(id).value = '';
    if (folder)
      files = files.filter(
        (f) =>
          IMPORT_EXT_RE.test(f.name) &&
          !/(^|\/)(\.|node_modules\/|__MACOSX\/)/.test(f.webkitRelativePath),
      );
    if (!files.length) return toast('请选择包含支持文件（.c/.h/.md/.txt/.json/.asm）的目录。');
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
  const mode = ALLOWED_ISP_MODES.includes(ispExt.mode) ? ispExt.mode : 'smart';
  const soft = project.soft || '';
  const keyOk = supportsKeyReset(project.chip);
  const keyOpt = $('ispMode').querySelector('option[value="key"]');
  if (keyOpt) {
    keyOpt.disabled = !keyOk;
    keyOpt.text = keyOk ? '按键复位' : '按键复位（当前型号不支持）';
  }
  $('ispMode').value = mode;
  $('coldConfirmLine').hidden = mode !== 'cold';
  $('coldConfirm').checked = coldConfirmed || coldSessionOk;
  const memo = currentMemo();
  if (memo) {
    const parts = [];
    if (memo.hz) parts.push((memo.hz / 1000000).toFixed(4).replace(/\.?0+$/, '') + ' MHz');
    if (memo.clockMode) parts.push(memo.clockMode);
    if (memo.rate) parts.push('稳定 ' + memo.rate + ' bps');
    if (memo.version) parts.push(memo.version);
    if (memo.coldOk) parts.push('曾验证冷启动');
    text('deviceMemoText', '已记忆：' + parts.join(' · '));
    $('deviceMemo').hidden = false;
  } else {
    $('deviceMemo').hidden = true;
  }
  const showEntry = project.chip === 0xf002 && (mode === 'soft' || mode === 'smart');
  // Keep configured listeners, first-write instructions and detected clocks in sight.
  $('entryMode').hidden = !showEntry || (mode === 'smart' && !soft && !detected && !$('advanced').open);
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
  $('detect').hidden = !native || (installed && !!soft && mode !== 'cold' && mode !== 'manual');
  $('stepLine').hidden = !showEntry || !soft || !native;
  $('testSoft').hidden = !showEntry || !soft || !native || !installed;
  $('softHelp').hidden = !showEntry || !soft;
  $('boot').value = soft && (mode === 'soft' || mode === 'smart') ? '2400' : String(ispPrefs.boot);
  text('bootSummary', '握手 ' + $('boot').value);
  $('rate').value = ispExt.autoRate ? '0' : String(ispPrefs.rate);
  let modeHelp = '';
  if (mode === 'smart') {
    if (soft && installed) modeHelp = '已选板上已有监听，将发送串口软复位指令。';
    else if (coldSessionOk) modeHelp = '智能：当前连接已验证 DTR/RTS 冷启动，将自动重启进入 ISP。';
    else modeHelp = '未知电路不盲动控制线。请按提示手动重新上电。';
  } else if (mode === 'cold') {
    modeHelp = coldSessionOk
      ? '当前连接已验证 DTR/RTS 冷启动（支持首次写入与外部 HEX）。'
      : '仅限具备 DTR/RTS 断电电路的板卡；请先勾选确认并建议先点「只检测芯片」。';
  } else if (mode === 'soft') {
    if (!showEntry) modeHelp = '该型号不支持软复位监听，请按提示手动重新上电。';
    else if (!soft) modeHelp = '请选择与芯片匹配的时钟。未启用监听时需手动重新上电。';
    else modeHelp = '通过固件串口监听进入 ISP，占用串口与定时器 2。';
  } else {
    modeHelp = '高级手动模式：不操作 DTR/RTS 控制线，按提示开关电源一次。';
  }
  text('ispModeHelp', modeHelp);
  if (!showEntry || !soft) return;
  const autoCold = mode === 'smart' && coldSessionOk;
  $('entryStep').options[0].text = autoCold ? '首次写入 · 自动冷启动' : '首次写入 · 手动上电';
  const advice = firmware?.manual
    ? '外部 HEX 保持原样。写入普通固件后需重新安装监听。'
    : !native
      ? '仅编译时加入监听。烧录请用鸿蒙版。'
      : installed
        ? '使用板上监听进入 ISP。可先验证，不擦写。'
        : autoCold
          ? '将自动冷启动并写入含监听的固件。保持 USB 连接。'
          : '首次须写入含监听的固件。点烧录，等提示后只开关一次单片机电源，保持 USB 连接。';
  text('softHelp', advice);
}
function paintFirmware() {
  modeUI();
  const cap = chip().capacity,
    im = firmware?.image,
    bytes = im?.length || 0;
  text('fwName', firmware?.name || '等待编译');
  const injectSoft = (ispExt.mode === 'soft' || ispExt.mode === 'smart') && !!project.soft;
  text(
    'fwInfo',
    im
      ? (firmware.manual ? '外部文件' : (firmware.scopeKey || activeScopeKey()) + (injectSoft ? ' · 含软复位' : '')) +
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
    'ispMode',
    'coldConfirm',
    'clearMemo',
    'language',
    'open',
    'pickHex',
    'openSide',
    'newProject',
    'newTab',
    'openFolder',
    'openWorkspace',
    'recentBtn',
    'scopeSelect',
    'scopeBtn',
    'scopeLink',
    'foldAll',
    'foldersBtn',
    'soft',
    'add',
  ])
    $(id).disabled = isp || !!buildTask;
  $('boot').disabled = isp || !!buildTask || (!!project.soft && (ispExt.mode === 'soft' || ispExt.mode === 'smart'));
  $('files').inert = isp;
  $('build').classList.toggle('compiling', !!buildTask);
  const hasC = active && Object.keys(scopeFiles(project, activeScope)).some((f) => /\.c$/i.test(f));
  $('build').disabled = isp || (!hasC && !buildTask);
  $('saveSource').disabled = !active;
  $('shareSource').disabled = !active;
  if ($('historyBtn')) $('historyBtn').disabled = isp || !!buildTask || !active;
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
  $('burn').hidden = !native || !firmware;
  text('burnLabel', firmware?.manual ? '烧录外部 HEX' : '烧录已编译固件');
  $('compileBurn').hidden = !native || !!firmware;
  $('compileBurn').disabled = $('flash').disabled || !hasC;
  uart?.update();
}
function diag(s, owner = project, ownerScope = activeScope, record = false) {
  const parsed = parseDiagnostic(s, ownerScope);
  if (!parsed) return;
  const full = parsed.fullFile;
  const jump =
    parsed.file && Object.prototype.hasOwnProperty.call(owner.files, full)
      ? () => {
          if (isp || !folders.includes(owner) || !Object.hasOwn(owner.files, full)) return;
          selectFile(full, owner);
          if (parsed.line > 0) editor.jump(parsed.line, parsed.col || 1);
        }
      : null;
  const kind = parsed.severity === 'error' ? 'err' : 'warn';
  const showZh = parsed.en && parsed.zh && parsed.zh !== parsed.raw && parsed.code !== 'APP_ZH';
  log(s, kind, jump, showZh ? { zh: parsed.zh, hint: parsed.hint } : null);
  if (record && (parsed.severity === 'error' || parsed.severity === 'warning')) {
    buildDiags.push(parsed);
  }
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
    files = compileFiles(scopeFiles(owner, ownerScope));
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
  if (active && Object.hasOwn(owner.files, owner.active)) {
    fileHistory.capture(active, owner.files[owner.active], 'build');
  }
  persist();
  firmware = null;
  paintFirmware();
  update();
  const seq = ++buildSeq,
    revision = rev,
    now = performance.now();
  buildDiags = [];
  syncEditorDiags();
  renderProblems();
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
      const isCurrent = revision === rev && scopeKey === activeScopeKey();
      if (!isCurrent) {
        log('编译期间源码或编译项目已变化，结果已丢弃。请重新编译。', 'warn');
        text('state', '待重新编译');
        return;
      }
      data.log?.forEach((line) => diag(line, owner, ownerScope, true));
      if (!data.ok) {
        diag(data.message, owner, ownerScope, true);
        syncEditorDiags();
        renderProblems();
        text('state', '构建失败');
        return;
      }
      syncEditorDiags();
      renderProblems();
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
      soft: ispExt.mode === 'cold' || ispExt.mode === 'manual' ? '' : owner.soft || '',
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
  uart?.stopCycle();
  if (isp || buildTask || reading || uart.busy()) return toast('请先关闭串口并等待当前操作完成。');
  if (write && (!firmware || firmware.rev !== rev || (!firmware.manual && firmware.scopeKey !== activeScopeKey()))) {
    compile(true);
    return;
  }
  right();
  $('copyIsp').hidden = true;
  ispDiagnostic = '';
  const { mode, useSoft, coldVerified } = effectiveEntryMode();
  if (!probe && mode === 'cold' && !coldVerified) {
    toast('请先勾选「已确认兼容 DTR/RTS 断电电路」，未知设备不会自动操作控制线。');
    stage('等待电路确认', '未知设备不会盲动 DTR/RTS 控制线。确认后可先点「只检测芯片」无擦写验证。', 0, true);
    return;
  }
  const memo = currentMemo();
  const autoRate = ispExt.autoRate === true;
  const preferredRate = autoRate ? (memo?.rate && ISP_RATES.includes(memo.rate) ? memo.rate : 115200) : +$('rate').value;
  const sendSoft = probe ? !!project.soft : (useSoft && installed);
  let resolved = 'manual';
  try {
    resolved = resolveEntryMode(mode, project.chip, sendSoft, coldVerified, probe);
  } catch (e) {
    return toastError(e);
  }
  const data = {
    chip: project.chip,
    probe,
    soft: resolved === 'soft',
    entryMode: mode,
    coldVerified,
    autoRate,
    pulseMs: 150,
    boot: +$('boot').value,
    rate: preferredRate,
  };
  if (write) {
    data.profile = firmware.manual || mode === 'cold' || mode === 'manual' ? '' : project.soft || '';
    data.body = firmware.hex;
    data.name = firmware.manual ? firmware.name : activeScopeKey() + ' / ' + firmware.name;
  }
  transfer = { write, probe, profile: data.profile || '', entryMode: resolved };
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
  draftWritable = false;
  post('ready');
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
      if (!transfer) break;
      detected = ['11x12', '11x6', '12x12', '12x6'].includes(a) ? a : '';
      if (transfer?.probe && b === 'ack') installed = true;
      modeUI();
      break;
    case 'ispDiagnostic':
      ispDiagnostic = a;
      $('copyIsp').hidden = !a;
      break;
    case 'targetInfo':
      if (!transfer) break;
      try {
        const info = JSON.parse(a);
        if (info && info.verified === true && info.id) {
          const key = chipKey(info.id);
          const prev = ispExt.devices[key] || {};
          ispExt.devices[key] = {
            boot: BOOT_RATES.includes(+info.boot) ? +info.boot : prev.boot || 2400,
            rate: ISP_RATES.includes(+info.rate) ? +info.rate : prev.rate || 2400,
            hz: Number.isFinite(+info.hz) ? Math.round(+info.hz) : prev.hz || 0,
            clockMode: info.clockMode === '6T' || info.clockMode === '12T' ? info.clockMode : prev.clockMode || '',
            profile: SOFT_PROFILES.includes(info.profile) ? info.profile : prev.profile || '',
            version: typeof info.version === 'string' ? info.version.slice(0, 16) : prev.version || '',
            entryMode: info.entryMode === 'cold' || info.entryMode === 'soft' || info.entryMode === 'manual' ? info.entryMode : prev.entryMode || 'manual',
            coldOk: info.coldOk === true || (info.entryMode !== 'cold' && prev.coldOk === true),
            updatedAt: Date.now(),
          };
          if (info.entryMode === 'cold') {
            coldSessionOk = info.coldOk === true && info.verified === true && +info.id === project.chip;
            if (!coldSessionOk) coldConfirmed = false;
          }
          const fb = info.fallbackCount ? ' · 降速 ' + info.fallbackCount + ' 次' : '';
          log('已记住设备参数  ' + (info.name || key) + ' · ' + (info.rate || 2400) + ' bps' + (info.clockMode ? ' · ' + info.clockMode : '') + fb, 'ok');
          schedule();
          modeUI();
        }
      } catch {
        /* ignore malformed native metadata */
      }
      break;
    case 'usb':
      uart?.onUsbChange(a);
      if (!a.includes('已接入') || ($('usb').textContent.includes('已接入') && $('usb').textContent !== a)) {
        // Leave ISP busy until idle, but never apply the old connection's late results.
        transfer = null;
        installed = false;
        detected = '';
        coldConfirmed = false;
        coldSessionOk = false;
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
      importFiles(incoming, a === 'folder', whole, a === 'external');
      incoming = [];
      break;
    }
    case 'shared':
      if (a === 'system') toast('已打开系统分享 · ' + b);
      else if (a === 'saved') toast('当前设备不支持系统分享，已改为本地保存 · ' + b);
      break;
    case 'export':
      if (a) toast('已导出 ' + a);
      break;
    case 'error': {
      if (['isp', 'flash', 'detect'].includes(b)) {
        const transferMode = transfer?.entryMode;
        isp = false;
        transfer = null;
        if (transferMode === 'cold') {
          coldConfirmed = coldSessionOk = false;
          modeUI();
        }
        stage('操作中止', a, 0, true);
        update();
      }
      if (b === 'open' || b === 'folder') {
        reading = false;
        incoming = [];
        parts = '';
      }
      if (b === 'draft') text('state', '草稿未保存，请导出 ZIP');
      if (b === 'ready') recover(null);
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
options('rate', [[0, '自动协商'], ...ISP_RATES.map((r) => [r, String(r)])], 0);
uart = initSerial(post, () => isp, update, {
  onPrefsChange: () => {
    if (started) schedule();
  },
  onExport: (name, content) => {
    write(name, utf(content));
    toast('已导出串口日志 ' + name);
  },
});
initPanels(() => {
  if (started) schedule();
});
initLogs(uart);
deviceDark.addEventListener('change', () => {
  if (palette === 'system') prefs();
});
initMenus((mode, color) => {
  if (mode) palette = mode;
  if (color) accent = color;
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
  coldConfirmed = coldSessionOk = false;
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
  text('bootSummary', '握手 ' + next);
  schedule();
};
$('rate').onchange = () => {
  const next = +$('rate').value;
  if (next === 0) {
    ispExt.autoRate = true;
    schedule();
    return;
  }
  if (!ISP_RATES.includes(next)) return;
  ispExt.autoRate = false;
  ispPrefs.rate = next;
  schedule();
};
$('ispMode').onchange = () => {
  const next = $('ispMode').value;
  if (!ALLOWED_ISP_MODES.includes(next)) {
    $('ispMode').value = ispExt.mode;
    return toast('当前芯片型号不支持该复位方式。');
  }
  const prev = ispExt.mode;
  ispExt.mode = next;
  const softScopeChanged = !!project.soft && !firmware?.manual &&
    ((prev === 'soft' || prev === 'smart') !== (next === 'soft' || next === 'smart'));
  if (softScopeChanged) changed();
  else schedule();
  modeUI();
  update();
};
$('coldConfirm').onchange = () => {
  coldConfirmed = $('coldConfirm').checked;
  if (!coldConfirmed) coldSessionOk = false;
  modeUI();
};
on('clearMemo', () => {
  delete ispExt.devices[chipKey(project.chip)];
  coldConfirmed = coldSessionOk = false;
  schedule();
  modeUI();
  toast('已清除该型号的通信参数记忆');
});
$('encoding').onchange = () => {
  const gbk = !!+$('encoding').value;
  setProjectConfig(project, activeScope, { gbk });
  if (project.encodings) {
    for (const k of Object.keys(project.encodings)) {
      if (underScope(k, activeScope)) delete project.encodings[k];
    }
    if (!Object.keys(project.encodings).length) delete project.encodings;
  }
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
$('wsQuery').oninput = runWorkspaceSearch;
$('wsMode').onchange = runWorkspaceSearch;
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
on('wsMore', () => showMenu($('wsMore'), $('workspaceMenu')));
for (const menu of [$('workspaceMenu'), $('foldersMenu')])
  menu.addEventListener('click', (e) => {
    if (e.target.closest('button')) dismissMenu(true);
  }, true);
on('foldersBtn', () => showMenu($('wsMore'), $('foldersMenu')));
on('scopeBtn', () => showOptions($('scopeSelect'), $('wsMore')));
on('scopeLink', () => showOptions($('scopeSelect'), $('scopeLink')));
on('foldAll', () => {
  if (!$('wsSearch').hidden) $('wsFind').click();
  for (const f of folders) folded.add(keyOf(f, ''));
  drawFiles();
  schedule();
});
on('wsFind', () => {
  const search = $('wsSearch');
  search.hidden = !search.hidden;
  $('wsFind').setAttribute('aria-expanded', !search.hidden);
  if (search.hidden) {
    $('wsQuery').value = '';
    runWorkspaceSearch();
    $('wsFind').focus();
  } else $('wsQuery').focus();
});
on('openFolder', () => openFolder(false));
on('openWorkspace', () => openFolder(true));
on('recentBtn', openRecentMenu);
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
$('advanced').ontoggle = modeUI;
on('compileBurn', () => program(true));
on('burn', () => program(true));
on('detect', () => program(false));
on('cancel', () => post('cancel'));
on('open', () => openFiles());
on('openSide', () => openFiles('zip'));
on('pickHex', () => openFiles('hex'));
on('save', () => persist(true));
on('exportHex', exportHex);
on('saveSource', exportSource);
on('shareSource', shareSource);
on('saveZip', () => exportArchive());
on('saveDir', () => exportArchive(true));
on('add', () => newFile());
on('newTab', () => newFile());
on('newProject', newProject);
on('undo', editor.undo);
on('redo', editor.redo);
on('search', editor.search);
on('find', editor.search);
on('historyBtn', () => openHistory(project, project.active));
on('recoveryHistory', () => openHistory(project, project.active));
on('recoveryDismiss', () => {
  if ($('recoveryBar')) $('recoveryBar').hidden = true;
});
on('histClose', closeHistory);
on('histRestore', restoreSelectedSnapshot);
on('histSnapNow', () => {
  const hit = locate(folders, histTargetKey);
  if (!hit) return;
  const res = fileHistory.capture(histTargetKey, hit.folder.files[hit.file], 'manual', { force: true });
  if (res.saved) {
    histSelectedId = res.entry.id;
    schedule();
    renderHistoryModal();
    toast('已保存手动快照');
  } else if (res.reason === 'too-large') {
    toast('文件超过单次快照上限（128 KiB），请导出 ZIP 备份。');
  } else {
    toast('当前内容与最新快照一致');
  }
});
on('histPrune', () => {
  const res = fileHistory.prune();
  schedule();
  renderHistoryModal();
  toast(res.removed ? `已清理 ${res.removed} 条旧快照` : '暂无可清理的过期或超限快照');
});
on('histClearFile', () => {
  if (!histTargetKey) return;
  fileHistory.clearFile(histTargetKey);
  histSelectedId = '';
  schedule();
  renderHistoryModal();
  toast('已清空该文件的历史快照');
});
$('historyVeil').onclick = (e) => {
  if (e.target === $('historyVeil')) closeHistory();
};
for (const b of document.querySelectorAll('.histModeBtns button[data-hmode]')) {
  b.onclick = () => {
    histMode = b.dataset.hmode;
    renderHistoryModal();
  };
}
on('clear', () => {
  if (!$('serial').hidden) uart.clear();
  else if (!$('problems').hidden) {
    buildDiags = [];
    lintDiags = [];
    probSel = -1;
    editor.clearDiagnostics();
    renderProblems();
  } else $('output').replaceChildren();
});
for (const b of document.querySelectorAll('.probFilter')) {
  b.onclick = () => {
    probFilter = b.dataset.filter;
    probSel = -1;
    renderProblems();
  };
}
$('probCurOnly').onchange = () => {
  probCurOnly = $('probCurOnly').checked;
  probSel = -1;
  renderProblems();
};
$('probEn').onchange = () => {
  probShowEn = $('probEn').checked;
  editor.setShowEnglish(probShowEn);
  renderProblems();
};
const stepProblem = (delta) => {
  const items = filteredProblems();
  if (!items.length) return toast('没有可跳转的问题。');
  probSel = probSel < 0 ? (delta > 0 ? 0 : items.length - 1) : (probSel + delta + items.length) % items.length;
  renderProblems();
  $('probList')?.querySelector('.probRow.selected')?.scrollIntoView({ block: 'nearest' });
  jumpToDiag(items[probSel]);
};
on('probPrev', () => stepProblem(-1));
on('probNext', () => stepProblem(1));
on('probCopy', async () => {
  const items = filteredProblems();
  if (!items.length) return toast('当前筛选下没有可复制的问题。');
  const lines = items.map((d) => {
    const loc = d.file
      ? d.file + (d.asmLine ? ` (asm:${d.asmLine})` : d.line ? `:${d.line}${d.col ? ':' + d.col : ''}` : '')
      : '';
    const head = `[${d.severity === 'error' ? '错误' : '警告'}][${d.source === 'build' ? '编译' : '检查'}] ${loc ? loc + ' ' : ''}${d.zh}`;
    const parts = [head];
    if (d.hint) parts.push('  建议：' + d.hint);
    if (probShowEn && (d.raw || d.en) && (d.raw || d.en) !== d.zh) parts.push('  原文：' + (d.raw || d.en));
    return parts.join('\n');
  });
  await copyReport(lines.join('\n'), '已复制 ' + items.length + ' 条问题');
});
on('copyIsp', () => copyReport(ispDiagnostic, '已复制脱敏诊断'));
async function copyReport(payload, message) {
  if (!payload) return;
  try {
    await navigator.clipboard.writeText(payload);
    toast(message);
  } catch {
    const ta = el('textarea', '');
    try {
      ta.value = payload;
      document.body.append(ta);
      ta.select();
      if (!document.execCommand('copy')) throw Error();
      toast(message);
    } catch {
      ask('请手动选择复制', payload, '关闭');
    } finally {
      ta.remove();
    }
  }
}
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
for (const b of document.querySelectorAll('#mdModes button[data-md]')) {
  b.onclick = () => {
    mdMode = b.dataset.md;
    $('touchKeys').hidden = !active || (isMarkdownFile(project.active) && mdMode === 'preview');
    syncMarkdownView();
  };
}
for (const b of document.querySelectorAll('[data-key]')) {
  b.onpointerdown = (e) => e.preventDefault();
  b.onclick = () => editor.type(b.dataset.key);
}
document.addEventListener(
  'keydown',
  (e) => {
    if (!$('historyVeil').hidden) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeHistory();
      }
      return;
    }
    if (!$('veil').hidden || e.isComposing || e.keyCode === 229 || e.repeat) return;
    const k = e.key.toLowerCase(),
      ctrl = e.ctrlKey || e.metaKey;
    if (k === 'f11' && !isp) {
      e.preventDefault();
      dismissMenu();
      $('focus').click();
    } else if (k === 'escape' && dismissMenu(true)) {
      e.preventDefault();
    } else if (k === 'escape' && $('wsSearch').contains(e.target)) {
      e.preventDefault();
      $('wsFind').click();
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
window.addEventListener('beforeunload', (e) => {
  if (dirty) persist();
  if (unsaved.size > 0 || dirty) {
    e.preventDefault();
    e.returnValue = '';
  }
});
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
    value = localStorage.getItem('doujiang.ide.v2') ?? '';
  } catch {
    value = null;
  }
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
setTimeout(() => recover(null), 3000);
