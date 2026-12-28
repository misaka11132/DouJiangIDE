import { fileIo as fs, picker } from '@kit.CoreFileKit';
import { common } from '@kit.AbilityKit';
import { util } from '@kit.ArkTS';
import { HexImage, FILE_LIMIT, parseHex } from './Hex';

export class Firmware {
  name: string;
  image: HexImage;

  constructor(name: string, image: HexImage) {
    this.name = name;
    this.image = image;
  }
}

export async function pickHex(ctx: common.UIAbilityContext): Promise<Firmware | undefined> {
  const select = new picker.DocumentSelectOptions();
  select.maxSelectNumber = 1;
  // Validate the suffix ourselves: file providers vary in handling .HEX vs .hex.
  const uris = await new picker.DocumentViewPicker(ctx).select(select);
  if (uris.length === 0) return undefined;
  const file = await fs.open(uris[0], fs.OpenMode.READ_ONLY);
  try {
    const name = file.name;
    if (!/\.hex$/i.test(name)) throw new Error('请选用以 .hex 结尾的文件。');
    const stat = await fs.stat(file.fd);
    if (stat.size < 1 || stat.size > FILE_LIMIT) throw new Error('文件为空或超过 256 KiB。');
    const data = new ArrayBuffer(stat.size);
    if (await fs.read(file.fd, data) !== stat.size) throw new Error('文件未读完整，请先下载到本地。');
    const content = util.TextDecoder.create('utf-8').decodeToString(new Uint8Array(data));
    return new Firmware(name, parseHex(content));
  } finally {
    await fs.close(file);
  }
}
