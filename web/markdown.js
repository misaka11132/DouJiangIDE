// SPDX-License-Identifier: GPL-3.0-or-later
// Pure DOM Markdown renderer: no innerHTML, no scripts, no external fetches,
// and no access to window.djDevice.
import { SAFE_DATA_IMAGE_RE } from './files.js';

const KW_C = new Set([
  'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default', 'break', 'continue', 'return',
  'void', 'char', 'short', 'int', 'long', 'float', 'double', 'signed', 'unsigned', 'const',
  'volatile', 'static', 'extern', 'struct', 'union', 'enum', 'typedef', 'sizeof', 'goto',
  'sbit', 'sfr', 'sfr16', 'bit', 'code', 'data', 'idata', 'xdata', 'bdata', 'interrupt', 'using',
  'reentrant',
]);
const KW_JS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'switch',
  'case', 'break', 'continue', 'new', 'class', 'extends', 'import', 'export', 'from', 'async',
  'await', 'try', 'catch', 'finally', 'throw', 'true', 'false', 'null', 'undefined', 'typeof',
]);
const KW_PY = new Set([
  'def', 'class', 'return', 'if', 'elif', 'else', 'for', 'while', 'break', 'continue', 'import',
  'from', 'as', 'pass', 'try', 'except', 'finally', 'with', 'True', 'False', 'None', 'and', 'or',
  'not', 'in', 'is', 'lambda', 'yield',
]);
const KW_ASM = new Set([
  'MOV', 'MOVC', 'MOVX', 'PUSH', 'POP', 'XCH', 'XCHD', 'ADD', 'ADDC', 'SUBB', 'INC', 'DEC', 'MUL',
  'DIV', 'DA', 'ANL', 'ORL', 'XRL', 'CLR', 'CPL', 'RL', 'RLC', 'RR', 'RRC', 'SWAP', 'ACALL',
  'LCALL', 'RET', 'RETI', 'AJMP', 'LJMP', 'SJMP', 'JMP', 'JZ', 'JNZ', 'JC', 'JNC', 'JB', 'JNB',
  'JBC', 'CJNE', 'DJNZ', 'NOP', 'SETB', 'ORG', 'EQU', 'SET', 'DB', 'DW', 'DS', 'END', 'BIT',
  'DATA', 'IDATA', 'XDATA', 'CODE',
]);

function makeSpan(cls, text) {
  const s = document.createElement('span');
  if (cls) s.className = cls;
  s.textContent = text;
  return s;
}

