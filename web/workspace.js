// SPDX-License-Identifier: GPL-3.0-or-later
import { $, el, icon } from './ui.js';
import {
  basename,
  fileExt,
  checkFolder,
  validFolder,
  validDirPath,
  uniqueName,
  checkSpace,
  safeAssets,
  isSafeFileEncoding,
} from './files.js';

export const keyOf = (folder, file) => folder.name + '/' + file;
const has = (folder, file) => Object.prototype.hasOwnProperty.call(folder.files, file);
const dirOf = (s) => (s.includes('/') ? s.slice(0, s.lastIndexOf('/')) : '');
export const underScope = (path, scope) => !scope || path === scope || path.startsWith(scope + '/');
export const scopeKeyOf = (folder, scope = '') => (scope ? folder.name + '/' + scope : folder.name);

export function locate(folders, key) {
  if (typeof key !== 'string' || !key.includes('/')) return;
  const i = key.indexOf('/');
  const folder = folders.find((p) => p.name === key.slice(0, i));
  const file = key.slice(i + 1);
  if (folder && has(folder, file)) return { folder, file };
}

export function collectDirs(folder) {
  const set = new Set();
  const addAncestors = (d) => {
    let cur = d;
    while (cur) {
      set.add(cur);
      cur = dirOf(cur);
    }
  };
  if (Array.isArray(folder.dirs)) for (const d of folder.dirs) if (validDirPath(d)) addAncestors(d);
  for (const f of Object.keys(folder.files)) addAncestors(dirOf(f));
  return set;
}

export function hasMain(code) {
  const body = String(code || '').replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g,
    ' ',
  );
  return /\bmain\s*\(\s*(?:void\s*)?\)\s*\{/.test(body);
}

export function detectProjects(folder) {
  const names = Object.keys(folder.files);
  const manifests = (Array.isArray(folder.manifests) ? folder.manifests : []).filter(
    (d) => (d === '' || validDirPath(d)) && names.some((f) => underScope(f, d)),
  );
  const roots = new Set(manifests);
  const mains = names.filter((f) => {
    if (!/\.c$/i.test(f) || manifests.some((r) => underScope(f, r))) return false;
    return /^main\.c$/i.test(basename(f)) || hasMain(folder.files[f]);
  });
  for (const m of mains) {
    let dir = dirOf(m);
    const parent = dirOf(dir);
    if (
      /^(src|sources?|user)$/i.test(basename(dir)) &&
      !mains.some((other) => other !== m && underScope(other, parent)) &&
      !manifests.some((root) => underScope(root, parent))
    )
      dir = parent;
    roots.add(dir);
  }
  if (!roots.size) return [''];
  return [...roots].sort();
}

export function resolveProjectScope(folder, filePath = '') {
  const projects = detectProjects(folder);
  const dirs = collectDirs(folder);
  const manual = folder.manualProject || '';
  if (folder.projectMode === 'manual' && (manual === '' || dirs.has(manual))) {
    return { scope: manual, mode: 'manual', projects };
  }
  const sorted = projects.slice().sort((a, b) => b.length - a.length);
  const target = filePath || folder.active || '';
  const hit = sorted.find((r) => underScope(target, r));
  return { scope: hit ?? projects[0] ?? '', mode: 'auto', projects };
}

export function scopeFiles(folder, scope = '') {
  if (!scope) return { ...folder.files };
  const prefix = scope + '/';
  const out = {};
  for (const [k, v] of Object.entries(folder.files)) {
    if (k.startsWith(prefix)) out[k.slice(prefix.length)] = v;
  }
  return out;
}

export function getProjectConfig(folder, scope = '') {
  if (!scope) return { compat: folder.compat !== false, gbk: !!folder.gbk };
  const cfg = folder.configs?.[scope];
  return {
    compat: cfg && typeof cfg.compat === 'boolean' ? cfg.compat : folder.compat !== false,
    gbk: cfg && typeof cfg.gbk === 'boolean' ? cfg.gbk : !!folder.gbk,
  };
}

export function setProjectConfig(folder, scope, patch) {
  if (!scope) {
    if ('compat' in patch) folder.compat = !!patch.compat;
    if ('gbk' in patch) folder.gbk = !!patch.gbk;
    return;
  }
  if (!folder.configs || typeof folder.configs !== 'object') folder.configs = {};
  folder.configs[scope] = { ...getProjectConfig(folder, scope), ...patch };
}

