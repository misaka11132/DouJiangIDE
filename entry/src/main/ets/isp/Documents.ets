// SPDX-License-Identifier: GPL-3.0-or-later
import { fileIo as fs, fileUri, picker } from '@kit.CoreFileKit';
import { common } from '@kit.AbilityKit';
import { util } from '@kit.ArkTS';

const b64 = new util.Base64Helper();
const limit: number = 2 * 1024 * 1024;
const imageLimit: number = 262144;
const openExtRe: RegExp = /\.(c|h|md|txt|json|asm|uvproj|zip|hex|ihx)$/i;
const folderExtRe: RegExp = /\.(c|h|md|txt|json|asm|uvproj|png|jpe?g|gif|webp|bmp)$/i;
const imageExtRe: RegExp = /\.(png|jpe?g|gif|webp|bmp)$/i;
const safeExportNameRe: RegExp = /^[\w\u3400-\u9fff()+（）][\w \u3400-\u9fff()+（）.-]{0,70}\.(c|h|md|txt|json|asm|hex|zip)$/i;
const incomingQueue: string[] = [];

export function queueIncomingUris(uris: string[]): void {
  for (const raw of uris) {
    if (incomingQueue.length >= 16) break;
    if (typeof raw !== 'string' || raw.length > 2048) continue;
    if (!/^(file|content|datashare):\/\//i.test(raw)) continue;
    if (!incomingQueue.includes(raw)) incomingQueue.push(raw);
  }
}

export function hasIncomingUris(): boolean {
  return incomingQueue.length > 0;
}

export function takeIncomingUris(): string[] {
  return incomingQueue.splice(0, incomingQueue.length);
}

function shareMime(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.zip')) return 'application/zip';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.md')) return 'text/markdown';
  if (lower.endsWith('.hex')) return 'application/octet-stream';
  return 'text/plain';
}

export class Document {
  name: string;
  body: string = '';
  constructor(name: string, bytes: Uint8Array) {
    this.name = name;
    try {
      this.body = b64.encodeToStringSync(bytes);
    } catch (err) {
      throw new Error('文件编码失败，请分批导入。');
    }
  }
}

// Only traverse a folder granted by the system picker. No paths are accepted
// from the WebView, and no permission or local path is persisted.
class FolderImport {
  files: Document[] = [];
  private total: number = 0;
  private count: number = 0;

  async scan(path: string, prefix: string, depth: number): Promise<void> {
    if (depth > 12) throw new Error('目录层级过深，请选择较小的子文件夹。');
    try {
      const names = await fs.listFile(path, { recursion: false, listNum: 2049 });
      this.count += names.length;
      if (this.count > 2048) throw new Error('文件夹过大，请单独选择课程子目录或打包为 ZIP。');
      for (const name of names.sort()) {
        if (!name || name.startsWith('.') || /[\\/]/.test(name) || name === 'node_modules' || name === '__MACOSX') continue;
        const child = path + '/' + name;
        const info = await fs.lstat(child);
        if (info.isSymbolicLink()) continue;
        if (info.isDirectory()) {
          await this.scan(child, prefix + '/' + name, depth + 1);
        } else if (info.isFile() && folderExtRe.test(name)) {
          if (this.files.length >= 384) throw new Error('一次最多导入 384 个文件。');
          const file = await fs.open(child, fs.OpenMode.READ_ONLY);
          try {
            const size = (await fs.stat(file.fd)).size;
            const cap = imageExtRe.test(name) ? imageLimit : 524288;
            this.total += size;
            if (size < 0 || size > cap || this.total > limit) throw new Error('文件过大，请仅导入所需文件，合计不超过 2 MiB。');
            const data = new ArrayBuffer(size);
            if (size && await fs.read(file.fd, data) !== size) throw new Error('读取不完整，请下载到本地后重试。');
            this.files.push(new Document(prefix + '/' + name, new Uint8Array(data)));
          } finally {
            await fs.close(file);
          }
        }
      }
    } catch (err) {
      throw new Error('遍历目录失败：' + ((err as Error).message || '请重试。'));
    }
  }
}

export async function selectFolder(ctx: common.UIAbilityContext): Promise<Document[]> {
  try {
    const options = new picker.DocumentSelectOptions();
    if (canIUse('SystemCapability.FileManagement.UserFileService.FolderSelection')) {
      options.selectMode = picker.DocumentSelectMode.FOLDER;
    } else {
      throw new Error('此设备不支持文件夹选择，请把文件夹压成 ZIP 后打开。');
    }
    options.maxSelectNumber = 1;
    const paths = await new picker.DocumentViewPicker(ctx).select(options);
    if (!paths.length) return [];
    const chosen = new fileUri.FileUri(paths[0]);
    const path = chosen.path.replace(/\/+$/, '');
    if (!path || !chosen.name || !path.startsWith('/')) throw new Error('请选取本地源码文件夹或打开 ZIP。');
    const batch = new FolderImport();
    await batch.scan(path, chosen.name, 0);
    if (!batch.files.length) throw new Error('所选文件夹中未找到支持的源码或文档文件。');
    return batch.files;
  } catch (err) {
    throw new Error('打开目录失败，可改用 ZIP：' + ((err as Error).message || '请重试。'));
  }
}

export async function readSharedUris(uris: string[]): Promise<Document[]> {
  return readDocuments(uris.slice(0, 16), false);
}

