// SPDX-License-Identifier: GPL-3.0-or-later
import { EditorState } from '@codemirror/state';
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
  indentMore,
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
  completeFromList,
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
const names =
  'sbit sfr sfr16 bit code data xdata idata interrupt using reentrant unsigned char int void return while for if else switch break P0 P1 P2 P3 IE IP SP SBUF SCON TCON TMOD PCON T2CON TL0 TH0 TL1 TH1 TF0 TF1 TR0 TR1 EA ET0 ET1 ES RI TI IT0 IT1 EX0 EX1 SM0 SM1 REN ACC PSW _nop_ _crol_ _cror_'.split(
    ' ',
  );
const completion = completeFromList(
  names.map((label, i) => ({ label, type: i < 22 ? 'keyword' : 'variable' })),
);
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
export function startEditor(parent, changed, position) {
  let states = new Map(),
    current = '';
  function cursor(state) {
    const sel = state.selection.main;
    const line = state.doc.lineAt(sel.head);
    position(line.number, sel.head - line.from + 1);
  }
  function stateFor(text) {
    return EditorState.create({
      doc: text,
      extensions: [
        EditorState.phrases.of(phrases),
        history(),
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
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
          override: [
            (ctx) => {
              const s = ctx.matchBefore(/\w*/);
              return !ctx.explicit && (!s || s.text.length < 2) ? null : completion(ctx);
            },
          ],
          maxRenderedOptions: 10,
        }),
        keymap.of([
          ...closeBracketsKeymap,
          ...completionKeymap,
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
  function show(name, src, reset = false) {
    if (reset) {
      states.clear();
      current = '';
    }
    if (current) states.set(current, { state: v.state, y: v.scrollDOM.scrollTop, x: v.scrollDOM.scrollLeft });
    current = name;
    const prev = states.get(name);
    v.setState(prev?.state || stateFor(src));
    v.scrollDOM.scrollTop = prev?.y || 0;
    v.scrollDOM.scrollLeft = prev?.x || 0;
    cursor(v.state);
  }
  return {
    show,
    forget(key) {
      states.delete(key);
      if (current === key) current = '';
    },
    rename(from, to) {
      if (current === from) current = to;
      if (states.has(from)) states.set(to, states.get(from));
      states.delete(from);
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
    search: () => {
      openSearchPanel(v);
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
      if (s === 'tab') indentMore(v);
      else v.dispatch(v.state.replaceSelection(s));
      v.focus();
    },
  };
}
