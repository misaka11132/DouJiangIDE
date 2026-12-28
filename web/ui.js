// SPDX-License-Identifier: GPL-3.0-or-later
import {
  PanelLeft,
  FolderOpen,
  FolderArchive,
  FilePlus2,
  Save,
  Cpu,
  Hammer,
  Zap,
  Usb,
  SquareTerminal,
  Undo2,
  Redo2,
  Search,
  Settings2,
  Moon,
  Sun,
  Trash2,
  ChevronDown,
  Cable,
  Download,
  FileBox,
  X,
  Plus,
  ScanLine,
  ArrowUpRight,
  Minimize2,
  Maximize2,
  Eraser,
  Info,
  Pencil,
  FileDown,
  FolderPlus,
  createElement,
} from 'lucide';
const icons = {
  PanelLeft,
  FolderOpen,
  FolderArchive,
  FilePlus2,
  Save,
  Cpu,
  Hammer,
  Zap,
  Usb,
  SquareTerminal,
  Undo2,
  Redo2,
  Search,
  Settings2,
  Moon,
  Sun,
  Trash2,
  ChevronDown,
  Cable,
  Download,
  FileBox,
  X,
  Plus,
  ScanLine,
  ArrowUpRight,
  Minimize2,
  Maximize2,
  Eraser,
  Info,
  Pencil,
  FileDown,
  FolderPlus,
};
export const icon = (name) => createElement(icons[name], { 'aria-hidden': 'true' });
export const $ = (id) => document.getElementById(id);
export const text = (id, s) => ($(id).textContent = s);
export const on = (id, fn) => ($(id).onclick = fn);
export const el = (tag, cls, s = '') => {
  let n = document.createElement(tag);
  n.className = cls;
  n.textContent = s;
  return n;
};
export function initIcons() {
  for (const node of document.querySelectorAll('[data-i]')) node.replaceWith(icon(node.dataset.i));
  for (const n of document.querySelectorAll('button[title],select[title]'))
    n.setAttribute('aria-label', n.title);
}
export function options(id, items, selected) {
  $(id).replaceChildren(
    ...items.map((i) => (Array.isArray(i) ? new Option(i[1], i[0]) : new Option(i, i))),
  );
  $(id).value = String(selected);
}
let toastTimer, dialogClose;
export function toast(s) {
  clearTimeout(toastTimer);
  text('toast', s);
  $('toast').hidden = false;
  toastTimer = setTimeout(() => ($('toast').hidden = true), 3300);
}
export function ask(title, explanation, accept = '确定', initial = null, alt = null) {
  if (dialogClose) dialogClose(null);
  return new Promise((resolve) => {
    text('question', title);
    text('explain', explanation);
    $('explain').scrollTop = 0;
    const input = $('answer'),
      panel = $('choices');
    input.hidden = initial === null;
    input.value = initial || '';
    $('veil').hidden = false;
    panel.replaceChildren();
    const finish = (val) => {
      $('veil').hidden = true;
      dialogClose = null;
      resolve(val);
    };
    dialogClose = finish;
    if (accept !== '关闭') {
      let b = el('button', 'subtle', '取消');
      b.onclick = () => finish(null);
      panel.append(b);
    }
    if (alt) {
      let b = el('button', 'subtle', alt);
      b.onclick = () => finish('alt');
      panel.append(b);
    }
    let b = el('button', 'primary', accept);
    b.onclick = () => finish(input.hidden ? true : input.value.trim());
    panel.append(b);
    input.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.isComposing) b.click();
    };
    if (input.hidden) b.focus();
    else {
      input.focus();
      input.select();
    }
  });
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && dialogClose) {
    e.stopPropagation();
    dialogClose(null);
  }
});
export const clock = () => new Date().toTimeString().slice(0, 8);
export function log(message, kind = '', jump) {
  const box = $('output'),
    row = el('div', kind);
  row.append(el('time', '', clock()), el('span', '', message));
  if (jump) {
    row.classList.add('tap');
    row.tabIndex = 0;
    row.onclick = jump;
    row.onkeydown = (e) => {
      if (e.key === 'Enter') jump();
    };
  }
  box.append(row);
  if (box.childNodes.length > 350) box.firstChild.remove();
  box.scrollTop = box.scrollHeight;
}
export function closeSides() {
  document.body.classList.remove('treeOpen', 'rightOpen');
}
export function right() {
  closeSides();
  document.body.classList.remove('rightOff');
  document.body.classList.add('rightOpen');
}
const article = document.querySelector('article');
export function panel(serial = false) {
  article.classList.remove('small');
  $('output').hidden = serial;
  $('serial').hidden = !serial;
  $('outputTab').classList.toggle('chosen', !serial);
  $('serialTab').classList.toggle('chosen', serial);
  article.classList.toggle('serialOn', serial);
  if (serial && window.innerWidth < 621) article.classList.add('big');
}
export function initPanels() {
  const root = document.body.classList;
  on('treeBtn', () => {
    root.remove('rightOpen');
    root.toggle(innerWidth <= 990 ? 'treeOpen' : 'treeOff');
  });
  on('rightBtn', () => {
    if (innerWidth <= 810 && root.contains('rightOpen')) closeSides();
    else right();
  });
  on('chipLink', right);
  on('hideTree', closeSides);
  on('hideRight', () => {
    root.remove('rightOpen');
    root.add('rightOff');
  });
  on('shade', closeSides);
  on('outputTab', () => {
    panel(false);
    article.classList.remove('big');
  });
  on('serialTab', () => panel(true));
  on('expand', () => {
    article.classList.remove('small');
    article.classList.toggle('big');
  });
  on('min', () => {
    article.classList.remove('big');
    article.classList.toggle('small');
  });
  const grip = $('grip');
  grip.onpointerdown = (e) => {
    grip.setPointerCapture(e.pointerId);
    article.classList.remove('small', 'big');
  };
  grip.onpointermove = (e) => {
    if (!grip.hasPointerCapture(e.pointerId)) return;
    const box = article.getBoundingClientRect();
    article.style.setProperty(
      '--height',
      Math.max(92, Math.min(box.height - 100, box.bottom - e.clientY)) + 'px',
    );
  };
  addEventListener('resize', () => {
    if (innerWidth > 990) root.remove('treeOpen');
    if (innerWidth > 810) root.remove('rightOpen');
  });
}
