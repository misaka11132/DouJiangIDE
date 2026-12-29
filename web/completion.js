// SPDX-License-Identifier: GPL-3.0-or-later
import {
  CompletionContext,
  acceptCompletion,
  closeCompletion,
  nextSnippetField,
  pickedCompletion,
  snippetCompletion,
} from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import { indentMore } from '@codemirror/commands';
const words = (s, type) => s.split(' ').map((label) => ({ label, type }));
const basics = [
  ...words(
    'sbit sfr sfr16 bit code data xdata idata bdata interrupt using reentrant unsigned char int void return else switch case break continue static const volatile signed long float enum typedef struct sizeof default define include do',
    'keyword',
  ),
  ...words(
    'P0 P1 P2 P3 IE IP SP SBUF SCON TCON TMOD PCON T2CON TL0 TH0 TL1 TH1 TF0 TF1 TR0 TR1 EA ET0 ET1 ES RI TI IT0 IT1 EX0 EX1 SM0 SM1 REN ACC PSW DPTR TH2 TL2 RCAP2H RCAP2L ET2 TR2 RXD TXD CY OV',
    'variable',
  ),
  ...['P0', 'P1', 'P2', 'P3'].flatMap((p) =>
    Array.from({ length: 8 }, (_, i) => ({ label: p + '_' + i, type: 'variable' })),
  ),
];
const blocks = [
  ['while', 'while (#{1:1}) {\n\t#{0}\n}', '循环'],
  ['if', 'if (#{1:条件}) {\n\t#{0}\n}', '条件'],
  ['for', 'for (#{1:i} = 0; #{1:i} < #{2:8}; ++#{1:i}) {\n\t#{0}\n}', '循环 · 先声明 i'],
  ['ifelse', 'if (#{1:条件}) {\n\t#{2}\n} else {\n\t#{0}\n}', '条件分支'],
  ['main', 'void main(void)\n{\n\twhile (1) {\n\t\t#{0}\n\t}\n}', '入口函数'],
  ['func', 'void #{1:name}(#{2:void})\n{\n\t#{0}\n}', '新建函数'],
  ['_nop_', '_nop_();#{0}', 'intrins.h'],
  ['_crol_', '_crol_(#{1:value}, #{2:1})#{0}', 'intrins.h'],
  ['_cror_', '_cror_(#{1:value}, #{2:1})#{0}', 'intrins.h'],
].map(([label, body, detail]) => snippetCompletion(body, { label, detail, type: 'snippet', boost: 6 }));
const delays = [
  ['delay_10us', '50000', '    while (n != 0) {\n        --n;\n    }'],
  [
    'delay_ms',
    '500',
    '    volatile unsigned int i;\n    while (n != 0) {\n        --n;\n        for (i = 0; i < 100; ++i) {\n        }\n    }',
  ],
];
// Keep source offsets while ignoring strings, preprocessor definitions and comments.
function masked(src) {
  return src.replace(/\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?/g, (x) =>
    x.replace(/[^\n]/g, ' '),
  );
}
function indexSource(src, file) {
  const clean = masked(src),
    symbols = [];
  for (const m of clean.matchAll(/^[ \t]*#[ \t]*define[ \t]+([a-zA-Z_]\w*)/gm))
    symbols.push({ label: m[1], type: 'constant', detail: file });
  const code = clean.replace(/^[ \t]*#[^\n]*/gm, (x) => ' '.repeat(x.length));
  // Recognise normal C prototypes and C51 interrupt declarations. No macro expansion.
  for (const m of code.matchAll(
    /^[ \t]*((?:(?:static|extern|inline|const|signed|unsigned|long|short|volatile|__bit|__xdata|xdata|code)[ \t]+){0,5}[A-Za-z_]\w*)[ \t*]+([A-Za-z_]\w*)\s*\(([^(){};]{0,260})\)\s*(?:(?:interrupt|using)\s+\w+\s*|reentrant\s*){0,2}([;{])/gm,
  )) {
    const [, ret, label, raw] = m;
    if (/^(?:if|return|while|switch|else|for|case|do|goto)\b/.test(ret)) continue;
    const args = raw.trim().replace(/\s+/g, ' ');
    symbols.push({
      label,
      type: 'function',
      pos: m.index,
      signature: ret + ' ' + label + '(' + args + ')',
      args,
      detail: '(' + args + ') · ' + file,
      definition: m[4] === '{',
      hidden: /\bstatic\b/.test(ret),
    });
  }
  for (const m of code.matchAll(
    /\b(?:sbit|sfr16?|bit|int|char|long|short|float|double|unsigned|u8|u16|u32|uint(?:8|16|32)_t|__bit)\s+(?:(?:code|data|xdata|idata|int|char|volatile|const)\s+){0,3}\**([A-Za-z_]\w*)\s*(?=[=;,\[])/g,
  ))
    symbols.push({ label: m[1], type: 'variable', detail: file });
  return { symbols, code };
}
function funcOption(sym, suffix, own, inside, bare) {
  if (/^\s*\(/.test(suffix) || !inside) return { ...sym, boost: own ? 62 : 42 };
  const args = !sym.args || sym.args === 'void' ? [] : sym.args.split(',');
  const argText = args
    .map((part, i) => {
      const name = part.match(/([A-Za-z_]\w*)\s*(?:\[\d*\])?\s*$/)?.[1];
      if (i === 0 && args.length === 1 && (sym.label === 'delay_10us' || sym.label === 'delay_ms'))
        return sym.label === 'delay_10us' ? '#{1:50000}' : '#{1:500}';
      const val =
        !name || /^(char|int|short|long|float|double|unsigned|bit|u8|u16|u32|void)$/.test(name) ? '0' : name;
      return '#{' + (i + 1) + ':' + val + '}';
    })
    .join(', ');
  return snippetCompletion(sym.label + '(' + argText + ')' + (bare && !suffix.trim() ? ';' : '') + '#{0}', {
    ...sym,
    boost: own ? 62 : 42,
  });
}
function makeDelay(label, value, body, start, inside, suffix) {
  const definition =
    '// 软件延时为近似值，请按晶振、时钟模式和编译结果校准。\nstatic void ' +
    label +
    '(volatile unsigned int n)\n{\n' +
    body +
    '\n}\n\n';
  return {
    label,
    type: 'snippet',
    detail: inside ? '插入调用与延时函数 · 估算' : '延时函数 · 估算',
    boost: label === 'delay_10us' ? 12 : 10,
    apply(view, item, from, to) {
      // One transaction so undo never leaves an orphan helper or a broken call.
      const call = label + '(' + value + ')' + (/^\s*;/.test(suffix) ? '' : ';');
      const changes = inside
        ? [
            { from: start, insert: definition },
            { from, to, insert: call },
          ]
        : [{ from, to, insert: definition }];
      const anchor = inside ? from + definition.length + label.length + 1 : from + definition.length;
      view.dispatch({
        changes,
        selection: { anchor, head: anchor + (inside ? value.length : 0) },
        scrollIntoView: true,
        userEvent: 'input.complete',
        annotations: pickedCompletion.of(item),
      });
    },
  };
}
// An extension can be provided at build time. By default no provider, model,
// network request or access to unrelated files exists.
export function createCompletions(getProject, provider = null) {
  const cached = new Map();
  function local(ctx) {
    const lineBefore = ctx.state.sliceDoc(ctx.state.doc.lineAt(ctx.pos).from, ctx.pos);
    const include = lineBefore.match(/^\s*#\s*include\s*([<"])([\w./\u3400-\u9fff -]*)$/);
    if (include) {
      const { files, active } = getProject();
      const dir = active.slice(0, active.lastIndexOf('/') + 1);
      const headers = Object.keys(files)
        .filter((k) => k !== active && /\.h$/i.test(k))
        .map((k) => (dir && k.startsWith(dir) ? k.slice(dir.length) : k));
      const system = [
        'reg52.h',
        'reg51.h',
        'intrins.h',
        'absacc.h',
        '8051.h',
        '8052.h',
        'stdint.h',
        'stdio.h',
        'string.h',
        'math.h',
        'stdlib.h',
      ];
      const end = include[1] === '<' ? '>' : '"';
      const close = ctx.state.sliceDoc(ctx.pos, ctx.pos + 1) === end ? '' : end;
      const options = [...new Set([...headers, ...system])]
        .filter((k) => k.toLowerCase().startsWith(include[2].toLowerCase()))
        .map((label) => ({
          label,
          type: 'namespace',
          apply: label + close,
          detail: headers.includes(label) ? '工程头文件' : '内置头文件',
        }));
      return options.length ? { from: ctx.pos - include[2].length, options, filter: false } : null;
    }
    const m = ctx.matchBefore(/[A-Za-z_]\w*$/);
    if (!ctx.explicit && (!m || m.text.length < 2)) return null;
    const { state, pos } = ctx,
      from = m?.from ?? pos;
    if (!state.selection.main.empty || state.selection.ranges.length !== 1) return null;
    const node = syntaxTree(state).resolveInner(pos, -1);
    if (/Comment|String|CharLiteral/.test(node.name)) return null;
    const project = getProject(),
      file = project.active;
    const line = state.doc.lineAt(pos);
    const prefix = state.sliceDoc(line.from, from),
      suffix = state.sliceDoc(pos, line.to);
    if (/^\s*#\s*include\s*[<"]/.test(prefix)) return null;
    const scopeId = (project.name || '') + ':';
    const list = [file, ...Object.keys(project.files).filter((f) => f !== file)];
    for (const [cacheKey] of cached)
      if (!cacheKey.startsWith(scopeId) || !Object.hasOwn(project.files, cacheKey.slice(scopeId.length)))
        cached.delete(cacheKey);
    const seen = new Map();
    let current;
    for (const key of list) {
      const source = key === file ? state.doc.toString() : project.files[key];
      if (source == null) continue;
      const cacheKey = scopeId + key;
      let idx = cached.get(cacheKey);
      if (!idx || source !== idx.text) {
        idx = { ...indexSource(source, key), text: source };
        cached.set(cacheKey, idx);
      }
      if (key === file) current = idx;
      for (const sym of idx.symbols) {
        if (key !== file && sym.hidden) continue;
        if (!seen.has(sym.label)) seen.set(sym.label, { sym, own: key === file });
      }
    }
    if (!current) return null;
    // Locate the containing top-level function; never insert a helper in a block.
    let depth = 0,
      top = -1;
    for (let i = 0; i < from; i++) {
      const c = current.code[i];
      if (c === '{' && depth++ === 0) top = i;
      if (c === '}') depth = Math.max(0, depth - 1);
    }
    const inside = depth > 0,
      bare = !prefix.trim();
    const fn =
      inside &&
      current.symbols.find((s) => s.definition && s.pos < top && current.code.indexOf('{', s.pos) === top);
    const options = [];
    for (const { sym, own } of seen.values()) {
      if (sym.label === 'main') continue;
      options.push(
        sym.type === 'function'
          ? funcOption(sym, suffix, own, inside, bare)
          : { ...sym, boost: own ? 32 : 22 },
      );
    }
    if (bare && (!inside || fn) && !/^\s*\(/.test(suffix) && /\.c$/i.test(file)) {
      for (const [name, arg, body] of delays)
        if (!seen.has(name)) options.push(makeDelay(name, arg, body, fn?.pos, inside, suffix));
    }
    for (const b of blocks) {
      if (seen.has(b.label) || (inside && ['main', 'func'].includes(b.label))) continue;
      options.push(b);
    }
    for (const b of basics) if (!seen.has(b.label)) options.push(b);
    const word = (m?.text || '').toLowerCase();
    const matches = options.filter((o) => o.label.toLowerCase().startsWith(word));
    matches.sort(
      (a, b) =>
        Number(b.label.toLowerCase() === word) - Number(a.label.toLowerCase() === word) ||
        (b.boost || 0) - (a.boost || 0),
    );
    return matches.length ? { from, options: matches.slice(0, 160), filter: false } : null;
  }
  const sources = [local];
  if (provider)
    sources.push(async (ctx) => {
      if (!ctx.explicit) return null;
      const ctrl = new AbortController();
      ctx.addEventListener('abort', () => ctrl.abort(), { onDocChange: true });
      try {
        const prefix = ctx.state.sliceDoc(Math.max(0, ctx.pos - 2048), ctx.pos);
        const suffix = ctx.state.sliceDoc(ctx.pos, ctx.pos + 768);
        const s = await provider({ prefix, suffix, signal: ctrl.signal });
        if (!ctrl.signal.aborted && typeof s === 'string' && s.length && s.length <= 4096)
          return {
            from: ctx.pos,
            options: [{ label: '补全剩余代码', detail: s.slice(0, 48), apply: s }],
            filter: false,
          };
      } catch {
        /* Provider failures leave local completions available. */
      }
      return null;
    });
  function tab(view) {
    if (view.composing) return false;
    if (acceptCompletion(view) || nextSnippetField(view)) return true;
    const s = view.state,
      sel = s.selection.main;
    if (sel.empty) {
      const result = local(new CompletionContext(s, sel.head, false, view));
      if (result) {
        const option = result.options[0];
        closeCompletion(view);
        if (typeof option.apply === 'function') option.apply(view, option, result.from, sel.head);
        else {
          const insert = option.apply || option.label;
          view.dispatch({
            changes: { from: result.from, to: sel.head, insert },
            selection: { anchor: result.from + insert.length },
            userEvent: 'input.complete',
            annotations: pickedCompletion.of(option),
          });
        }
        return true;
      }
    }
    return indentMore(view);
  }
  return { sources, tab };
}
