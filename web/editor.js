// SPDX-License-Identifier: GPL-3.0-or-later
import { createCompletions } from './completion.js';
import { EditorSelection, EditorState, Prec } from '@codemirror/state';
import {
  EditorView,
  keymap,
  highlightActiveLine,
  highlightActiveLineGutter,
  lineNumbers,
  drawSelection,
  ViewPlugin,
  MatchDecorator,
  Decoration,
  highlightSpecialChars,
} from '@codemirror/view';
import {
  history,
  historyKeymap,
  defaultKeymap,
  indentWithTab,
  undo,
  redo,
  selectAll,
  copyLineDown,
  deleteLine,
  toggleLineComment,
} from '@codemirror/commands';
import { cpp } from '@codemirror/lang-cpp';
import {
  syntaxHighlighting,
  HighlightStyle,
  bracketMatching,
  indentOnInput,
  indentUnit,
  foldGutter,
  foldKeymap,
} from '@codemirror/language';
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  startCompletion,
} from '@codemirror/autocomplete';
import { openSearchPanel, searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { tags as t } from '@lezer/highlight';
const theme = HighlightStyle.define([
  {
    tag: [t.keyword, t.controlKeyword, t.modifier, t.operatorKeyword, t.typeName],
    color: 'var(--keyword)',
    fontWeight: '550',
  },
  { tag: [t.comment], color: 'var(--faint)', fontStyle: 'italic' },
  { tag: [t.macroName, t.meta, t.processingInstruction, t.namespace], color: 'var(--teal)' },
  { tag: [t.string, t.character, t.special(t.string)], color: 'var(--string)' },
  { tag: [t.number, t.bool, t.null], color: 'var(--orange)' },
  { tag: [t.function(t.variableName), t.definition(t.variableName)], color: 'var(--blue)' },
  { tag: [t.operator, t.bracket, t.punctuation], color: 'var(--muted)' },
]);
const special = new MatchDecorator({
  regexp: /\b(?:sbit|sfr16?|sfr|bit|code|idata|xdata|interrupt|using|reentrant|P[0-3])\b/g,
  decoration: Decoration.mark({ attributes: { style: 'color:var(--teal);font-weight:550' } }),
});
const highlight = ViewPlugin.fromClass(
  class {
    constructor(v) {
      this.marks = special.createDeco(v);
    }
    update(u) {
      this.marks = special.updateDeco(u, this.marks);
    }
  },
  { decorations: (v) => v.marks },
);
const phrases = {
  Find: '查找',
  Replace: '替换',
  next: '下一个',
  previous: '上一个',
  all: '全部',
  replace: '替换',
  'replace all': '全部替换',
  'match case': '区分大小写',
  'by word': '全字',
  regexp: '正则',
  close: '关闭',
  'Go to line': '转到行',
  go: '转到',
  'Fold line': '折叠',
  'Unfold line': '展开',
};
export function startEditor(parent, changed, position, getProject, provider = null) {
  const completion = createCompletions(getProject, provider);
  let states = new Map(),
    savedViews = new Map(),
    current = '',
    lastTouch = 0,
    lastClick = { time: 0, x: 0, y: 0, count: 0 };
  function clickType(event) {
    const now = Date.now();
    const same =
      now - lastClick.time < 420 &&
      Math.abs(event.clientX - lastClick.x) < 6 &&
      Math.abs(event.clientY - lastClick.y) < 6;
    const detail = Number.isInteger(event.detail) && event.detail >= 1 && event.detail <= 3 ? event.detail : 0;
    const count = detail || (same ? (lastClick.count % 3) + 1 : 1);
    lastClick = { time: now, x: event.clientX, y: event.clientY, count };
    return count;
  }
  function clickRange(state, pos, assoc, type) {
    if (type === 1) return EditorSelection.cursor(pos, assoc);
    if (type === 2) return state.wordAt(pos) || EditorSelection.cursor(pos, assoc);
    const line = state.doc.lineAt(pos);
    return EditorSelection.range(line.from, line.to < state.doc.length ? line.to + 1 : line.to);
  }
  // HarmonyOS ArkWeb / external mouse events may emit detail === 0, which CodeMirror's
  // built-in rangeForClick treats as triple-click (whole-line selection).
  const preciseMouse = EditorView.mouseSelectionStyle.of((view, event) => {
    if (event.button !== 0) return null;
    const start = view.posAndSideAtCoords({ x: event.clientX, y: event.clientY }, false);
    if (!start) return null;
    const type = clickType(event);
    let startPos = start.pos,
      startAssoc = start.assoc,
      startSel = view.state.selection;
    return {
      update(u) {
        if (u.docChanged) {
          startPos = u.changes.mapPos(startPos);
          startSel = startSel.map(u.changes);
        }
      },
      get(curEvent, extend, multiple) {
        const cur = view.posAndSideAtCoords({ x: curEvent.clientX, y: curEvent.clientY }, false);
        if (!cur) return view.state.selection;
        let range = clickRange(view.state, cur.pos, cur.assoc, type);
        if (startPos !== cur.pos && !extend) {
          const base = clickRange(view.state, startPos, startAssoc, type);
          range =
            cur.pos >= startPos
              ? EditorSelection.range(base.from, range.to, range.assoc)
              : EditorSelection.range(base.to, range.from, range.assoc);
        }
        if (extend) return startSel.replaceRange(startSel.main.extend(range.from, range.to, range.assoc));
        if (multiple) return startSel.addRange(range);
        return EditorSelection.create([range]);
      },
    };
  });
  function cursor(state) {
    const sel = state.selection.main;
    const line = state.doc.lineAt(sel.head);
    position(line.number, sel.head - line.from + 1);
  }
  function stateFor(text, saved) {
    const max = text.length;
    const selection =
      saved && Number.isInteger(saved[0]) && Number.isInteger(saved[1])
        ? EditorSelection.single(Math.min(Math.max(0, saved[0]), max), Math.min(Math.max(0, saved[1]), max))
        : undefined;
    return EditorState.create({
      doc: text,
      selection,
      extensions: [
        EditorState.phrases.of(phrases),
        history(),
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        preciseMouse,
        highlightSpecialChars(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        highlightSelectionMatches(),
        foldGutter(),
        EditorState.tabSize.of(4),
        indentUnit.of('    '),
        cpp(),
        syntaxHighlighting(theme),
        highlight,
        autocompletion({
          override: completion.sources,
          interactionDelay: 0,
          activateOnTypingDelay: 100,
          defaultKeymap: false,
          optionClass: () => 'localHint',
          maxRenderedOptions: 10,
        }),
        Prec.high(
          keymap.of([
            { key: 'Tab', run: completion.tab },
            { key: 'Mod-d', run: copyLineDown, preventDefault: true },
            { key: 'Mod-Shift-k', run: deleteLine, preventDefault: true },
            { key: 'Mod-/', run: toggleLineComment, preventDefault: true },
            {
              key: 'Mod-h',
              run: (view) => {
                openSearchPanel(view);
                view.dom.querySelector('.cm-search input[name="replace"]')?.focus();
                return true;
              },
              preventDefault: true,
            },
            ...completionKeymap,
          ]),
        ),
        keymap.of([
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          ...foldKeymap,
          indentWithTab,
        ]),
        EditorView.contentAttributes.of({
          autocorrect: 'off',
          autocapitalize: 'off',
          spellcheck: 'false',
          'aria-label': 'C51 源码编辑器',
        }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) changed(current, u.state.doc.toString());
          if (u.docChanged || u.selectionSet) cursor(u.state);
        }),
      ],
    });
  }
  const v = new EditorView({ parent, state: stateFor('') });
  const menu = document.createElement('div');
  menu.className = 'fly editorMenu';
  menu.role = 'menu';
  menu.hidden = true;
  const menuItems = [
    ['cut', '剪切', 'Ctrl+X'],
    ['copy', '复制', 'Ctrl+C'],
    ['paste', '粘贴', 'Ctrl+V'],
    ['all', '全选', 'Ctrl+A'],
    ['find', '查找与替换', 'Ctrl+F'],
  ];
  const menuBtns = {};
  for (const [id, label, key] of menuItems) {
    const b = document.createElement('button');
    b.type = 'button';
    b.role = 'menuitem';
    b.dataset.op = id;
    b.textContent = label;
    const hint = document.createElement('small');
    hint.textContent = key;
    b.append(hint);
    b.onpointerdown = (e) => e.preventDefault();
    menu.append(b);
    menuBtns[id] = b;
  }
  document.body.append(menu);
  const hideMenu = () => {
    menu.hidden = true;
  };
  function writeClip(s) {
    document.execCommand('copy');
    navigator.clipboard?.writeText?.(s).catch(() => {});
  }
  menu.onclick = async (e) => {
    const btn = e.target.closest('button[data-op]');
    if (!btn || btn.disabled) return;
    const op = btn.dataset.op;
    hideMenu();
    v.focus();
    const sel = v.state.selection.main;
    const selected = v.state.sliceDoc(sel.from, sel.to);
    if (op === 'copy' && selected) writeClip(selected);
    else if (op === 'cut' && selected) {
      writeClip(selected);
      v.dispatch(v.state.replaceSelection(''), { userEvent: 'delete.cut' });
    } else if (op === 'paste') {
      try {
        const clip = await navigator.clipboard?.readText?.();
        if (typeof clip === 'string' && clip.length) v.dispatch(v.state.replaceSelection(clip), { userEvent: 'input.paste' });
      } catch {}
    } else if (op === 'all') selectAll(v);
    else if (op === 'find') openSearchPanel(v);
  };
  v.dom.addEventListener('touchstart', () => (lastTouch = Date.now()), { passive: true });
  v.contentDOM.addEventListener('contextmenu', (e) => {
    if (Date.now() - lastTouch < 1000) return;
    e.preventDefault();
    const empty = v.state.selection.main.empty;
    menuBtns.cut.disabled = empty;
    menuBtns.copy.disabled = empty;
    menu.hidden = false;
    const x = Math.min(e.clientX, Math.max(6, window.innerWidth - menu.offsetWidth - 6));
    const y = Math.min(e.clientY, Math.max(6, window.innerHeight - menu.offsetHeight - 6));
    menu.style.left = x + 'px';
    menu.style.top = y + 'px';
  });
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!menu.hidden && !menu.contains(e.target)) hideMenu();
    },
    true,
  );
  document.addEventListener('keydown', (e) => {
    if (!menu.hidden && e.key === 'Escape') hideMenu();
  });
  addEventListener('resize', hideMenu);
  addEventListener('blur', hideMenu);
  function show(name, src, reset = false) {
    hideMenu();
    if (reset) {
      states.clear();
      current = '';
    }
    if (current) states.set(current, { state: v.state, y: v.scrollDOM.scrollTop, x: v.scrollDOM.scrollLeft });
    current = name;
    const prev = states.get(name);
    const saved = prev ? null : savedViews.get(name);
    const y = prev ? prev.y : saved?.[2] || 0;
    const x = prev ? prev.x : saved?.[3] || 0;
    v.setState(prev?.state || stateFor(src, saved));
    if (saved) savedViews.delete(name);
    v.scrollDOM.scrollTop = y;
    v.scrollDOM.scrollLeft = x;
    requestAnimationFrame(() => {
      if (current !== name) return;
      v.scrollDOM.scrollTop = y;
      v.scrollDOM.scrollLeft = x;
    });
    cursor(v.state);
  }
  return {
    show,
    snapshot() {
      const out = {};
      for (const [k, s] of savedViews) out[k] = s;
      for (const [k, entry] of states) {
        const sel = entry.state.selection.main;
        out[k] = [sel.anchor, sel.head, Math.round(entry.y || 0), Math.round(entry.x || 0)];
      }
      if (current) {
        const sel = v.state.selection.main;
        out[current] = [sel.anchor, sel.head, Math.round(v.scrollDOM.scrollTop), Math.round(v.scrollDOM.scrollLeft)];
      }
      return out;
    },
    restoreViews(map) {
      savedViews.clear();
      if (!map || typeof map !== 'object') return;
      let n = 0;
      for (const [k, val] of Object.entries(map)) {
        if (n >= 64) break;
        if (typeof k !== 'string' || k.length > 300 || !Array.isArray(val) || val.length < 4) continue;
        const nums = val.slice(0, 4).map((x) => Math.max(0, Math.round(+x || 0)));
        if (nums.every(Number.isFinite)) {
          savedViews.set(k, nums);
          n++;
        }
      }
    },
    forget(key) {
      states.delete(key);
      savedViews.delete(key);
      if (current === key) current = '';
    },
    rename(from, to) {
      if (current === from) current = to;
      if (states.has(from)) states.set(to, states.get(from));
      if (savedViews.has(from)) savedViews.set(to, savedViews.get(from));
      states.delete(from);
      savedViews.delete(from);
    },
    resize: () => v.requestMeasure(),
    undo: () => {
      undo(v);
      v.focus();
    },
    redo: () => {
      redo(v);
      v.focus();
    },
    search: (replace = false) => {
      openSearchPanel(v);
      if (replace === true) v.dom.querySelector('.cm-search input[name="replace"]')?.focus();
    },
    jump: (n) => {
      const pos = v.state.doc.line(Math.min(Math.max(1, n), v.state.doc.lines)).from;
      v.dispatch({
        selection: { anchor: pos },
        effects: EditorView.scrollIntoView(pos, { y: 'center' }),
      });
      v.focus();
    },
    type: (s) => {
      if (s === 'tab') completion.tab(v);
      else if (s === 'complete') startCompletion(v);
      else if (s === 'deleteLines') deleteLine(v);
      else v.dispatch(v.state.replaceSelection(s));
      v.focus();
    },
  };
}
