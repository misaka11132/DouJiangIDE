// SPDX-License-Identifier: GPL-3.0-or-later
import { fileIo as fs, picker } from '@kit.CoreFileKit';
import { common } from '@kit.AbilityKit';
import { util } from '@kit.ArkTS';

const b64 = new util.Base64Helper();
const limit: number = 2 * 1024 * 1024;

export class Document {
  name: string;
  body: string;
  constructor(name: string, bytes: Uint8Array) {
    this.name = name;
    this.body = b64.encodeToStringSync(bytes);
  }
}

export async function selectDocuments(ctx: common.UIAbilityContext): Promise<Document[]> {
  const options = new picker.DocumentSelectOptions();
  options.maxSelectNumber = 48;
  const paths = await new picker.DocumentViewPicker(ctx).select(options);
  const result: Document[] = [];
  let total = 0;
  for (const uri of paths) {
    const file = await fs.open(uri, fs.OpenMode.READ_ONLY);
    try {
      if (!/\.(c|h|uvproj|zip|hex|ihx)$/i.test(file.name)) throw new Error('请选择 C、H、UVPROJ、ZIP 或 HEX 文件。');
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
}

export async function saveDocument(ctx: common.UIAbilityContext, name: string, body: string): Promise<boolean> {
  if (!/^[\w\u3400-\u9fff][\w \u3400-\u9fff.-]{0,70}\.(c|h|hex|zip)$/i.test(name)) throw new Error('导出文件名无效。');
  const bytes = b64.decodeSync(body);
  if (bytes.length > limit) throw new Error('导出文件上限为 2 MiB。');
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
}

// Never accept a path from Web content. One atomic, sandbox-private recovery copy.
export function saveDraft(ctx: common.UIAbilityContext, text: string): void {
  if (!text.length || text.length > 1400000) throw new Error('工程过大，请立即导出 ZIP 保存。');
  const file = ctx.filesDir + '/project.json';
  const tmp = fs.openSync(file + '.part', fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC);
  try {
    const bytes = new util.TextEncoder().encodeInto(text);
    if (fs.writeSync(tmp.fd, bytes.buffer) !== bytes.length) throw new Error('草稿未写完整，请导出 ZIP。');
  } finally {
    fs.closeSync(tmp);
  }
  fs.renameSync(file + '.part', file);
}

export function loadDraft(ctx: common.UIAbilityContext): string {
  const file = ctx.filesDir + '/project.json';
  return fs.accessSync(file) ? fs.readTextSync(file) : '';
}