function appendHighlighted(codeEl, lang, raw) {
  const l = String(lang || '').toLowerCase();
  const lines = raw.split('\n');
  const isC = /^(c|c51|h|cpp|cc|cxx)$/.test(l);
  const isAsm = /^(asm|a51|s|mcs51)$/.test(l);
  const isJson = /^json$/.test(l);
  const isJs = /^(js|javascript|ts|typescript)$/.test(l);
  const isPy = /^(py|python)$/.test(l);
  const isSh = /^(sh|bash|zsh|shell)$/.test(l);
  const kws = isC ? KW_C : isJs ? KW_JS : isPy ? KW_PY : isAsm ? KW_ASM : null;

  const tokenRe = isAsm
    ? /(;.*$|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:0x[0-9a-f]+|[0-9][0-9a-f]*h|[01]+b|\d+)\b|\b[A-Za-z_]\w*\b)/gi
    : isJson
      ? /("(?:[^"\\]|\\.)*"(?=\s*:)|"(?:[^"\\]|\\.)*"|\b(?:true|false|null)\b|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/g
      : isPy || isSh
        ? /(#.*$|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/g
        : /(\/\/.*$|\/\*[\s\S]*?\*\/|^[ \t]*#\s*\w+|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:0x[0-9a-f]+|\d+(?:\.\d+)?)\b|\b[A-Za-z_]\w*\b)/g;

  for (let i = 0; i < lines.length; i++) {
    if (i > 0) codeEl.append('\n');
    const line = lines[i];
    if (!kws && !isJson && !isSh) {
      codeEl.append(line);
      continue;
    }
    tokenRe.lastIndex = 0;
    let last = 0,
      m;
    while ((m = tokenRe.exec(line)) !== null) {
      if (m.index > last) codeEl.append(line.slice(last, m.index));
      const tok = m[0];
      last = m.index + tok.length;
      if (
        (isAsm && tok.startsWith(';')) ||
        ((isPy || isSh) && tok.startsWith('#')) ||
        ((isC || isJs) && (tok.startsWith('//') || tok.startsWith('/*')))
      ) {
        codeEl.append(makeSpan('tok-com', tok));
      } else if (isC && /^\s*#/.test(tok)) {
        codeEl.append(makeSpan('tok-meta', tok));
      } else if (isJson && tok.startsWith('"') && /^\s*:/.test(line.slice(last))) {
        codeEl.append(makeSpan('tok-meta', tok));
      } else if (tok.startsWith('"') || tok.startsWith("'")) {
        codeEl.append(makeSpan('tok-str', tok));
      } else if (/^-?(?:0x[0-9a-f]+|[0-9][0-9a-f]*h|[01]+b|\d)/i.test(tok)) {
        codeEl.append(makeSpan('tok-num', tok));
      } else if (isJson && /^(true|false|null)$/.test(tok)) {
        codeEl.append(makeSpan('tok-kw', tok));
      } else if (kws && (isAsm ? kws.has(tok.toUpperCase()) : kws.has(tok))) {
        codeEl.append(makeSpan('tok-kw', tok));
      } else if ((isC || isJs || isPy) && /^\s*\(/.test(line.slice(last))) {
        codeEl.append(makeSpan('tok-fn', tok));
      } else {
        codeEl.append(tok);
      }
    }
    if (last < line.length) codeEl.append(line.slice(last));
  }
}

export function resolveRelativePath(baseFile, rawRef) {
  if (typeof rawRef !== 'string') return { error: '路径无效' };
  const ref = rawRef.trim();
  if (!ref || /[\x00-\x1f\x7f\\]/.test(ref)) return { error: '已阻止不安全路径' };
  if (/^(?:javascript|vbscript|data|file|blob):/i.test(ref)) return { error: '已阻止不安全协议' };
  if (/^(?:https?:)?\/\//i.test(ref)) return { external: ref };
  const clean = ref.split('#')[0].split('?')[0];
  if (!clean) return { anchor: ref };
  if (clean.startsWith('/') || /^[A-Za-z]:/.test(clean)) return { error: '已阻止绝对路径' };
  let decoded = clean;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    return { error: '路径编码无效' };
  }
  if (/[\x00-\x1f\x7f\\]/.test(decoded)) return { error: '已阻止不安全路径' };
  const baseParts = String(baseFile || '').split('/').slice(0, -1).filter(Boolean);
  for (const part of decoded.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!baseParts.length) return { error: '已阻止越界路径' };
      baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  if (!baseParts.length) return { error: '路径为空' };
  return { path: baseParts.join('/') };
}

function copyText(text, btn) {
  const done = () => {
    const prev = btn.textContent;
    btn.textContent = '已复制';
    btn.classList.add('copied');
    setTimeout(() => {
      btn.textContent = prev;
      btn.classList.remove('copied');
    }, 1400);
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard
      .writeText(text)
      .then(done)
      .catch(() => fallbackCopy(text, done));
  } else {
    fallbackCopy(text, done);
  }
}

function fallbackCopy(text, onDone) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    onDone();
  } catch {}
}

function renderInline(parent, text, ctx) {
  let i = 0;
  while (i < text.length) {
    // Inline code
    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i + 1) {
        const c = document.createElement('code');
        c.textContent = text.slice(i + 1, end);
        parent.append(c);
        i = end + 1;
        continue;
      }
    }
    // Image ![alt](src)
    if (text[i] === '!' && text[i + 1] === '[') {
      const m = text.slice(i).match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/);
      if (m) {
        const [full, alt, src, title] = m;
        const resolved = resolveRelativePath(ctx.file, src);
        if (resolved.path && ctx.assets) {
          const hitKey = Object.keys(ctx.assets).find((k) => k.toLowerCase() === resolved.path.toLowerCase());
          const url = hitKey ? ctx.assets[hitKey] : '';
          if (url && SAFE_DATA_IMAGE_RE.test(url)) {
            const img = document.createElement('img');
            img.src = url;
            img.alt = alt;
            if (title) img.title = title;
            img.loading = 'lazy';
            parent.append(img);
          } else {
            parent.append(makeSpan('mdImgMiss', '图片未找到：' + (alt || src)));
          }
        } else if (resolved.external) {
          parent.append(makeSpan('mdImgMiss', '离线模式不加载外部图片：' + (alt || src)));
        } else {
          parent.append(makeSpan('mdImgMiss', (resolved.error || '无法显示图片') + '：' + (alt || src)));
        }
        i += full.length;
        continue;
      }
    }
    // Link [text](href)
    if (text[i] === '[') {
      const m = text.slice(i).match(/^\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/);
      if (m) {
        const [full, label, href, title] = m;
        const resolved = resolveRelativePath(ctx.file, href);
        if (resolved.error) {
          parent.append(makeSpan('mdBlocked', label));
        } else if (resolved.external && /^https?:\/\//i.test(resolved.external)) {
          const a = document.createElement('a');
          a.href = resolved.external;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          if (title) a.title = title;
          renderInline(a, label, ctx);
          parent.append(a);
        } else if (resolved.path && ctx.onOpenLink) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'mdFileLink';
          b.title = resolved.path;
          renderInline(b, label, ctx);
          b.onclick = () => ctx.onOpenLink(resolved.path);
          parent.append(b);
        } else if (resolved.anchor) {
          const s = makeSpan('mdAnchor', label);
          parent.append(s);
        } else {
          parent.append(makeSpan('mdBlocked', label));
        }
        i += full.length;
        continue;
      }
    }
    // Bold **...** or __...__
    if ((text.startsWith('**', i) || text.startsWith('__', i))) {
      const mark = text.slice(i, i + 2);
      const end = text.indexOf(mark, i + 2);
      if (end > i + 2) {
        const strong = document.createElement('strong');
        renderInline(strong, text.slice(i + 2, end), ctx);
        parent.append(strong);
        i = end + 2;
        continue;
      }
    }
    // Strikethrough ~~...~~
    if (text.startsWith('~~', i)) {
      const end = text.indexOf('~~', i + 2);
      if (end > i + 2) {
        const del = document.createElement('del');
        renderInline(del, text.slice(i + 2, end), ctx);
        parent.append(del);
        i = end + 2;
        continue;
      }
    }
    // Italic *...*
    if (text[i] === '*' && text[i + 1] !== ' ') {
      const end = text.indexOf('*', i + 1);
      if (end > i + 1) {
        const em = document.createElement('em');
        renderInline(em, text.slice(i + 1, end), ctx);
        parent.append(em);
        i = end + 1;
        continue;
      }
    }
    // Plain chunk up to next special marker (raw HTML stays literal text!)
    let next = i + 1;
    while (
      next < text.length &&
      text[next] !== '`' &&
      text[next] !== '!' &&
      text[next] !== '[' &&
      text[next] !== '*' &&
      text[next] !== '_' &&
      text[next] !== '~'
    ) {
      next++;
    }
    parent.append(text.slice(i, next));
    i = next;
  }
}

