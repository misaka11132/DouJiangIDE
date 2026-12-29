// SPDX-License-Identifier: GPL-3.0-or-later
import { toast } from './ui.js';
import { createCompletions } from './completion.js';
import { EditorSelection, EditorState, Prec, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state';
import {
  EditorView,
  keymap,
  highlightActiveLine,
  highlightActiveLineGutter,
  lineNumbers,
  ViewPlugin,
  MatchDecorator,
  Decoration,
  GutterMarker,
  gutter,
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
  StreamLanguage,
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
import { fileExt, isSourceFile } from './files.js';
const jsonLang = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match(/^"(?:[^"\\]|\\.)*"/)) return stream.match(/^\s*:/, false) ? 'meta' : 'string';
    if (stream.match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/)) return 'number';
    if (stream.match(/^(?:true|false|null)\b/)) return 'keyword';
    if (stream.match(/^[{}\[\]:,]/)) return 'punctuation';
    stream.next();
    return null;
  },
});
const asmLang = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match(/^;.*/)) return 'comment';
    if (stream.match(/^"(?:[^"\\]|\\.)*"|^'(?:[^'\\]|\\.)*'/)) return 'string';
    if (stream.match(/^(?:0x[0-9a-f]+|[0-9][0-9a-f]*h|[01]+b|\d+)\b/i)) return 'number';
    if (stream.sol() && stream.match(/^[A-Za-z_.$][\w.$]*:/)) return 'def';
    if (stream.match(/^\b(?:ORG|EQU|SET|DB|DW|DS|BIT|DATA|IDATA|XDATA|CODE|END|USING|PUBLIC|EXTRN|CSEG|DSEG|ISEG|XSEG|BSEG|NAME|INCLUDE|MACRO|ENDM)\b/i))
      return 'meta';
    if (
      stream.match(
        /^\b(?:MOV|MOVC|MOVX|PUSH|POP|XCH|XCHD|ADD|ADDC|SUBB|INC|DEC|MUL|DIV|DA|ANL|ORL|XRL|CLR|CPL|RL|RLC|RR|RRC|SWAP|ACALL|LCALL|RET|RETI|AJMP|LJMP|SJMP|JMP|JZ|JNZ|JC|JNC|JB|JNB|JBC|CJNE|DJNZ|NOP|SETB)\b/i,
      )
    )
      return 'keyword';
    if (stream.match(/^\b(?:A|B|C|AB|DPTR|PC|SP|PSW|ACC|R[0-7]|P[0-3](?:\.\d)?|IE|IP|SCON|SBUF|TCON|TMOD|TH[0-2]|TL[0-2]|T2CON|PCON)\b/i))
      return 'variableName';
    if (stream.match(/^[A-Za-z_]\w*/)) return null;
    stream.next();
    return 'operator';
  },
});
const mdLang = StreamLanguage.define({
  startState: () => ({ fence: false }),
  token(stream, st) {
    if (stream.sol()) {
      if (stream.match(/^```.*$/)) {
        st.fence = !st.fence;
        return 'meta';
      }
      if (st.fence) {
        stream.skipToEnd();
        return 'string';
      }
      if (stream.match(/^#{1,6}\s+.*$/)) return 'keyword';
      if (stream.match(/^>\s?/)) return 'comment';
      if (stream.match(/^(?:[-*_]\s*){3,}$/)) return 'punctuation';
      if (stream.match(/^\s*(?:[-*+]|\d+\.)\s+/)) return 'operator';
      if (stream.match(/^\|/)) return 'punctuation';
    }
    if (st.fence) {
      stream.skipToEnd();
      return 'string';
    }
    if (stream.match(/^`[^`]+`/)) return 'meta';
    if (stream.match(/^\*\*[^*]+\*\*|^__[^_]+__/)) return 'keyword';
    if (stream.match(/^!\[[^\]]*\]\([^)]*\)|^\[[^\]]*\]\([^)]*\)/)) return 'def';
    if (stream.match(/^\|\s*/)) return 'punctuation';
    stream.next();
    return null;
  },
});
function langExtensions(name) {
  const ext = fileExt(name);
  if (!name || isSourceFile(name)) return [cpp(), highlight];
  if (ext === 'json') return [jsonLang, EditorView.lineWrapping];
  if (ext === 'asm') return [asmLang];
  if (ext === 'md') return [mdLang, EditorView.lineWrapping];
  return [EditorView.lineWrapping];
}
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
export function startEditor(parent, changed, position, getProject, provider = null, onQuickFix = null) {
  const completion = createCompletions(getProject, provider);
  const setDiagsEffect = StateEffect.define();
  const errGutterMarker = new (class extends GutterMarker {
    toDOM() {
      const s = document.createElement('span');
      s.className = 'dj-dot err';
      s.title = '查看错误详情';
      s.setAttribute('aria-label', '错误标记');
      return s;
    }
  })();
  const warnGutterMarker = new (class extends GutterMarker {
    toDOM() {
      const s = document.createElement('span');
      s.className = 'dj-dot warn';
      s.title = '查看警告详情';
      s.setAttribute('aria-label', '警告标记');
      return s;
    }
  })();
  function buildDiagDecos(doc, list) {
    const lineMap = new Map();
    const builder = new RangeSetBuilder();
    const ranges = [];
    for (const d of list || []) {
      if (!d || !Number.isInteger(d.line) || d.line < 1 || d.line > doc.lines) continue;
      if (!lineMap.has(d.line)) lineMap.set(d.line, []);
      lineMap.get(d.line).push(d);
      const lineObj = doc.line(d.line);
      let from = lineObj.from + Math.max(0, (d.col || 1) - 1);
      let to = d.endCol ? lineObj.from + Math.max(0, d.endCol - 1) : from + 1;
      from = Math.min(from, lineObj.to);
      to = Math.min(Math.max(to, from), lineObj.to);
      if (to <= from) {
        if (lineObj.to > lineObj.from) {
          from = Math.max(lineObj.from, lineObj.to - 1);
          to = lineObj.to;
        } else continue;
      }
      ranges.push({ from, to, cls: d.severity === 'error' ? 'dj-diag-err' : 'dj-diag-warn' });
    }
    ranges.sort((a, b) => a.from - b.from || a.to - b.to);
    for (const r of ranges) {
      builder.add(r.from, r.to, Decoration.mark({ class: r.cls }));
    }
    return { list: list || [], decos: builder.finish(), lineMap };
  }
  const diagField = StateField.define({
    create: () => ({ list: [], decos: Decoration.none, lineMap: new Map() }),
    update(val, tr) {
      for (const e of tr.effects) {
        if (e.is(setDiagsEffect)) return buildDiagDecos(tr.state.doc, e.value);
      }
      if (tr.docChanged && val.decos !== Decoration.none) {
        return { ...val, decos: val.decos.map(tr.changes) };
      }
      return val;
    },
    provide: (f) => EditorView.decorations.from(f, (v) => v.decos),
  });
  let diagTipTimer = null;
  let diagTip = null;
  let showEnglishTip = true;
  let diagByFile = new Map();
  let states = new Map(),
    savedViews = new Map(),
    current = '',
    lastTouch = 0;
  // Missing click counts are single clicks, including rapid retries at the same offset.
  let pendingDrag = null;
  document.addEventListener('mouseup', (event) => {
    const drag = pendingDrag;
    pendingDrag = null;
    if (!drag || event.button !== 0 || drag.file !== current || drag.doc !== v.state.doc) return;
    // Some WebViews drop mousemove or report buttons=0. Complete the range on release.
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 3) return;
    const head = v.posAtCoords({ x: event.clientX, y: event.clientY }, false);
    if (head !== v.state.selection.main.head || drag.anchor !== v.state.selection.main.anchor)
      v.dispatch({ selection: { anchor: drag.anchor, head }, userEvent: 'select.pointer' });
  });
  addEventListener('blur', () => { pendingDrag = null; });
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
    const type = event.detail === 2 || event.detail === 3 ? event.detail : 1;
    pendingDrag = !event.detail && !event.shiftKey && !event.ctrlKey && !event.metaKey
      ? { anchor: start.pos, x: event.clientX, y: event.clientY, file: current, doc: view.state.doc }
      : null;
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
    position(line.number, sel.head - line.from + 1, sel.to - sel.from);
  }
  function stateFor(text, saved, name = '') {
    const max = text.length;
    const ext = fileExt(name);
    const isCode = !name || isSourceFile(name);
    const selection =
      saved && Number.isInteger(saved[0]) && Number.isInteger(saved[1])
        ? EditorSelection.single(Math.min(Math.max(0, saved[0]), max), Math.min(Math.max(0, saved[1]), max))
        : undefined;
    const modeExts = langExtensions(name);
    const compExts = isCode
      ? [
          autocompletion({
            override: completion.sources,
            interactionDelay: 0,
            activateOnTypingDelay: 100,
            defaultKeymap: false,
            optionClass: () => 'localHint',
            maxRenderedOptions: 10,
          }),
        ]
      : [];
    const labelMap = { md: 'Markdown 编辑器', txt: '文本编辑器', json: 'JSON 编辑器', asm: 'ASM 编辑器' };
    return EditorState.create({
      doc: text,
      selection,
      extensions: [
        EditorState.phrases.of(phrases),
        diagField,
        gutter({
          class: 'dj-diag-gutter',
          markers(view) {
            const lm = view.state.field(diagField).lineMap;
            const b = new RangeSetBuilder();
            const lines = [...lm.keys()].sort((a, c) => a - c);
            for (const ln of lines) {
              if (ln < 1 || ln > view.state.doc.lines) continue;
              const items = lm.get(ln);
              const isErr = items.some((x) => x.severity === 'error');
              b.add(view.state.doc.line(ln).from, view.state.doc.line(ln).from, isErr ? errGutterMarker : warnGutterMarker);
            }
            return b.finish();
          },
          domEventHandlers: {
            click(view, line) {
              const ln = view.state.doc.lineAt(line.from).number;
              const items = view.state.field(diagField).lineMap.get(ln);
              if (!items?.length) return false;
              const rect = view.coordsAtPos(line.from);
              showDiagTip(items, rect ? rect.left + 12 : 40, rect ? rect.bottom + 4 : 80);
              return true;
            },
          },
        }),
        history(),
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        preciseMouse,
        highlightSpecialChars(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        highlightSelectionMatches(),
        foldGutter(),
        EditorState.tabSize.of(ext === 'json' ? 2 : 4),
        indentUnit.of(ext === 'json' ? '  ' : '    '),
        syntaxHighlighting(theme),
        modeExts,
        compExts,
        Prec.high(
          keymap.of([
            { key: 'Tab', run: isCode ? completion.tab : indentWithTab.run },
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
            ...(isCode ? completionKeymap : []),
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
          'aria-label': labelMap[ext] || 'C51 源码编辑器',
        }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) changed(current, u.state.doc.toString());
          if (u.docChanged || u.selectionSet) cursor(u.state);
        }),
      ],
    });
  }
  const v = new EditorView({ parent, state: stateFor('') });
  diagTip = document.createElement('div');
  diagTip.className = 'diagTip';
  diagTip.hidden = true;
  diagTip.setAttribute('role', 'tooltip');
  document.body.append(diagTip);
  const hideDiagTip = () => {
    clearTimeout(diagTipTimer);
    diagTip.hidden = true;
  };
  function showDiagTip(items, rawX, rawY) {
    if (!items?.length) return hideDiagTip();
    diagTip.replaceChildren();
    for (const d of items.slice(0, 6)) {
      const box = document.createElement('div');
      box.className = 'diagTipItem';
      const head = document.createElement('div');
      head.className = 'diagTipHead ' + (d.severity === 'error' ? 'err' : 'warn');
      head.textContent = (d.severity === 'error' ? '错误' : '警告') + ' · ' + d.zh;
      box.append(head);
      if (d.hint) {
        const h = document.createElement('div');
        h.className = 'diagTipHint';
        h.textContent = d.hint;
        box.append(h);
      }
      if (showEnglishTip && d.en && d.en !== d.zh) {
        const raw = document.createElement('div');
        raw.className = 'diagTipRaw';
        raw.textContent = d.en;
        box.append(raw);
      }
      if (d.fix) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'probFixBtn';
        btn.textContent = '修复：' + d.fix.label;
        btn.onpointerdown = (e) => e.preventDefault();
        btn.onclick = (e) => {
          e.stopPropagation();
          hideDiagTip();
          if (onQuickFix) onQuickFix(d);
          else applyFix(d.fix);
        };
        box.append(btn);
      }
      diagTip.append(box);
    }
    diagTip.hidden = false;
    const x = Math.min(Math.max(8, rawX), Math.max(8, window.innerWidth - diagTip.offsetWidth - 8));
    const y = Math.min(Math.max(8, rawY), Math.max(8, window.innerHeight - diagTip.offsetHeight - 8));
    diagTip.style.left = x + 'px';
    diagTip.style.top = y + 'px';
  }
  function applyFix(fix) {
    if (!fix || !Number.isInteger(fix.fromLine) || !Number.isInteger(fix.toLine)) return false;
    const doc = v.state.doc;
    if (fix.fromLine < 1 || fix.fromLine > doc.lines || fix.toLine < 1 || fix.toLine > doc.lines) return false;
    if (fix.id === 'include') {
      const text = doc.toString();
      const hdr = fix.insert.match(/<([^>]+)>/)?.[1];
      if (hdr && new RegExp('#\\s*include\\s*[<"]' + hdr.replace('.', '\\.') + '[>"]', 'i').test(text)) return false;
      v.dispatch({
        changes: { from: 0, to: 0, insert: fix.insert },
        userEvent: 'input.quickfix',
        scrollIntoView: true,
      });
      v.focus();
      return true;
    }
    const fLine = doc.line(fix.fromLine);
    const tLine = doc.line(fix.toLine);
    const from = Math.min(fLine.to, fLine.from + Math.max(0, (fix.fromCol || 1) - 1));
    const to = Math.min(tLine.to, tLine.from + Math.max(0, (fix.toCol || 1) - 1));
    if (fix.id === 'semi') {
      const txt = fLine.text;
      let end = 0;
      for (let i = 0; i < txt.length; ) {
        const ch = txt[i];
        if (ch === '"' || ch === "'") {
          i++;
          while (i < txt.length) {
            if (txt[i] === '\\') i += 2;
            else if (txt[i++] === ch) break;
          }
          end = i;
        } else if (ch === '/' && txt[i + 1] === '/') {
          break;
        } else if (ch === '/' && txt[i + 1] === '*') {
          const close = txt.indexOf('*/', i + 2);
          if (close < 0) break;
          i = close + 2;
        } else {
          if (!/\s/.test(ch)) end = i + 1;
          i++;
        }
      }
      if (!end || txt[end - 1] === ';') return false;
      const pos = fLine.from + end;
      v.dispatch({
        changes: { from: pos, to: pos, insert: ';' },
        selection: { anchor: pos + 1 },
        userEvent: 'input.quickfix',
        scrollIntoView: true,
      });
      v.focus();
      return true;
    }
    if (fix.id === 'halfwidth' && to > from) {
      const ch = doc.sliceString(from, to);
      if (ch.length !== 1 || ch === fix.insert) return false;
    }
    v.dispatch({
      changes: { from, to, insert: fix.insert },
      selection: { anchor: from + fix.insert.length },
      userEvent: 'input.quickfix',
      scrollIntoView: true,
    });
    v.focus();
    return true;
  }
  const diagAtCoords = (clientX, clientY) => {
    const pos = v.posAtCoords({ x: clientX, y: clientY });
    if (pos == null) return null;
    const ln = v.state.doc.lineAt(pos).number;
    const items = v.state.field(diagField).lineMap.get(ln);
    return items?.length ? items : null;
  };
  v.dom.addEventListener('mousemove', (e) => {
    if (Date.now() - lastTouch < 800) return;
    const hit = e.target?.closest?.('.dj-diag-err,.dj-diag-warn');
    if (!hit) {
      clearTimeout(diagTipTimer);
      return;
    }
    clearTimeout(diagTipTimer);
    const { clientX, clientY } = e;
    diagTipTimer = setTimeout(() => {
      const items = diagAtCoords(clientX, clientY);
      if (items) showDiagTip(items, clientX + 6, clientY + 14);
    }, 160);
  });
  v.dom.addEventListener('mouseleave', () => clearTimeout(diagTipTimer));
  v.contentDOM.addEventListener('click', (e) => {
    if (Date.now() - lastTouch >= 1000) return;
    const hit = e.target?.closest?.('.dj-diag-err,.dj-diag-warn');
    if (!hit) return;
    const items = diagAtCoords(e.clientX, e.clientY);
    if (items) showDiagTip(items, e.clientX, e.clientY + 16);
  });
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
  async function writeClip(s) {
    try {
      if (document.execCommand('copy')) return true;
    } catch { /* Try the asynchronous clipboard when available. */ }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(s);
        return true;
      }
    } catch { /* Keep the source intact if permission was denied. */ }
    toast('无法复制，请选中后使用系统复制。');
    return false;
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
      const before = v.state;
      if (!(await writeClip(selected)) || before !== v.state) return;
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
      if (!diagTip.hidden && !diagTip.contains(e.target) && !e.target.closest?.('.dj-dot,.dj-diag-err,.dj-diag-warn'))
        hideDiagTip();
    },
    true,
  );
  document.addEventListener('keydown', (e) => {
    if (!menu.hidden && e.key === 'Escape') hideMenu();
    if (!diagTip.hidden && e.key === 'Escape') hideDiagTip();
  });
  addEventListener('resize', () => {
    hideMenu();
    hideDiagTip();
  });
  addEventListener('blur', () => {
    hideMenu();
    hideDiagTip();
  });
  function show(name, src, reset = false) {
    hideMenu();
    hideDiagTip();
    if (reset) {
      states.clear();
      diagByFile.clear();
      current = '';
    }
    if (current) states.set(current, { state: v.state, y: v.scrollDOM.scrollTop, x: v.scrollDOM.scrollLeft });
    current = name;
    const prev = states.get(name);
    const saved = prev ? null : savedViews.get(name);
    const y = prev ? prev.y : saved?.[2] || 0;
    const x = prev ? prev.x : saved?.[3] || 0;
    v.setState(prev?.state || stateFor(src, saved, name));
    if (saved) savedViews.delete(name);
    if (current) v.dispatch({ effects: setDiagsEffect.of(diagByFile.get(current) || []) });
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
      diagByFile.delete(key);
      if (current === key) current = '';
    },
    rename(from, to) {
      if (current === from) current = to;
      if (states.has(from)) states.set(to, states.get(from));
      if (savedViews.has(from)) savedViews.set(to, savedViews.get(from));
      if (diagByFile.has(from)) diagByFile.set(to, diagByFile.get(from));
      states.delete(from);
      savedViews.delete(from);
      diagByFile.delete(from);
    },
    setContent(key, src) {
      if (current === key) {
        v.dispatch({
          changes: { from: 0, to: v.state.doc.length, insert: src },
          userEvent: 'input.restore',
        });
      } else {
        states.delete(key);
      }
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
    jump: (n, col = 1) => {
      const lineObj = v.state.doc.line(Math.min(Math.max(1, n), v.state.doc.lines));
      const pos = Math.min(lineObj.to, lineObj.from + Math.max(0, (col || 1) - 1));
      v.dispatch({
        selection: { anchor: pos },
        effects: EditorView.scrollIntoView(pos, { y: 'center' }),
      });
      v.focus();
    },
    setDiagnostics: (fileKey, list) => {
      if (!fileKey) return;
      diagByFile.set(fileKey, list || []);
      if (current === fileKey) {
        v.dispatch({ effects: setDiagsEffect.of(list || []) });
      }
    },
    clearDiagnostics: (prefix = '') => {
      hideDiagTip();
      if (!prefix) {
        diagByFile.clear();
        if (current) v.dispatch({ effects: setDiagsEffect.of([]) });
        return;
      }
      for (const k of [...diagByFile.keys()]) {
        if (k === prefix || k.startsWith(prefix)) diagByFile.delete(k);
      }
      if (current && (current === prefix || current.startsWith(prefix))) {
        v.dispatch({ effects: setDiagsEffect.of([]) });
      }
    },
    setShowEnglish: (flag) => {
      showEnglishTip = !!flag;
    },
    applyFix,
    type: (s) => {
      if (s === 'tab') completion.tab(v);
      else if (s === 'complete') startCompletion(v);
      else if (s === 'deleteLines') deleteLine(v);
      else v.dispatch(v.state.replaceSelection(s));
      v.focus();
    },
  };
}