export async function selectDocuments(ctx: common.UIAbilityContext, zipOnly: boolean = false): Promise<Document[]> {
  try {
    const options = new picker.DocumentSelectOptions();
    options.maxSelectNumber = zipOnly ? 1 : 48;
    options.fileSuffixFilters = zipOnly ? ['ZIP|.zip,.ZIP'] :
      ['工程与文档|.zip,.ZIP,.c,.h,.md,.txt,.json,.asm,.uvproj,.hex,.ihx'];
    const paths = await new picker.DocumentViewPicker(ctx).select(options);
    if (paths.length > options.maxSelectNumber) throw new Error('选择的文件过多，请分次导入。');
    return readDocuments(paths, zipOnly);
  } catch (err) {
    throw new Error('选择文件失败：' + ((err as Error).message || '请重试。'));
  }
}

async function readDocuments(paths: string[], zipOnly: boolean): Promise<Document[]> {
  try {
    const result: Document[] = [];
    let total = 0;
    for (const uri of paths) {
      if (typeof uri !== 'string' || !/^(file|content|datashare):\/\//i.test(uri)) throw new Error('外部文件 URI 不受支持。');
      const file = await fs.open(uri, fs.OpenMode.READ_ONLY);
      try {
        if (zipOnly && !/\.zip$/i.test(file.name)) throw new Error('请从文件管理器选择本地 ZIP 压缩包。');
        if (!openExtRe.test(file.name)) throw new Error('不支持的文件类型，请选择 C、H、MD、TXT、JSON、ASM、UVPROJ、ZIP 或 HEX 文件。');
        const size = (await fs.stat(file.fd)).size;
        total += size;
        if (size < 0 || total > limit) throw new Error('一次导入上限为 2 MiB。');
        const data = new ArrayBuffer(size);
        if (size && await fs.read(file.fd, data) !== size) throw new Error('文件读取不完整，请下载到本地后重试。');
        result.push(new Document(file.name, new Uint8Array(data)));
      } finally {
        await fs.close(file);
      }
    }
    return result;
  } catch (err) {
    throw new Error('读取文件失败：' + ((err as Error).message || '请重试。'));
  }
}

function decodeExport(body: string): Uint8Array {
  try {
    return b64.decodeSync(body);
  } catch (err) {
    throw new Error('导出数据解码失败，请重新导出。');
  }
}

export async function saveDocument(ctx: common.UIAbilityContext, name: string, body: string): Promise<boolean> {
  if (!safeExportNameRe.test(name)) throw new Error('导出文件名无效。');
  const bytes = decodeExport(body);
  if (bytes.length > limit) throw new Error('导出文件上限为 2 MiB。');
  try {
    const options = new picker.DocumentSaveOptions();
    options.newFileNames = [name];
    const uris = await new picker.DocumentViewPicker(ctx).save(options);
    if (!uris.length) return false;
    const file = await fs.open(uris[0], fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC);
    try {
      if (bytes.length && await fs.write(file.fd, bytes.slice().buffer) !== bytes.length) {
        throw new Error('文件未写完整，请检查设备剩余空间。');
      }
      return true;
    } finally {
      await fs.close(file);
    }
  } catch (err) {
    throw new Error('导出失败：' + ((err as Error).message || '请重试。'));
  }
}

export async function shareDocument(ctx: common.UIAbilityContext, name: string, body: string): Promise<string> {
  if (!safeExportNameRe.test(name)) throw new Error('分享文件名无效。');
  const bytes = decodeExport(body);
  if (bytes.length > limit) throw new Error('分享文件上限为 2 MiB。');
  try {
    if (typeof ctx.startAbility === 'function' && ctx.cacheDir) {
      const dir = ctx.cacheDir + '/share';
      if (!fs.accessSync(dir)) fs.mkdirSync(dir);
      const target = dir + '/' + name;
      const file = fs.openSync(target, fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC);
      try {
        if (bytes.length && fs.writeSync(file.fd, bytes.slice().buffer) !== bytes.length) {
          throw new Error('分享临时文件未写完整。');
        }
      } finally {
        fs.closeSync(file);
      }
      const uri = fileUri.getUriFromPath(target);
      await ctx.startAbility({
        action: 'ohos.want.action.sendData',
        uri,
        type: shareMime(name),
        flags: 1, // FLAG_AUTH_READ_URI_PERMISSION
      });
      return 'system';
    }
  } catch (_) {
    console.warn('系统分享失败，转到本地保存选择器。');
  }
  const saved = await saveDocument(ctx, name, body);
  return saved ? 'saved' : '';
}

// Never accept a path from Web content. One atomic, sandbox-private recovery copy.
export function saveDraft(ctx: common.UIAbilityContext, text: string): void {
  if (!text.length || text.length > 1400000) throw new Error('工作区过大，请立即导出 ZIP 保存。');
  const file = ctx.filesDir + '/project.json';
  try {
    const tmp = fs.openSync(file + '.part', fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC);
    try {
      const bytes = new util.TextEncoder().encodeInto(text);
      if (fs.writeSync(tmp.fd, bytes.buffer) !== bytes.length) throw new Error('草稿未写完整，请导出 ZIP。');
    } finally {
      fs.closeSync(tmp);
    }
    fs.renameSync(file + '.part', file);
  } catch (err) {
    throw new Error('草稿写入失败，请导出 ZIP：' + ((err as Error).message || '请重试。'));
  }
}

export function loadDraft(ctx: common.UIAbilityContext): string {
  const file = ctx.filesDir + '/project.json';
  try {
    return fs.accessSync(file) ? fs.readTextSync(file) : '';
  } catch (err) {
    throw new Error('读取草稿失败：' + ((err as Error).message || '请重试。'));
  }
}
