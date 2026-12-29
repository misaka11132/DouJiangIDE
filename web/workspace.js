// SPDX-License-Identifier: GPL-3.0-or-later
import { $, el, icon } from './ui.js';
import { basename, checkFolder, validFolder, uniqueName, checkSpace } from './files.js';

export const keyOf = (folder, file) => folder.name + '/' + file;
const has = (folder, file) => Object.prototype.hasOwnProperty.call(folder.files, file);
export function locate(folders, key) {
  if (typeof key !== 'string' || !key.includes('/')) return;
  const i = key.indexOf('/');
  const folder = folders.find((p) => p.name === key.slice(0, i));
  const file = key.slice(i + 1);
  if (folder && has(folder, file)) return { folder, file };
}
// 2.0.0 stored exactly one project and displayed all of its files as tabs.
export function decodeWorkspace(state, getChip) {
  const folders = state.folders || [state.project];
  if (!Array.isArray(folders) || !folders.length) throw Error('工作区为空');
  const names = new Set();
  for (const f of folders) {
    if (!f || !validFolder.test(f.name) || names.has(f.name.toLowerCase())) throw Error('工作区目录名无效');
    names.add(f.name.toLowerCase());
    checkFolder(f.files);
    getChip(f.chip);
    if (!has(f, f.active)) f.active = Object.keys(f.files)[0];
    if (f.chip !== 0xf002 || !['11x12', '11x6', '12x12', '12x6'].includes(f.soft)) f.soft = '';
  }
  const tabs = Array.isArray(state.tabs)
    ? [...new Set(state.tabs.filter((k) => locate(folders, k)))]
    : Object.keys(folders[0].files).map((n) => keyOf(folders[0], n));
  const current = folders.find((p) => p.name === state.current) || folders[0];
  const active = keyOf(current, current.active);
  const selected = locate(folders, tabs.includes(active) ? active : tabs[0]);
  const folded = new Set(
    (Array.isArray(state.folded) ? state.folded : [])
      .filter((k) => typeof k === 'string' && k.length <= 300)
      .slice(0, 512),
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
    checkFolder(p.files);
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
  b.onclick = fn;
  return b;
}
function suffix(file) {
  return el('span', 'ext ' + file.slice(-1).toLowerCase(), file.slice(-1).toUpperCase());
}
function branch(node, folder, path, view, depth) {
  const key = keyOf(folder, path);
  const isRoot = depth === 0;
  const current = folder === view.project;
  const caption = isRoot ? folder.name : basename(path);
  const row = el('div', 'rootTitle' + (isRoot ? ' folderRoot' : '') + (current && isRoot ? ' selected' : ''));
  row.style.setProperty('--depth', Math.min(4, depth));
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
  if (current && isRoot) {
    label.id = 'title';
    toggle.title = caption + ' · 当前编译目录';
  }
  toggle.append(icon('FolderOpen'), label);
  row.append(toggle);
  if (isRoot)
    row.append(action('X', '移出工作区 ' + folder.name, () => view.remove(folder), 'icon removeFolder'));
  function expand() {
    kids.hidden = view.folded.has(key);
    toggle.setAttribute('aria-expanded', String(!kids.hidden));
  }
  expand();
  node.append(row, kids);
  const prefix = path ? path + '/' : '';
  const files = Object.keys(folder.files).filter((f) => f.startsWith(prefix));
  const dirs = new Set(
    files
      .map((f) => f.slice(prefix.length))
      .filter((n) => n.includes('/'))
      .map((n) => n.split('/')[0]),
  );
  for (const dir of dirs) branch(kids, folder, prefix + dir, view, depth + 1);
  for (const name of files) {
    if (name.slice(prefix.length).includes('/')) continue;
    const selected = view.active === keyOf(folder, name);
    const line = el('div', 'file' + (selected ? ' active' : ''));
    line.style.setProperty('--depth', Math.min(4, depth));
    const button = el('button', 'fileName');
    button.title = keyOf(folder, name);
    button.append(suffix(name), el('span', '', basename(name)));
    button.onclick = () => view.select(name, folder);
    line.append(button);
    if (current)
      line.append(
        action('Pencil', '重命名 ' + name, () => view.rename(name)),
        action('Trash2', '删除 ' + name, () => view.deleteFile(name)),
      );
    kids.append(line);
  }
}
export function drawWorkspace(view) {
  const tree = $('files'),
    bar = $('tabs');
  const y = tree.scrollTop,
    x = bar.scrollLeft;
  tree.replaceChildren();
  bar.replaceChildren();
  for (const p of view.folders) branch(tree, p, '', view, 0);
  const names = view.tabs.map(basename);
  for (const key of view.tabs) {
    const { folder, file } = locate(view.folders, key);
    const name = basename(file);
    const dup = names.indexOf(name) !== names.lastIndexOf(name);
    const tab = el('div', 'tab' + (key === view.active ? ' current' : ''));
    const select = el('button', 'tabName');
    select.setAttribute('aria-pressed', String(key === view.active));
    select.title = key;
    select.append(suffix(file), el('span', '', name));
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
