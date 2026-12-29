// SPDX-License-Identifier: GPL-3.0-or-later
import {
  PanelLeft,
  PanelRight,
  ChevronLeft,
  ChevronRight,
  Layers,
  Scan,
  Palette,
  Copy,
  Check,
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
  ChevronUp,
  AlertTriangle,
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
  Target,
  MoreHorizontal,
  History,
  createElement,
} from 'lucide';
const icons = {
  PanelLeft,
  PanelRight,
  ChevronLeft,
  ChevronRight,
  Layers,
  Scan,
  Palette,
  Copy,
  Check,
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
  ChevronUp,
  AlertTriangle,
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
  Target,
  MoreHorizontal,
  History,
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
  $(id).replaceChildren(...items.map((i) => (Array.isArray(i) ? new Option(i[1], i[0]) : new Option(i, i))));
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
      const pv = $('zipPreview');
      if (pv) {
        pv.hidden = true;
        pv.replaceChildren();
      }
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
export function log(message, kind = '', jump, extra = null) {
  const box = $('output'),
    row = el('div', kind);
  const body = el('div', 'logBody');
  body.append(el('span', 'logRaw', message));
  if (extra && (extra.zh || extra.hint)) {
    const zh = el('div', 'diagZh');
    const parts = [];
    if (extra.zh) parts.push('中文：' + extra.zh);
    if (extra.hint) parts.push('建议：' + extra.hint);
    zh.textContent = parts.join('　');
    body.append(zh);
  }
  row.append(el('time', '', clock()), body);
  if (jump) {
    row.classList.add('tap');
    row.tabIndex = 0;
    row.onclick = () => {
      if (getSelection().isCollapsed) jump();
    };
    row.onkeydown = (e) => {
      if (e.key === 'Enter') jump();
    };
  }
  box.append(row);
  if (box.childNodes.length > 350) box.firstChild.remove();
  if (!selecting(box)) box.scrollTop = box.scrollHeight;
}
const article = document.querySelector('article');
export function panel(mode = false) {
  const tab = mode === true || mode === 'serial' ? 'serial' : mode === 'problems' ? 'problems' : 'output';
  setFocus(false);
  article.classList.remove('small');
  $('output').hidden = tab !== 'output';
  $('problems').hidden = tab !== 'problems';
  $('serial').hidden = tab !== 'serial';
  $('outputTab').classList.toggle('chosen', tab === 'output');
  $('problemsTab').classList.toggle('chosen', tab === 'problems');
  $('serialTab').classList.toggle('chosen', tab === 'serial');
  article.classList.toggle('serialOn', tab === 'serial');
  if (tab === 'serial' && window.innerWidth < 621) article.classList.add('big');
}
// Sidebars dock only when there is room. Drawer state is temporary, the user's
// preferred widths and docked visibility survive rotation and process restarts.
const root = document.body.classList;
const clamp = (x, min, max) => Math.max(min, Math.min(x, max));
const layout = { left: 0, right: 0, height: 0, treeOff: false, rightOff: false, collapsed: true };
let changed = () => {};
const edges = () => Math.round(document.querySelector('main').getBoundingClientRect().width);
function redraw() {
  const width = edges();
  const l = layout.left || (width >= 1500 ? 220 : 188),
    r = layout.right || (width >= 1500 ? 286 : 264);
  const two = width > 990 && !layout.treeOff && !layout.rightOff;
  const room = width - 370;
  const left = clamp(l, 176, Math.min(460, two ? room - 250 : room));
  const right = clamp(r, 250, Math.min(510, two ? room - left : room));
  for (const [side, w] of [
    ['left', left],
    ['right', right],
  ]) {
    document.documentElement.style.setProperty('--' + side, w + 'px');
    $(side + 'Grip').setAttribute('aria-valuenow', w);
  }
  if (layout.height)
    article.style.setProperty('--height', clamp(layout.height, 90, article.clientHeight - 112) + 'px');
  root.toggle('treeOff', layout.treeOff);
  root.toggle('rightOff', layout.rightOff);
  $('treeBtn').setAttribute('aria-expanded', !!$('tree').offsetWidth);
  $('rightBtn').setAttribute('aria-expanded', !!$('inspector').offsetWidth);
}
export function restoreLayout(data) {
  if (!data || typeof data !== 'object') return;
  for (const k of ['left', 'right', 'height'])
    layout[k] = Number.isFinite(data[k]) ? clamp(data[k], 0, 1600) : 0;
  for (const k of ['treeOff', 'rightOff', 'collapsed']) layout[k] = data[k] === true;
  $('config').open = !layout.collapsed;
  redraw();
}
export const getLayout = () => ({ ...layout });
export function closeSides() {
  root.remove('treeOpen', 'rightOpen');
  redraw();
}
export function setFocus(on) {
  if (root.contains('focusMode') === on) return;
  root.toggle('focusMode', on);
  $('focus').setAttribute('aria-pressed', on);
  $('focus').title = on ? '退出专注编辑  Esc' : '专注编辑  F11';
  $('focus').replaceChildren(icon(on ? 'Minimize2' : 'Scan'));
  closeSides();
  if (on) document.querySelector('.cm-content')?.focus();
}
function side(tree, open) {
  setFocus(false);
  root.remove('treeOpen', 'rightOpen');
  if (innerWidth <= (tree ? 990 : 810)) {
    if (open) root.add(tree ? 'treeOpen' : 'rightOpen');
  } else {
    const key = tree ? 'treeOff' : 'rightOff';
    if (layout[key] === open) {
      layout[key] = !open;
      changed();
    }
  }
  redraw();
}
export const right = () => side(false, true);
export const showTree = () => side(true, true);

export function initPanels(save) {
  changed = save;
  on('treeBtn', () => side(true, !$('tree').offsetWidth));
  on('rightBtn', () => side(false, !$('inspector').offsetWidth));
  on('chipLink', right);
  on('hideTree', () => side(true, false));
  on('hideRight', () => side(false, false));
  on('shade', closeSides);
  on('focus', () => setFocus(!root.contains('focusMode')));
  $('config').ontoggle = () => {
    if (layout.collapsed === $('config').open) {
      layout.collapsed = !$('config').open;
      changed();
    }
  };
  on('outputTab', () => {
    panel('output');
    article.classList.remove('big');
  });
  on('problemsTab', () => {
    panel('problems');
    article.classList.remove('big');
  });
  on('serialTab', () => panel('serial'));
  on('expand', () => {
    article.classList.remove('small');
    article.classList.toggle('big');
  });
  on('min', () => {
    article.classList.remove('big');
    article.classList.toggle('small');
  });
  for (const [key, id, node, low, high] of [
    ['left', 'leftGrip', 'tree', 176, 460],
    ['right', 'rightGrip', 'inspector', 250, 510],
    ['height', 'grip', 'bottom', 92, 1600],
  ]) {
    const grip = $(id),
      sign = key === 'left' ? 1 : -1,
      vertical = key === 'height';
    const current = () => (vertical ? $(node).offsetHeight : $(node).offsetWidth);
    const coord = (e) => (vertical ? e.clientY : e.clientX);
    const adjust = (size) => {
      const remaining = vertical
        ? article.clientHeight - 112
        : document.querySelector('article').clientWidth + current() - 354;
      layout[key] = clamp(Math.round(size), low, Math.min(high, remaining));
      redraw();
    };
    let start = 0,
      size = 0;
    grip.onpointerdown = (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      if (vertical) article.classList.remove('small', 'big');
      root.add('resizing');
      start = coord(e);
      size = current();
    };
    grip.onpointermove = (e) => {
      if (grip.hasPointerCapture(e.pointerId)) adjust(size + sign * (coord(e) - start));
    };
    grip.onlostpointercapture = () => {
      root.remove('resizing');
      changed();
    };
    grip.ondblclick = () => {
      layout[key] = 0;
      if (vertical) article.style.removeProperty('--height');
      redraw();
      changed();
    };
    grip.onkeydown = (e) => {
      const keys = vertical ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
      if (!keys.includes(e.key)) return;
      e.preventDefault();
      adjust(current() + sign * (e.key === keys[0] ? -12 : 12));
      changed();
    };
  }
  addEventListener('resize', () => {
    if (innerWidth > 990) root.remove('treeOpen');
    if (innerWidth > 810) root.remove('rightOpen');
    redraw();
  });
  new ResizeObserver(redraw).observe(document.querySelector('main'));
  // Rotation, split panes and Markdown controls can all narrow the tab strip.
  new ResizeObserver(() => {
    $('tabs').querySelector('.current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }).observe($('tabs'));
  // A drag over a selectable caption must never activate its action on release.
  let down;
  document.addEventListener(
    'pointerdown',
    (e) => {
      down = [e.clientX, e.clientY];
    },
    true,
  );
  document.addEventListener(
    'click',
    (e) => {
      if (!down || !e.detail || Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) return;
      const s = getSelection();
      const action = e.target.closest('button,summary,label');
      if (action && s && !s.isCollapsed && (action.contains(s.anchorNode) || action.contains(s.focusNode))) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true,
  );
  redraw();
}
const modes = { light: '浅色', dark: '深色', system: '跟随设备' };
const colors = {
  blue: ['海蓝', '#1666d8', '#77baff'],
  teal: ['青绿', '#007769', '#63deca'],
  violet: ['紫罗兰', '#7643bf', '#c6aaff'],
  coral: ['珊瑚', '#b6422e', '#ffad9e'],
  amber: ['琥珀', '#946000', '#eac67a'],
};
export function appearance(state) {
  const { palette, accent } = state;
  if (Object.hasOwn(modes, palette))
    return { palette, accent: Object.hasOwn(colors, accent) ? accent : 'blue' };
  const legacy = {
    mint: ['light', 'teal'], night: ['dark', 'teal'], blue: ['dark', 'blue'],
    plum: ['dark', 'violet'], olive: ['dark', 'amber'], paper: ['light', 'amber'],
  };
  const [mode, color] = Object.hasOwn(legacy, palette) ? legacy[palette] : [state.night ? 'dark' : 'light', 'teal'];
  return { palette: mode, accent: color };
}
export const deviceDark = matchMedia('(prefers-color-scheme: dark)');
export function paintTheme(palette, accent) {
  const dark = palette === 'system' ? deviceDark.matches : palette === 'dark';
  const html = document.documentElement;
  html.classList.toggle('dark', dark);
  html.dataset.palette = palette;
  html.dataset.accent = accent;
  html.style.setProperty('--teal', colors[accent][dark ? 2 : 1]);
  for (const b of $('themes').querySelectorAll('button'))
    b.setAttribute('aria-pressed', b.dataset.theme === palette || b.dataset.accent === accent);
  return dark;
}
let activeMenu = null;
export function dismissMenu(focus = false) {
  if (!activeMenu) return false;
  const { menu, trigger } = activeMenu;
  activeMenu = null;
  menu.hidden = true;
  trigger.setAttribute('aria-expanded', 'false');
  if (focus) trigger.focus({ preventScroll: true });
  return true;
}
export function showMenu(trigger, menu) {
  const same = activeMenu?.trigger === trigger && activeMenu.menu === menu;
  dismissMenu();
  if (same) return;
  activeMenu = { trigger, menu };
  trigger.setAttribute('aria-expanded', 'true');
  const rect = trigger.getBoundingClientRect();
  const bounds = $('ide').getBoundingClientRect();
  menu.style.maxWidth = bounds.width - 12 + 'px';
  menu.style.maxHeight = bounds.height - 12 + 'px';
  menu.hidden = false;
  const above = rect.top - bounds.top - 11;
  const below = bounds.bottom - rect.bottom - 11;
  const up = menu.offsetHeight > below && above > below;
  const available = up ? above : below;
  if (available >= 100) menu.style.maxHeight = available + 'px';
  const top = up ? rect.top - menu.offsetHeight - 5 : rect.bottom + 5;
  menu.style.left = clamp(rect.left, bounds.left + 6, bounds.right - menu.offsetWidth - 6) + 'px';
  menu.style.top = clamp(top, bounds.top + 6, bounds.bottom - menu.offsetHeight - 6) + 'px';
  const selected = menu.querySelector('[aria-pressed="true"],[aria-selected="true"]:enabled');
  menu.tabIndex = -1;
  (selected || menu.querySelector('button:enabled') || menu).focus({ preventScroll: true });
  menu.scrollTop = selected ? selected.offsetTop - menu.clientHeight / 2 : 0;
}
export function showOptions(select, trigger = select) {
  if (select.disabled) return;
  const menu = $('optionMenu');
  menu.style.width = Math.max(select.id === 'scopeSelect' ? 290 : 180, trigger.offsetWidth) + 'px';
  menu.setAttribute('aria-label', select.title || select.labels[0]?.firstChild.textContent || '选项');
  menu.replaceChildren();
  for (const opt of select.options) {
    const b = el('button', '', opt.label);
    b.role = 'option';
    b.disabled = opt.disabled;
    b.setAttribute('aria-selected', opt.selected);
    if (opt.selected) b.append(icon('Check'));
    b.onclick = () => {
      dismissMenu(true);
      if (select.disabled || opt.disabled || opt.selected || opt.parentElement !== select) return;
      select.value = opt.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    };
    menu.append(b);
  }
  showMenu(trigger, menu);
}
function initSelect(select) {
  select.setAttribute('aria-controls', 'optionMenu');
  select.setAttribute('aria-expanded', 'false');
  // Keep the select as the sole value/disabled state, suppress the system picker.
  select.onmousedown = (e) => e.preventDefault();
  let tapping = false;
  select.onpointerdown = () => { tapping = true; };
  select.onpointercancel = () => { tapping = false; };
  select.addEventListener('touchend', (e) => {
    if (!tapping || !e.cancelable) return;
    e.preventDefault();
    showOptions(select);
  }, { passive: false });
  select.onclick = (e) => {
    e.preventDefault();
    showOptions(select);
  };
  select.onkeydown = (e) => {
    if (!['Enter', ' ', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'F4'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    showOptions(select);
  };
}
export function initMenus(apply) {
  for (const [id, title] of Object.entries(modes)) {
    const b = el('button', '', title);
    b.dataset.theme = id;
    b.onclick = () => apply(id);
    $('modes').append(b);
  }
  for (const [id, [title, color]] of Object.entries(colors)) {
    const b = el('button', 'swatch');
    b.title = title;
    b.setAttribute('aria-label', title);
    b.style.background = color;
    b.dataset.accent = id;
    b.append(icon('Check'));
    b.onclick = () => apply(null, id);
    $('colors').append(b);
  }
  for (const [name, list] of [
    ['export', 'exports'],
    ['theme', 'themes'],
  ]) {
    const trigger = $(name),
      menu = $(list);
    trigger.onclick = () => {
      closeSides();
      showMenu(trigger, menu);
    };
  }
  $('exports').addEventListener('click', (e) => {
    if (e.target.closest('button')) dismissMenu(true);
  });
  for (const select of document.querySelectorAll('#ide select')) initSelect(select);
  const outside = (e) => {
    if (activeMenu && !activeMenu.menu.contains(e.target) && !activeMenu.trigger.contains(e.target))
      dismissMenu();
  };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('focusin', outside);
  document.addEventListener('focusout', (e) => {
    if (!e.relatedTarget && activeMenu?.menu.contains(e.target)) dismissMenu();
  });
  document.addEventListener('scroll', (e) => {
    if (activeMenu && e.target.contains(activeMenu.trigger)) dismissMenu();
  }, true);
  addEventListener('blur', () => dismissMenu());
  document.addEventListener('keydown', (e) => {
    if (!activeMenu) return;
    if (e.key === 'Tab') {
      dismissMenu(true);
      return;
    }
    if (!['ArrowUp', 'ArrowDown', 'End', 'Home'].includes(e.key)) return;
    e.preventDefault();
    const list = [...activeMenu.menu.querySelectorAll('button:enabled')];
    const i = list.indexOf(document.activeElement);
    const index =
      e.key === 'End'
        ? list.length - 1
        : e.key === 'Home'
          ? 0
          : (i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
    list[index]?.focus();
  });
  addEventListener('resize', () => dismissMenu());
}
export function selecting(box) {
  const s = getSelection();
  return s && !s.isCollapsed && box.contains(s.anchorNode) && box.contains(s.focusNode);
}
export function initLogs(serial) {
  const current = () =>
    !$('serial').hidden ? $('serialLog') : !$('problems').hidden ? $('probList') : $('output');
  function all(box) {
    const range = document.createRange();
    range.selectNodeContents(box);
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(range);
  }
  function remove() {
    const box = current();
    if (!selecting(box)) return toast('先拖选要删除的记录，或按 Ctrl+A 全选。');
    const s = getSelection(),
      range = s.getRangeAt(0);
    const targets = [...box.children].filter((n) => range.intersectsNode(n));
    if (!targets.length) return;
    s.removeAllRanges();
    if (box.id === 'serialLog') serial.remove(targets);
    else targets.forEach((n) => n.remove());
    box.focus({ preventScroll: true });
    toast('已移除 ' + targets.length + ' 条记录');
  }
  for (const id of ['copyLog', 'deleteLog']) $(id).onpointerdown = (e) => e.preventDefault();
  on('deleteLog', remove);
  on('copyLog', async () => {
    const box = current();
    if (!box.childNodes.length) return toast('当前面板没有记录');
    if (!selecting(box)) all(box);
    const copy = getSelection().toString();
    try {
      if (!document.execCommand('copy')) await navigator.clipboard.writeText(copy);
      toast('已复制');
    } catch {
      toast('已选中内容，按 Ctrl+C 复制。');
    }
  });
  // Handle a dragged selection even if the browser focused a clickable diagnostic.
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.isComposing || !$('veil').hidden || e.defaultPrevented) return;
      const box = current();
      if (!box.offsetHeight || (!box.contains(e.target) && !(e.target === document.body && selecting(box))))
        return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        all(box);
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        remove();
      }
    },
    true,
  );
}
