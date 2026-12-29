// SPDX-License-Identifier: GPL-3.0-or-later
import { unzipSync, zipSync, strToU8 } from 'fflate';
export const SOURCE_EXT_RE = /\.[ch]$/i;
export const TEXT_EXT_RE = /\.(c|h|md|txt|json|asm)$/i;
export const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp)$/i;
export const IMPORT_EXT_RE = /\.(c|h|md|txt|json|asm|uvproj|png|jpe?g|gif|webp|bmp)$/i;
export const validSource = /^[\w\u3400-\u9fff()+（）][\w .\u3400-\u9fff()+（）-]{0,60}\.(c|h|md|txt|json|asm)$/i;
export const validAsset = /^[\w\u3400-\u9fff()+（）][\w .\u3400-\u9fff()+（）-]{0,60}\.(png|jpe?g|gif|webp|bmp)$/i;
const IMAGE_MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
};
export const fileExt = (n) => {
  const s = basename(String(n || ''));
  const i = s.lastIndexOf('.');
  return i > 0 ? s.slice(i + 1).toLowerCase() : '';
};
export const isSourceFile = (n) => SOURCE_EXT_RE.test(String(n || ''));
export const isMarkdownFile = (n) => /\.md$/i.test(String(n || ''));
export const isTextFile = (n) => TEXT_EXT_RE.test(String(n || ''));
export const isImageFile = (n) => IMAGE_EXT_RE.test(String(n || ''));
export const imageMime = (n) => IMAGE_MIME[fileExt(n)] || '';
export const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|gif|webp|bmp);base64,[A-Za-z0-9+/=]+$/;
export const MAX_ASSET_BYTES = 262144;
export const MAX_ASSETS_TOTAL = 524288;
export function compileFiles(files) {
  const out = {};
  for (const [k, v] of Object.entries(files || {})) if (isSourceFile(k)) out[k] = v;
  return out;
}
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
  const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  try {
    return { s: new TextDecoder('utf-8', { fatal: true }).decode(bytes), gbk: false, bom };
  } catch {
    try {
      return { s: new TextDecoder('gb18030', { fatal: true }).decode(bytes), gbk: true, bom: false };
    } catch {
      throw Error('无法按 UTF-8 或 GBK 解码文件，可能已损坏或包含无效字节。');
    }
  }
}
export function safeAssetPath(n) {
  if (typeof n !== 'string' || n.length > 240 || !validAsset.test(basename(n))) return false;
  const path = n.split('/');
  return path.length <= 13 && path.slice(0, -1).every((x) => validSegment.test(x) && !/[. ]$/.test(x));
}
export function safeAssets(assets) {
  if (!assets || typeof assets !== 'object') return undefined;
  const out = {};
  let total = 0;
  for (const [k, v] of Object.entries(assets)) {
    if (!safeAssetPath(k) || typeof v !== 'string' || !SAFE_DATA_IMAGE_RE.test(v)) continue;
    const est = Math.floor((v.length - v.indexOf(',') - 1) * 0.75);
    if (est <= 0 || est > MAX_ASSET_BYTES || (total += est) > MAX_ASSETS_TOTAL) continue;
    out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}
export function isSafeFileEncoding(enc) {
  return enc === 'utf-8' || enc === 'gbk';
}
export function fileGbk(folder, name, fallbackGbk = false) {
  const enc = folder?.encodings?.[name];
  if (enc === 'gbk') return true;
  if (enc === 'utf-8') return false;
  return fallbackGbk;
}
export function basename(s) {
  return s.split(/[\\/]/).pop();
}
const directory = (s) => (s.includes('/') ? s.slice(0, s.lastIndexOf('/')) : '');
export const validFolder = /^[\w\u3400-\u9fff][\w .\u3400-\u9fff-]{0,50}$/;
export const validSegment = /^[\w\u3400-\u9fff()+（）][\w .\u3400-\u9fff()+（）-]{0,69}$/;
export function validDirPath(n) {
  if (typeof n !== 'string' || !n || n.length > 200) return false;
  const parts = n.split('/');
  return parts.length <= 12 && parts.every((x) => validSegment.test(x) && !/[. ]$/.test(x));
}
export function validPath(n) {
  if (typeof n !== 'string' || n.length > 240 || !validSource.test(basename(n))) return false;
  const path = n.split('/');
  return path.length <= 13 && path.slice(0, -1).every((x) => validSegment.test(x) && !/[. ]$/.test(x));
}
export function safeTitle(s) {
  const title = s
    .replace(/[^\w\u3400-\u9fff. -]/g, '_')
    .slice(0, 50)
    .trim()
    .replace(/[ .]+$/, '');
  if (!title) return 'C51_Project';
  return /^[\w\u3400-\u9fff]/.test(title) ? title : 'C51_' + title.slice(0, 46);
}
export function uniqueName(name, folders) {
  const occupied = new Set(folders.map((x) => x.name.toLowerCase()));
  const base = safeTitle(name);
  let next = base,
    i = 2;
  while (occupied.has(next.toLowerCase())) next = base.slice(0, 45) + '_' + i++;
  return next;
}
export const MAX_IMPORT_FILES = 384;
export const MAX_SPACE_FILES = 384;
export const MAX_SPACE_FOLDERS = 48;
export function checkCompileScope(files) {
  const names = Object.keys(files).filter((f) => isSourceFile(f));
  const cFiles = names.filter((f) => /\.c$/i.test(f));
  if (!cFiles.length || cFiles.length > 16 || names.length > 48)
    throw Error('当前编译范围需包含 1 至 16 个 C 文件，连同头文件最多 48 个。请缩小或指定单个项目目录。');
}
export function checkFolder(files, multi = false) {
  const names = Object.keys(files);
  const srcNames = names.filter((f) => isSourceFile(f));
  const maxFiles = multi ? MAX_SPACE_FILES : 64;
  const maxSrc = multi ? MAX_SPACE_FILES : 48;
  const maxC = multi ? MAX_SPACE_FILES : 16;
  if (!names.length || names.length > maxFiles || srcNames.length > maxSrc || srcNames.filter((f) => /\.c$/i.test(f)).length > maxC)
    throw Error(
      multi
        ? '单个工作区目录最多 ' + MAX_SPACE_FILES + ' 个文件。请拆分目录或仅导入所需源码。'
        : '每个编译目录最多 16 个 C 文件，连同头文件最多 48 个。',
    );
  if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) throw Error('同一目录已有同名文件。');
  if (names.some((n) => !validPath(n) || typeof files[n] !== 'string'))
    throw Error('路径或文件名无效，请使用简短的 .c、.h、.md、.txt、.json 或 .asm 文件名。');
  const keys = new Set(names.map((n) => n.toLowerCase()));
  for (let name of names) {
    while ((name = directory(name))) if (keys.has(name.toLowerCase())) throw Error('文件与子目录重名。');
  }
}
export function checkSpace(folders) {
  if (
    folders.length > MAX_SPACE_FOLDERS ||
    folders.reduce((s, p) => s + Object.keys(p.files).length, 0) > MAX_SPACE_FILES ||
    JSON.stringify(folders).length > 1220000
  )
    throw Error(
      '工作区最多 ' +
        MAX_SPACE_FOLDERS +
        ' 个文件夹、' +
        MAX_SPACE_FILES +
        ' 个文件和约 120 万字符。请先备份并移除不需要的目录。',
    );
}
function xmlProject(content) {
  if (/<!DOCTYPE|<!ENTITY/i.test(content)) throw Error('工程 XML 包含不支持的外部声明。');
  const xml = new DOMParser().parseFromString(content, 'application/xml');
  if (xml.querySelector('parsererror')) throw Error('无法解析 .uvproj 文件。');
  const target = xml.querySelector('Target');
  if (!target) throw Error('工程中没有 Target。');
  const names = [...target.querySelectorAll('File')].map((el) =>
    (el.querySelector('FilePath')?.textContent || el.querySelector('FileName')?.textContent || '')
      .trim()
      .replace(/\\/g, '/')
      .replace(/^(\.\/)+/, '')
      .toLowerCase(),
  );
  return { names, chip: target.querySelector('Device')?.textContent || 'C51' };
}
function readGroup(items, title, whole, folder, multi = false) {
  const configs = items.filter((f) => /\.uvproj$/i.test(f.name));
  // Folder mode is a source import. It does not silently discard .c files
  // excluded from a Keil target. ZIP imports still honour a single manifest.
  if (!folder && !multi && configs.length > 1)
    throw Error('一个目录中有多个 .uvproj，请直接添加源码文件夹。');
  const manifest = !folder && !multi && configs[0];
  const target = manifest && xmlProject(decode(manifest.data).s);
  const sources = items.filter((f) => isTextFile(f.name));
  const images = items.filter((f) => isImageFile(f.name));
  const wanted = new Set();
  if (target) {
    for (const n of target.names.filter((n) => n.endsWith('.c'))) {
      const path = directory(manifest.name);
      const hit = sources.find((f) => f.name.toLowerCase() === (path ? path.toLowerCase() + '/' : '') + n);
      const matches = hit ? [hit] : sources.filter((f) => basename(f.name).toLowerCase() === basename(n));
      if (matches.length !== 1) throw Error('无法唯一定位 ' + n + '，请检查 .uvproj 与源码的相对路径。');
      wanted.add(matches[0].name);
    }
  }
  const result = fresh();
  result.files = {};
  const encodings = {};
  const maxBytes = multi ? 1048576 : 512000;
  let used = 0;
  for (const { name, data } of sources) {
    if (target && /\.c$/i.test(name) && !wanted.has(name)) continue;
    if (!validPath(name)) throw Error('请缩短文件名或去掉特殊符号 ' + name);
    const { s, gbk } = decode(data);
    if (gbk) {
      result.gbk = true;
      encodings[name] = 'gbk';
    } else {
      encodings[name] = 'utf-8';
    }
    if (s.includes('\0') || s.length > 262144 || (used += s.length) > maxBytes)
      throw Error('文件过大或包含二进制内容。');
    result.files[name] = s.replace(/\r\n?/g, '\n');
  }
  if (images.length) {
    const assets = {};
    let assetBytes = 0;
    for (const { name, data } of images) {
      const mime = imageMime(name);
      if (!mime || !safeAssetPath(name) || !data.length || data.length > MAX_ASSET_BYTES) continue;
      if ((assetBytes += data.length) > MAX_ASSETS_TOTAL) continue;
      assets[name] = 'data:' + mime + ';base64,' + base64(data);
    }
    if (Object.keys(assets).length) result.assets = assets;
  }
  const names = Object.keys(result.files).sort();
  if (!names.length) throw Error('请选择支持的文件（.c/.h/.md/.txt/.json/.asm）、文件夹、ZIP 或 HEX 文件。');
  if (Object.values(encodings).some((e) => e === 'gbk')) result.encodings = encodings;
  if (multi && configs.length) {
    result.manifests = [...new Set(configs.map((f) => directory(f.name)).filter((d) => !d || validDirPath(d)))];
  }
  checkFolder(result.files, multi);
  const titleBase =
    title ||
    (manifest && basename(manifest.name).slice(0, -7)) ||
    basename(names[0]).replace(/\.[^.]+$/, '');
  result.name = safeTitle(titleBase);
  result.active =
    names.find((f) => /^main\.c$/i.test(basename(f))) ||
    names.find((f) => /\.c$/i.test(f)) ||
    names.find((f) => isMarkdownFile(f)) ||
    names[0];
  return { project: result, device: target?.chip, whole: whole || !!target };
}
export function readFolders(items, folder = false, wholeTree = false) {
  if (items.reduce((n, f) => n + f.data.length, 0) > 2097152) throw Error('一次最多导入 2 MiB。');
  if (items.length === 1 && /\.(hex|ihx)$/i.test(items[0].name) && !folder)
    return [{ hex: decode(items[0].data).s, name: items[0].name }];
  let title = '',
    zip = false;
  if (items.some((i) => /\.zip$/i.test(i.name))) {
    if (items.length !== 1) throw Error('请逐次添加 ZIP。每个 ZIP 可以包含多个目录。');
    title = items[0].name.slice(0, -4);
    zip = true;
    let bytes = 0,
      count = 0;
    const paths = new Set();
    const extracted = unzipSync(items[0].data, {
      filenameDecoder: (b) => decode(b).s,
      filter: (f) => {
        if (!IMPORT_EXT_RE.test(f.name) || /(^|[\\/])(__MACOSX|\.git|node_modules)[\\/]/.test(f.name))
          return false;
        if (f.originalSize > 524288 || (bytes += f.originalSize) > 2097152 || ++count > MAX_IMPORT_FILES)
          throw Error('ZIP 中文件过多或体积超限。');
        if (paths.has(f.name)) throw Error('压缩包内文件重复 ' + f.name);
        paths.add(f.name);
        return true;
      },
    });
    items = Object.entries(extracted).map(([name, data]) => ({ name, data }));
  }
  const seen = new Set();
  items = items
    .filter((f) => IMPORT_EXT_RE.test(f.name))
    .map((f) => {
      const name = f.name.replace(/\\/g, '/').replace(/^(\.\/)+/, '');
      if (name.length > 420 || name.split('/').some((s) => !s || s === '..' || s === '.' || /[:\0]/.test(s)))
        throw Error('目录路径无效 ' + name);
      if (seen.has(name.toLowerCase())) throw Error('同名文件冲突 ' + name);
      seen.add(name.toLowerCase());
      return { name, data: f.data };
    });
  if (!items.length || items.length > MAX_IMPORT_FILES)
    throw Error('请选择支持的文件或目录，最多 ' + MAX_IMPORT_FILES + ' 个相关文件。');
  const prefix = items[0].name.split('/')[0] + '/';
  if ((folder || zip) && items.every((f) => f.name.startsWith(prefix))) {
    if (folder) title = prefix.slice(0, -1);
    for (const f of items) f.name = f.name.slice(prefix.length);
  }
  // Preserve full multi-level training trees when requested explicitly or when nested >= 5 levels
  // (4+ segments beneath the selected root folder). Shallow sibling folders keep legacy splitting.
  const maxSegments = Math.max(...items.map((f) => f.name.split('/').length));
  if (wholeTree || (folder && maxSegments >= 4)) {
    return [readGroup(items, title || 'Workspace', true, true, true)];
  }
  // The longest matching root owns a file. A Keil manifest owns its src/
  // main.c. Sibling examples get separate build inputs and may reuse names.
  const roots = new Set(items.filter((f) => /\.uvproj$/i.test(f.name)).map((f) => directory(f.name)));
  const under = (name, root) => !root || name.startsWith(root + '/');
  const manifests = [...roots];
  const mains = items.filter((f) => {
    if (!/\.c$/i.test(f.name) || manifests.some((r) => under(f.name, r))) return false;
    if (/^main\.c$/i.test(basename(f.name))) return true;
    let decoded = '';
    try {
      decoded = decode(f.data).s;
    } catch {
      return false;
    }
    const body = decoded.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:[^"\\]|\\.)*"/g, ' ');
    return /\bmain\s*\(\s*(?:void\s*)?\)\s*\{/.test(body);
  });
  if (mains.length > 1 || roots.size) {
    for (const m of mains) {
      let dir = directory(m.name);
      const parent = directory(dir);
      // Keep the sibling include/ directory with e.g. lesson1/src/main.c.
      if (
        parent &&
        /^(src|sources?|user)$/i.test(basename(dir)) &&
        !mains.some((other) => other !== m && under(other.name, parent)) &&
        !manifests.some((root) => under(root, parent))
      )
        dir = parent;
      roots.add(dir);
    }
  }
  const groups = new Map();
  const sorted = [...roots].sort((a, b) => b.length - a.length);
  for (const f of items) {
    const owner = sorted.find((root) => under(f.name, root)) || '';
    if (!groups.has(owner)) groups.set(owner, []);
    groups.get(owner).push({ name: owner ? f.name.slice(owner.length + 1) : f.name, data: f.data });
  }
  const output = [];
  for (const [root, group] of groups) {
    if (!group.some((f) => isTextFile(f.name))) continue;
    output.push(readGroup(group, basename(root) || title, zip || folder, folder));
  }
  if (!output.length) throw Error('目录中缺少支持的文本或源码文件。');
  return output;
}
export function readProject(items) {
  return readFolders(items)[0];
}
// Project export intentionally emits a clean first-target file list. No launch commands,
// absolute paths, vendor binaries or macros from an untrusted project are executed or copied.
function projectXML(p, cap) {
  const chip =
    cap === 4096 ? 'AT89C51' : cap === 8192 ? 'AT89C52' : cap === 16384 ? 'STC89C54RD+' : 'STC89C58RD+';
  const vendor = cap > 8192 ? 'STC' : 'Atmel';
  const files = Object.keys(p.files)
    .filter((n) => /\.(c|h|asm)$/i.test(n))
    .map(
      (n) =>
        '<File><FileName>' +
        basename(n) +
        '</FileName><FileType>' +
        (/\.c$/i.test(n) ? 1 : /\.asm$/i.test(n) ? 2 : 5) +
        '</FileType><FilePath>.\\' +
        n.replaceAll('/', '\\') +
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
function packAssets(target, assets, prefix = '') {
  if (!assets || typeof assets !== 'object') return;
  for (const [name, dataUrl] of Object.entries(assets)) {
    if (!safeAssetPath(name) || typeof dataUrl !== 'string' || !SAFE_DATA_IMAGE_RE.test(dataUrl)) continue;
    const comma = dataUrl.indexOf(',');
    if (comma > 0) target[prefix + name] = decode64(dataUrl.slice(comma + 1));
  }
}
export function archive(p, cap, hex, sourceOnly = false) {
  const files = {};
  for (const [name, text] of Object.entries(p.files))
    files[name] = encode(text.replace(/\n/g, '\r\n'), fileGbk(p, name, !!p.gbk));
  packAssets(files, p.assets);
  if (sourceOnly) return zipSync(files, { level: 6 });
  if (Object.keys(p.files).some((n) => isSourceFile(n)))
    files[p.name + '.uvproj'] = utf(projectXML(p, cap));
  if (hex) files['main.hex'] = utf(hex);
  return zipSync(files, { level: 6 });
}
export function workspaceArchive(folders, capacity) {
  const files = {};
  for (const p of folders) {
    const prefix = p.name + '/';
    for (const [name, text] of Object.entries(p.files))
      files[prefix + name] = encode(text.replace(/\n/g, '\r\n'), fileGbk(p, name, !!p.gbk));
    packAssets(files, p.assets, prefix);
    if (Object.keys(p.files).some((n) => isSourceFile(n)))
      files[prefix + p.name + '.uvproj'] = utf(projectXML(p, capacity(p.chip)));
  }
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