export function autoFoldLargeFolder(folder, folded, keepPath = '') {
  const dirs = collectDirs(folder);
  const keep = new Set();
  let cur = dirOf(keepPath || folder.active || '');
  while (cur) {
    keep.add(cur);
    cur = dirOf(cur);
  }
  for (const d of dirs) {
    if (!keep.has(d)) folded.add(keyOf(folder, d));
  }
}

// 2.0.0 stored exactly one project and displayed all of its files as tabs.
export function decodeWorkspace(state, getChip) {
  const folders = state.folders || [state.project];
  if (!Array.isArray(folders) || !folders.length) throw Error('工作区为空');
  const names = new Set();
  for (const f of folders) {
    if (!f || !validFolder.test(f.name) || names.has(f.name.toLowerCase())) throw Error('工作区目录名无效');
    names.add(f.name.toLowerCase());
    checkFolder(f.files, true);
    getChip(f.chip);
    if (!has(f, f.active)) f.active = Object.keys(f.files)[0];
    if (f.chip !== 0xf002 || !['11x12', '11x6', '12x12', '12x6'].includes(f.soft)) f.soft = '';
    if (Array.isArray(f.dirs)) f.dirs = [...new Set(f.dirs.filter((d) => validDirPath(d)))].slice(0, 256);
    else delete f.dirs;
    if (Array.isArray(f.manifests))
      f.manifests = [...new Set(f.manifests.filter((d) => d === '' || validDirPath(d)))].slice(0, 64);
    else delete f.manifests;
    if (f.projectMode !== 'manual') {
      f.projectMode = 'auto';
      f.manualProject = '';
    } else if (f.manualProject && !validDirPath(f.manualProject)) {
      f.projectMode = 'auto';
      f.manualProject = '';
    }
    if (f.configs && typeof f.configs === 'object') {
      const clean = {};
      for (const [k, v] of Object.entries(f.configs)) {
        if (validDirPath(k) && v && typeof v === 'object') {
          clean[k] = { compat: v.compat !== false, gbk: !!v.gbk };
        }
      }
      f.configs = clean;
    } else delete f.configs;
    if (f.encodings && typeof f.encodings === 'object') {
      const clean = {};
      for (const [k, v] of Object.entries(f.encodings)) {
        if (has(f, k) && isSafeFileEncoding(v)) clean[k] = v;
      }
      if (Object.keys(clean).length) f.encodings = clean;
      else delete f.encodings;
    } else delete f.encodings;
    const cleanedAssets = safeAssets(f.assets);
    if (cleanedAssets) f.assets = cleanedAssets;
    else delete f.assets;
  }
  const tabs = Array.isArray(state.tabs)
    ? [...new Set(state.tabs.filter((k) => locate(folders, k)))]
    : Object.keys(folders[0].files).map((n) => keyOf(folders[0], n));
  const current = folders.find((p) => p.name === state.current) || folders[0];
  const preferred =
    typeof state.activeKey === 'string' && tabs.includes(state.activeKey)
      ? state.activeKey
      : keyOf(current, current.active);
  const selected = locate(folders, tabs.includes(preferred) ? preferred : tabs[0]);
  const folded = new Set(
    (Array.isArray(state.folded) ? state.folded : [])
      .filter((k) => typeof k === 'string' && k.length <= 300)
      .slice(0, 1024),
  );
  return { folders, tabs, project: selected?.folder || current, active: selected?.file || '', folded };
}

export function appendFolders(existing, incoming, chip, soft = '') {
  const result = existing.slice();
  const safeSoft = chip === 0xf002 && ['11x12', '11x6', '12x12', '12x6'].includes(soft) ? soft : '';
  for (const p of incoming) {
    p.name = uniqueName(p.name, result);
    p.chip = chip;
    p.soft = safeSoft;
    checkFolder(p.files, true);
    result.push(p);
  }
  checkSpace(result);
  return result;
}

function action(glyph, label, fn, cls = 'icon') {
  const b = el('button', cls);
  b.title = label;
  b.setAttribute('aria-label', label);
  b.append(icon(glyph));
  b.onclick = (e) => {
    e.stopPropagation();
    fn(e);
  };
  return b;
}