function splitTableRow(line) {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

function parseTableAlign(line) {
  const cells = splitTableRow(line);
  if (!cells.length) return null;
  const aligns = [];
  for (const c of cells) {
    if (!/^:?-{3,}:?$/.test(c)) return null;
    aligns.push(c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left');
  }
  return aligns;
}

export function renderMarkdown(container, source, ctx = {}) {
  container.replaceChildren();
  const root = document.createElement('div');
  root.className = 'mdBody';
  const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    // Fenced code block
    const fence = line.match(/^```([^\s`]*)\s*$/);
    if (fence) {
      const lang = fence[1] || '';
      const buf = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        buf.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const wrap = document.createElement('div');
      wrap.className = 'mdCode';
      const head = document.createElement('div');
      head.className = 'mdCodeHead';
      head.append(makeSpan('mdLang', lang || 'text'));
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'mdCopy';
      copyBtn.textContent = '复制';
      const rawCode = buf.join('\n');
      copyBtn.onclick = () => copyText(rawCode, copyBtn);
      head.append(copyBtn);
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      appendHighlighted(code, lang, rawCode);
      pre.append(code);
      wrap.append(head, pre);
      root.append(wrap);
      continue;
    }
    // Heading
    const h = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (h) {
      const el = document.createElement('h' + h[1].length);
      renderInline(el, h[2], ctx);
      root.append(el);
      i++;
      continue;
    }
    // Horizontal rule
    if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) {
      root.append(document.createElement('hr'));
      i++;
      continue;
    }
    // GFM Table
    if (line.includes('|') && i + 1 < lines.length) {
      const aligns = parseTableAlign(lines[i + 1]);
      if (aligns) {
        const headers = splitTableRow(line);
        const tableWrap = document.createElement('div');
        tableWrap.className = 'mdTableWrap';
        const table = document.createElement('table');
        const thead = document.createElement('thead');
        const htr = document.createElement('tr');
        for (let c = 0; c < aligns.length; c++) {
          const th = document.createElement('th');
          th.style.textAlign = aligns[c];
          renderInline(th, headers[c] ?? '', ctx);
          htr.append(th);
        }
        thead.append(htr);
        table.append(thead);
        const tbody = document.createElement('tbody');
        i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          const cols = splitTableRow(lines[i]);
          const tr = document.createElement('tr');
          for (let c = 0; c < aligns.length; c++) {
            const td = document.createElement('td');
            td.style.textAlign = aligns[c];
            renderInline(td, cols[c] ?? '', ctx);
            tr.append(td);
          }
          tbody.append(tr);
          i++;
        }
        table.append(tbody);
        tableWrap.append(table);
        root.append(tableWrap);
        continue;
      }
    }
    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const bqLines = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        bqLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      const bq = document.createElement('blockquote');
      renderMarkdown(bq, bqLines.join('\n'), ctx);
      root.append(bq);
      continue;
    }
    // Lists
    const ulMatch = line.match(/^\s*[-*+]\s+(.*)$/);
    const olMatch = line.match(/^\s*\d+\.\s+(.*)$/);
    if (ulMatch || olMatch) {
      const isOl = !!olMatch;
      const list = document.createElement(isOl ? 'ol' : 'ul');
      const itemRe = isOl ? /^\s*\d+\.\s+(.*)$/ : /^\s*[-*+]\s+(.*)$/;
      while (i < lines.length) {
        const m = lines[i].match(itemRe);
        if (!m) break;
        const li = document.createElement('li');
        const task = !isOl && m[1].match(/^\[( |x|X)\]\s+(.*)$/);
        if (task) {
          li.className = 'mdTask';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = task[1].toLowerCase() === 'x';
          cb.disabled = true;
          li.append(cb);
          renderInline(li, task[2], ctx);
        } else {
          renderInline(li, m[1], ctx);
        }
        list.append(li);
        i++;
      }
      root.append(list);
      continue;
    }
    // Paragraph
    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i]) &&
      !/^#{1,6}\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i]) &&
      !/^\s*(?:[-*_]\s*){3,}$/.test(lines[i])
    ) {
      if (lines[i].includes('|') && i + 1 < lines.length && parseTableAlign(lines[i + 1])) break;
      pLines.push(lines[i]);
      i++;
    }
    const p = document.createElement('p');
    for (let k = 0; k < pLines.length; k++) {
      if (k > 0) p.append(document.createElement('br'));
      renderInline(p, pLines[k], ctx);
    }
    root.append(p);
  }
  container.append(root);
}
