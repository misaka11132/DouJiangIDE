// SPDX-License-Identifier: GPL-3.0-or-later
import { unzipSync, zipSync, strToU8 } from 'fflate';
export const validSource = /^[\w\u3400-\u9fff][\w .\u3400-\u9fff-]{0,60}\.[ch]$/i;
export const starter =
  '#include <reg52.h>\n\nsbit LED1 = P2^0;\n\nvoid main(void)\n{\n    LED1 = 0;\n    while (1) {\n    }\n}\n';
export function fresh(name = 'C51_Project', code = starter) {
  return { name, files: { 'main.c': code }, active: 'main.c', chip: 0xf002, compat: true, gbk: false };
}
export const decode64 = (value) => Uint8Array.from(atob(value), (s) => s.charCodeAt(0));
export function base64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 16384) s += String.fromCharCode(...u8.subarray(i, i + 16384));
  return btoa(s);
}
export const utf = (s) => strToU8(s);
let gbkMap;
export function encode(text, gbk) {
  if (!gbk) return utf(text);
  // Build the reverse table only for legacy Windows projects. Never guess a
  // replacement for a character the destination encoding cannot represent.
  if (!gbkMap) {
    const d = new TextDecoder('gbk');
    const map = new Map();
    for (let a = 129; a <= 254; a++) {
      for (let b = 64; b <= 254; b++)
        if (b !== 127) {
          const c = d.decode(Uint8Array.of(a, b));
          if (c.length === 1 && c !== '\ufffd' && !map.has(c)) map.set(c, [a, b]);
        }
    }
    gbkMap = map;
  }
  const bytes = [];
  for (const c of text) {
    if (c.codePointAt(0) < 128) bytes.push(c.codePointAt(0));
    else if (gbkMap.has(c)) bytes.push(...gbkMap.get(c));
    else throw Error('GBK 不支持字符「' + c + '」，请切换为 UTF-8 导出。');
  }
  return Uint8Array.from(bytes);
}
export function decode(bytes) {
  try {
    return { s: new TextDecoder('utf-8', { fatal: true }).decode(bytes), gbk: false };
  } catch {
    return { s: new TextDecoder('gb18030', { fatal: true }).decode(bytes), gbk: true };
  }
}
function basename(s) {
  return s.split(/[\\/]/).pop();
}
function xmlProject(content) {
  if (/<!DOCTYPE|<!ENTITY/i.test(content)) throw Error('工程 XML 包含不支持的外部声明。');
  const xml = new DOMParser().parseFromString(content, 'application/xml');
  if (xml.querySelector('parsererror')) throw Error('无法解析 .uvproj 文件。');
  const target = xml.querySelector('Target');
  if (!target) throw Error('工程中没有 Target。');
  const names = [...target.querySelectorAll('File')].map((el) =>
    basename((el.querySelector('FilePath,FileName')?.textContent || '').trim()).toLowerCase(),
  );
  return { names, chip: target.querySelector('Device')?.textContent || 'C51' };
}
export function readProject(items) {
  if (items.reduce((n, f) => n + f.data.length, 0) > 2097152) throw Error('导入文件合计不能超过 2 MiB。');
  if (items.length === 1 && /\.(hex|ihx)$/i.test(items[0].name)) {
    return { hex: decode(items[0].data).s, name: items[0].name };
  }
  let title = '',
    zip = false;
  if (items.some((i) => /\.zip$/i.test(i.name))) {
    if (items.length !== 1) throw Error('每次请选择一个工程 ZIP。');
    title = items[0].name.slice(0, -4);
    zip = true;
    let bytes = 0,
      count = 0;
    const extracted = unzipSync(items[0].data, {
      filter: (f) => {
        if (!/\.(c|h|uvproj)$/i.test(f.name) || /(^|\/)(__MACOSX|\.git|node_modules)\//.test(f.name))
          return false;
        if (f.originalSize > 500000 || (bytes += f.originalSize) > 1000000 || ++count > 49)
          throw Error('压缩包中的工程过大。');
        return true;
      },
    });
    items = Object.entries(extracted).map(([name, data]) => ({ name: basename(name), data }));
  }
  const result = fresh();
  result.files = {};
  let target;
  for (const { name, data } of items) {
    if (/\.uvproj$/i.test(name)) {
      if (target) throw Error('存在多个 .uvproj，请单独打包需要的工程。');
      target = xmlProject(decode(data).s);
      title = title || name.slice(0, -7);
    }
  }
  let used = 0,
    enc = false;
  const seen = new Set();
  for (const { name, data } of items) {
    if (!/\.[ch]$/i.test(name)) continue;
    const key = name.toLowerCase();
    if (target && key.endsWith('.c') && !target.names.includes(key)) continue;
    if (seen.has(key)) throw Error('多个目录下有同名文件 ' + name + '，请先重命名。');
    if (!validSource.test(name)) throw Error('请缩短文件名或去掉特殊符号 ' + name);
    seen.add(key);
    const { s, gbk } = decode(data);
    enc ||= gbk;
    if (s.includes('\0') || s.length > 262144 || (used += s.length) > 512000)
      throw Error('源码过大或包含二进制内容。');
    result.files[name] = s.replace(/\r\n?/g, '\n');
  }
  const names = Object.keys(result.files);
  if (target) {
    const missing = target.names.filter((n) => n.endsWith('.c') && !seen.has(n));
    if (missing.length)
      throw Error('缺少 ' + missing.join('、') + '。请将 .uvproj 和源码一起打包成 ZIP 打开。');
  }
  if (!names.length) throw Error('请选择 .c、.h、工程 ZIP 或独立 HEX 文件。');
  if (names.length > 48 || names.filter((f) => /\.c$/i.test(f)).length > 16)
    throw Error('工程上限为 16 个 C 文件、48 个源文件及头文件。');
  result.name =
    (title || names[0].slice(0, -2)).replace(/[^\w\u3400-\u9fff. -]/g, '_').slice(0, 50) || 'C51_Project';
  if (!/^[\w\u3400-\u9fff]/.test(result.name)) result.name = 'C51_' + result.name.slice(0, 46);
  result.active =
    names.find((f) => /^main\.c$/i.test(f)) || names.find((f) => /\.c$/i.test(f)) || names[0];
  result.gbk = enc;
  return { project: result, device: target?.chip, whole: zip || !!target };
}
// Project export intentionally emits a clean first-target file list. No launch commands,
// absolute paths, vendor binaries or macros from an untrusted project are executed or copied.
function projectXML(p, cap) {
  const chip =
    cap === 4096 ? 'AT89C51' : cap === 8192 ? 'AT89C52' : cap === 16384 ? 'STC89C54RD+' : 'STC89C58RD+';
  const vendor = cap > 8192 ? 'STC' : 'Atmel';
  const files = Object.keys(p.files)
    .map(
      (n) =>
        '<File><FileName>' +
        n +
        '</FileName><FileType>' +
        (/\.c$/i.test(n) ? 1 : 5) +
        '</FileType><FilePath>.\\' +
        n +
        '</FilePath></File>',
    )
    .join('\n');
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n<Project><SchemaVersion>1.0</SchemaVersion><Header>C51 Project</Header>' +
    '<Targets><Target><TargetName>Target 1</TargetName><ToolsetNumber>0x0</ToolsetNumber><ToolsetName>MCS-51</ToolsetName>' +
    '<TargetOption><TargetCommonOption><Device>' +
    chip +
    '</Device><Vendor>' +
    vendor +
    '</Vendor><Cpu>IRAM (0-0x' +
    (cap === 4096 ? '7F' : 'FF') +
    ') IROM (0-0x' +
    (cap - 1).toString(16) +
    ')</Cpu>' +
    '<OutputDirectory>.\\</OutputDirectory><OutputName>main</OutputName><CreateExecutable>1</CreateExecutable><CreateHexFile>1</CreateHexFile></TargetCommonOption></TargetOption>' +
    '<Groups><Group><GroupName>Source</GroupName><Files>' +
    files +
    '</Files></Group></Groups></Target></Targets></Project>'
  );
}
export function archive(p, cap, hex) {
  const files = {};
  for (const [name, text] of Object.entries(p.files))
    files[name] = encode(text.replace(/\n/g, '\r\n'), p.gbk);
  files[p.name + '.uvproj'] = utf(projectXML(p, cap));
  if (hex) files['main.hex'] = utf(hex);
  return zipSync(files, { level: 6 });
}
export function serialBytes(s, format, suffix) {
  let arr;
  if (format === 'hex') {
    if (/[^a-f0-9\s]/i.test(s)) throw Error('HEX 只能包含数字、A 至 F 和空格。');
    const digits = s.replace(/\s+/g, '');
    if (
      !digits.length ||
      digits.length % 2 ||
      s
        .trim()
        .split(/\s+/)
        .some((t) => t.length % 2)
    )
      throw Error('每字节需两位，例如 00 01。');
    arr = Uint8Array.from(digits.match(/../g), (x) => parseInt(x, 16));
  } else arr = encode(s, format === 'gbk');
  if (!arr.length) throw Error('请输入发送内容。');
  const extra = { none: [], lf: [10], cr: [13], crlf: [13, 10] }[suffix];
  if (arr.length + extra.length > 512) throw Error('单次最多 512 字节。');
  return Uint8Array.from([...arr, ...extra]);
}