const EXT_BADGES = { c: 'C', h: 'H', md: 'M', txt: 'T', json: '{}', asm: 'A' };
function suffix(file) {
  const ext = fileExt(file);
  return el('span', 'ext ' + ext, EXT_BADGES[ext] || ext.slice(0, 1).toUpperCase());
}
export function searchWorkspace(folders, query, mode = 'all', limit = 80) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return { items: [], truncated: false };
  const items = [];
  let truncated = false;
  for (const folder of folders) {
    const names = Object.keys(folder.files).sort();
    for (const file of names) {
      const key = keyOf(folder, file);
      if (mode !== 'content' && key.toLowerCase().includes(q)) {
        items.push({ kind: 'name', folder, file, key, line: 1, preview: key });
        if (items.length >= limit) return { items, truncated: true };
      }
      if (mode !== 'name') {
        const lines = folder.files[file].split('\n');
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].toLowerCase().includes(q)) {
            items.push({
              kind: 'content',
              folder,
              file,
              key,
              line: i + 1,
              preview: lines[i].trim().slice(0, 120) || '(空行)',
            });
            if (items.length >= limit) {
              truncated = true;
              return { items, truncated };
            }
          }
        }
      }
    }
  }
  return { items, truncated };
}
export function drawSearchResults(box, result, onPick) {
  box.replaceChildren();
  const head = el(
    'div',
    'searchSummary',
    result.items.length
      ? '找到 ' + result.items.length + (result.truncated ? '+' : '') + ' 条匹配'
      : '未找到匹配文件或内容',
  );
  box.append(head);
  for (const item of result.items) {
    const btn = el('button', 'searchHit');
    btn.title = item.key + (item.kind === 'content' ? ':' + item.line : '');
    const top = el('div', 'hitTop');
    top.append(suffix(item.file), el('span', 'hitPath', item.key));
    if (item.kind === 'content') top.append(el('small', 'hitLine', ':' + item.line));
    btn.append(top);
    if (item.kind === 'content') btn.append(el('div', 'hitText', item.preview));
    btn.onclick = () => onPick(item);
    box.append(btn);
  }
}

function buildTreeIndex(folder) {
  const dirs = new Map([['', new Set()]]);
  const files = new Map([['', []]]);
  const ensureDir = (d) => {
    if (!d) return;
    let cur = '';
    for (const seg of d.split('/')) {
      const next = cur ? cur + '/' + seg : seg;
      if (!dirs.has(cur)) dirs.set(cur, new Set());
      dirs.get(cur).add(next);
      if (!dirs.has(next)) dirs.set(next, new Set());
      if (!files.has(next)) files.set(next, []);
      cur = next;
    }
  };
  if (Array.isArray(folder.dirs)) for (const d of folder.dirs) if (validDirPath(d)) ensureDir(d);
  for (const name of Object.keys(folder.files)) {
    const parent = dirOf(name);
    if (parent) ensureDir(parent);
    if (!files.has(parent)) files.set(parent, []);
    files.get(parent).push(name);
  }
  return { dirs, files };
}

