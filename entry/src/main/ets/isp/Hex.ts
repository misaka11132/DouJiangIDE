// Always bound writes by both the chosen and detected target. A hole in an Intel HEX file is erased flash.
export const CAPACITY: number = 32768;
export const FILE_LIMIT: number = 256 * 1024;

export class HexImage {
  bytes: Uint8Array;
  length: number;
  used: number;

  constructor(bytes: Uint8Array, length: number, used: number) {
    this.bytes = bytes;
    this.length = length;
    this.used = used;
  }
}

function problem(line: number, message: string): Error {
  return new Error('HEX 第 ' + line + ' 行 · ' + message);
}

export function parseHex(source: string, capacity: number = 8192): HexImage {
  if (![4096, 8192, 16384, 32768].includes(capacity)) throw new Error('程序区大小无效。');
  if (source.length > FILE_LIMIT) throw new Error('文件超过 256 KiB，请选择 C51的 HEX 程序。');
  const rows = source.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  const all = new Uint8Array(CAPACITY).fill(0xff);
  const seen = new Uint8Array(CAPACITY);
  let base = 0;
  let end = 0;
  let used = 0;
  let eof = false;
  for (let index = 0; index < rows.length; index++) {
    const line = rows[index].trim();
    const n = index + 1;
    if (line.length === 0) continue;
    if (eof) throw problem(n, '结束记录后仍有内容');
    if (line.length < 11 || line.length > 521 || !/^:([0-9A-Fa-f]{2})+$/.test(line)) {
      throw problem(n, '需要标准 Intel HEX 格式');
    }
    let total = 0;
    const r = new Uint8Array((line.length - 1) / 2);
    for (let j = 0; j < r.length; j++) {
      r[j] = parseInt(line.slice(j * 2 + 1, j * 2 + 3), 16);
      total += r[j];
    }
    const size = r[0];
    const offset = r[1] * 256 + r[2];
    const kind = r[3];
    if (r.length !== size + 5) throw problem(n, '数据长度有误');
    if ((total & 255) !== 0) throw problem(n, '校验和错误，请重新导出文件');
    if (kind !== 0 && offset !== 0) throw problem(n, '记录地址不合法');
    if (kind === 0) {
      const start = base + offset;
      if (start + size > capacity) throw problem(n, '超出所选芯片的 ' + capacity / 1024 + ' KiB 程序区，已阻止写入');
      for (let k = 0; k < size; k++) {
        const a = start + k;
        if (seen[a] && all[a] !== r[4 + k]) throw problem(n, '地址重叠且数据不一致');
        if (!seen[a]) used++;
        all[a] = r[4 + k];
        seen[a] = 1;
        end = Math.max(end, a + 1);
      }
    } else if (kind === 1) {
      if (size !== 0) throw problem(n, '结束记录长度不为 0');
      eof = true;
    } else if (kind === 2 || kind === 4) {
      if (size !== 2) throw problem(n, '扩展地址长度有误');
      base = (r[4] * 256 + r[5]) * (kind === 2 ? 16 : 65536);
    } else if (kind === 3 || kind === 5) {
      // x86 start addresses are metadata. 8051 always resets to address zero.
      if (size !== 4) throw problem(n, '起始地址记录长度有误');
    } else {
      throw problem(n, '不支持的记录类型 ' + kind);
    }
  }
  if (!eof) throw new Error('HEX 缺少结束记录，文件可能不完整。');
  if (!used || !seen[0]) throw new Error('缺少 0000H 复位入口，请选完整的程序文件。');
  let blank = true;
  for (let i = 0; i < end; i++) {
    if (all[i] !== 0xff) { blank = false; break; }
  }
  if (blank) throw new Error('全部数据为 FF，已阻止写入空白程序。');
  return new HexImage(all.slice(0, Math.ceil(end / 512) * 512), end, used);
}