function branch(node, folder, path, index, view, depth, detected) {
  const key = keyOf(folder, path);
  const isRoot = depth === 0;
  const isCurrentFolder = folder === view.project;
  const isScopeRoot = isCurrentFolder && path === view.scope;
  const insideScope = isCurrentFolder && underScope(path, view.scope);
  const isDetectedProject = detected.has(path);
  const caption = isRoot ? folder.name : basename(path);
  const cls =
    'rootTitle' +
    (isRoot ? ' folderRoot' : ' subDir') +
    (isCurrentFolder && isRoot ? ' selected' : '') +
    (isScopeRoot ? ' projectScope' : '') +
    (insideScope ? ' inScope' : '') +
    (isDetectedProject ? ' detectedProject' : '');
  const row = el('div', cls);
  row.dataset.path = key;
  row.style.setProperty('--depth', Math.min(8, depth));
  const kids = el('div', 'children');
  const toggle = action(
    'ChevronDown',
    caption,
    () => {
      if (view.folded.has(key)) view.folded.delete(key);
      else view.folded.add(key);
      kids.classList.toggle('opened', !view.folded.has(key));
      expand();
      view.schedule();
    },
    'branch',
  );
  const label = el('span', '', caption);
  if (isCurrentFolder && isRoot) {
    label.id = 'title';
    toggle.title = caption + (isScopeRoot ? ' · 当前编译目录' : ' · 当前工作区目录');
  } else if (isScopeRoot) {
    toggle.title = scopeKeyOf(folder, path) + ' · 当前编译范围';
  }
  toggle.append(icon('FolderOpen'), label);
  if (isScopeRoot) toggle.append(el('span', 'scopeTag', view.scopeMode === 'manual' ? '手动编译' : '编译'));
  row.append(toggle);
  if (view.pinScope && (!isScopeRoot || view.scopeMode === 'manual')) {
    const tip = isScopeRoot ? '恢复自动识别项目' : '设为当前编译项目 ' + scopeKeyOf(folder, path);
    row.append(
      action(
        'Target',
        tip,
        () => view.pinScope(folder, isScopeRoot ? null : path),
        'icon pinScope' + (isScopeRoot ? ' pinned' : ''),
      ),
    );
  }
  if (view.dirMenu) {
    const openMenu = (e) => {
      e.preventDefault();
      view.dirMenu(folder, path, e);
    };
    row.oncontextmenu = openMenu;
    row.append(action('MoreHorizontal', '目录操作 ' + caption, openMenu, 'icon moreAction'));
  }
  if (isRoot)
    row.append(action('X', '移出工作区 ' + folder.name, () => view.remove(folder), 'icon removeFolder'));

  function populate() {
    if (kids.dataset.loaded === '1') return;
    kids.dataset.loaded = '1';
    const subdirs = [...(index.dirs.get(path) || [])].sort();
    for (const sub of subdirs) branch(kids, folder, sub, index, view, depth + 1, detected);
    const list = (index.files.get(path) || []).slice().sort();
    for (const name of list) {
      const fkey = keyOf(folder, name);
      const selected = view.active === fkey;
      const fileInScope = isCurrentFolder && underScope(name, view.scope);
      const line = el(
        'div',
        'file' + (selected ? ' active' : '') + (fileInScope ? ' inScope' : '') + (view.unsaved?.has(fkey) ? ' dirty' : ''),
      );
      line.dataset.key = fkey;
      line.style.setProperty('--depth', Math.min(8, depth));
      const button = el('button', 'fileName');
      button.title = fkey;
      button.append(suffix(name), el('span', '', basename(name)));
      if (view.unsaved?.has(fkey)) button.append(el('span', 'dirtyMark', '*'));
      button.onclick = () => view.select(name, folder);
      line.append(button);
      if (isCurrentFolder)
        line.append(
          action('Pencil', '重命名 ' + name, () => view.rename(name, folder)),
          action('Trash2', '删除 ' + name, () => view.deleteFile(name, folder)),
        );
      if (view.fileMenu) {
        const openMenu = (e) => {
          e.preventDefault();
          view.fileMenu(folder, name, e);
        };
        line.oncontextmenu = openMenu;
        line.append(action('MoreHorizontal', '文件操作 ' + name, openMenu, 'icon moreAction'));
      }
      kids.append(line);
    }
  }
  function expand() {
    const open = !view.folded.has(key);
    if (open) populate();
    else if (kids.dataset.loaded === '1') {
      kids.replaceChildren();
      delete kids.dataset.loaded;
    }
    kids.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  }
  expand();
  node.append(row, kids);
}

export function drawWorkspace(view) {
  const tree = $('files'),
    bar = $('tabs');
  const y = tree.scrollTop,
    x = bar.scrollLeft;
  tree.replaceChildren();
  bar.replaceChildren();
  for (const p of view.folders) {
    const index = buildTreeIndex(p);
    const detected = new Set(detectProjects(p));
    branch(tree, p, '', index, view, 0, detected);
  }
  const names = view.tabs.map(basename);
  for (const key of view.tabs) {
    const hit = locate(view.folders, key);
    if (!hit) continue;
    const { folder, file } = hit;
    const name = basename(file);
    const dup = names.indexOf(name) !== names.lastIndexOf(name);
    const isDirty = !!view.unsaved?.has(key);
    const tab = el('div', 'tab' + (key === view.active ? ' current' : '') + (isDirty ? ' dirty' : ''));
    tab.dataset.key = key;
    const select = el('button', 'tabName');
    select.setAttribute('aria-pressed', String(key === view.active));
    select.title = key;
    select.setAttribute('aria-label', key + (isDirty ? '（未保存）' : ''));
    select.append(suffix(file), el('span', '', name));
    if (isDirty) select.append(el('span', 'dirtyMark', '*'));
    if (dup) select.append(el('small', '', key.slice(0, -name.length - 1)));
    select.onclick = () => view.select(file, folder);
    tab.append(
      select,
      action('X', '关闭标签 ' + key, () => view.close(key), 'closeTab'),
    );
    tab.onauxclick = (e) => {
      if (e.button === 1) view.close(key);
    };
    bar.append(tab);
  }
  tree.scrollTop = y;
  const cur = tree.querySelector('.file.active');
  if (cur && tree.clientHeight) {
    const r = cur.getBoundingClientRect(),
      v = tree.getBoundingClientRect();
    if (r.height > 0 && r.top < v.top) tree.scrollTop += r.top - v.top;
    else if (r.bottom > v.bottom) tree.scrollTop += r.bottom - v.bottom;
  }
  bar.scrollLeft = x;
  bar.querySelector('.current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
