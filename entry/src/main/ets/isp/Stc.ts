// STC89 / STC89A UART ISP. Protocol adapted from grigorig/stcgal (MIT).
// The default preserves the original 2400 bps handshake and transfer.
// See THIRD_PARTY.txt. No attempt to read back protected program memory.
import { HexImage, CAPACITY } from './Hex';

export interface Link {
  send(bytes: Uint8Array): Promise<void>;
  receive(ms: number): Promise<Uint8Array>;
  setRate(rate: number): Promise<void>;
  evenParity(): Promise<void>;
}

export type Report = (label: string, detail: string, progress: number) => void;

export function waitMs(ms: number): Promise<void> {
  return new Promise<void>((resolve) => { setTimeout(() => { resolve(); }, ms); });
}

function be(b: Uint8Array, offset: number): number {
  return b[offset] * 256 + b[offset + 1];
}

function hex(n: number): string {
  return n.toString(16).toUpperCase().padStart(2, '0');
}

function sum(b: Uint8Array, from: number, end: number): number {
  let value = 0;
  for (let i = from; i < end; i++) value += b[i];
  return value;
}

export function hostFrame(data: Uint8Array, modern: boolean): Uint8Array {
  const len = data.length + (modern ? 6 : 5);
  const out = new Uint8Array(len + 2);
  out.set([0x46, 0xb9, 0x6a, len >>> 8, len & 255]);
  out.set(data, 5);
  const check = sum(out, 2, 5 + data.length);
  if (modern) out[len - 1] = (check >>> 8) & 255;
  out[len] = check & 255;
  out[len + 1] = 0x16;
  return out;
}

// A bare 68 is valid for old startup frames. Retain partial packets across
// USB transactions, including a header split after the very first byte.
export class Receiver {
  private queue: number[] = [];

  pending(): boolean { return this.queue.length !== 0; }

  feed(chunk: Uint8Array): void {
    if (chunk.length + this.queue.length > 1024) throw new Error('串口收到过多非预期数据。');
    for (let i = 0; i < chunk.length; i++) this.queue.push(chunk[i]);
  }

  take(start: boolean, modern: boolean): Uint8Array | undefined {
    while (this.queue.length && this.queue[0] !== 0x68) this.queue.shift();
    if (this.queue.length < 3) return undefined;
    const n = this.queue[1] * 256 + this.queue[2];
    if (n < 6 || n > 256) throw new Error('串口帧长度异常，请检查板上串口是否被其他模块占用。');
    if (this.queue.length < n) return undefined;
    const packet = new Uint8Array(this.queue.splice(0, n));
    if (packet[n - 1] !== 0x16) throw new Error('芯片应答帧不完整，检查 USB 连接。');
    const wide = start ? packet[3] === 0x50 : modern;
    const end = n - (wide ? 3 : 2);
    const check = wide ? be(packet, end) : packet[end];
    if (end <= 3 || (sum(packet, 0, end) & (wide ? 65535 : 255)) !== check) {
      throw new Error('芯片应答校验失败，请重新连接。');
    }
    return packet.slice(3, end);
  }
}

export class Chip {
  id: number;
  name: string;
  capacity: number;
  constructor(id: number, name: string, kib: number) {
    this.id = id;
    this.name = name;
    this.capacity = 1024 * kib;
  }
}
export const CHIPS: Chip[] = [
  new Chip(0xf002, 'STC89C52RC', 8), new Chip(0xf001, 'STC89C51RC', 4),
  new Chip(0xf101, 'STC89C51RD+', 4), new Chip(0xf102, 'STC89C52RD+', 8),
  new Chip(0xf104, 'STC89C54RD+', 16), new Chip(0xf108, 'STC89C58RD+', 32)
];
export function getChip(id: number): Chip {
  for (const chip of CHIPS) if (chip.id === id) return chip;
  throw new Error('未支持芯片 ID ' + hex(id) + '，未擦写。');
}
export const BOOT_RATES: number[] = [2400, 4800, 9600];
export const ISP_RATES: number[] = [2400, 4800, 9600, 19200, 38400, 57600, 115200];
export const UART_RATES: number[] = [300, 600, 1200, 2400, 4800, 9600, 14400, 19200, 28800, 38400, 57600, 115200, 230400, 460800];

export class Target {
  modern: boolean;
  options: number;
  hz: number;
  id: number;
  version: string;

  constructor(s: Uint8Array, baud: number = 2400) {
    if (s.length < 22 || (s[0] !== 0 && s[0] !== 0x50)) throw new Error('无法识别这颗芯片的引导程序。');
    this.modern = s[0] === 0x50;
    this.id = be(s, 20);
    this.options = s[this.modern ? 1 : 19];
    this.version = (s[17] >> 4) + '.' + (s[17] & 15);
    if (this.modern) {
      if (s.length < 23) throw new Error('新版芯片信息不完整。');
      this.version += '.' + (s[22] & 15);
    }
    this.version += String.fromCharCode(s[18]);
    getChip(this.id);
    if (this.modern && this.id !== 0xf002) throw new Error('未验证此型号的新版协议，未擦写。');
    if (this.modern) {
      if (this.version !== '7.2.5C') throw new Error('暂不支持此新版引导程序 ' + this.version + '，未擦写。');
      this.hz = 12 * baud * be(s, 13);
    } else {
      let ticks = 0;
      for (let i = 1; i <= 15; i += 2) ticks += be(s, i);
      const clocks = (this.options & 1) ? 12 : 6;
      this.hz = (ticks * baud * clocks) / 56;
    }
    if (this.hz < 1000000 || this.hz > 41000000) throw new Error('晶振频率读数异常，未擦写。');
  }

  clockProfile(): string {
    if (this.modern || this.id !== 0xf002) return '';
    const mode = (this.options & 1) ? '12' : '6';
    if (Math.abs(this.hz / 11059200 - 1) < 0.02) return '11x' + mode;
    if (Math.abs(this.hz / 12000000 - 1) < 0.02) return '12x' + mode;
    return '';
  }

  clockHint(): string {
    const profile = this.clockProfile();
    if (!profile) return '';
    return (profile.startsWith('11') ? '11.0592' : '12') + ' MHz / ' + profile.split('x')[1] + 'T';
  }

  info(): string {
    return getChip(this.id).name + '  ·  ' + hex(this.id) + '  ·  ' + this.version + '  ·  ' + (this.hz / 1000000).toFixed(3) + ' MHz' +
      (this.clockHint() ? ' · 软复位参考 ' + this.clockHint() : '');
  }
}

// Private to IDE-built opt-in firmware. The ROM sync byte and erase checks are unchanged.
export const SOFT_ISP: number[] = [0xd5, 0x4a, 0x49, 0x53, 0x50, 0xa6, 0x39, 0xc3];

export class Programmer {
  private io: Link;
  private report: Report;
  private rx: Receiver = new Receiver();
  private modern: boolean = false;
  private stopped: boolean = false;
  writing: boolean = false;
  detail: string = '';
  private step: string = '';

  private soft: boolean;
  private profile: string;
  private probe: boolean;
  detectedProfile: string = '';
  acknowledged: boolean = false;
  private boot: number;
  private rate: number;
  private expected: Chip;

  constructor(io: Link, report: Report, id: number = 0xf002, boot: number = 2400, rate: number = 2400, soft: boolean = false, profile: string = '', probe: boolean = false) {
    this.expected = getChip(id);
    if (!BOOT_RATES.includes(boot) || !ISP_RATES.includes(rate)) throw new Error('ISP 波特率无效。');
    if ((soft || profile !== '') && (id !== 0xf002 || boot !== 2400)) throw new Error('软复位仅支持 STC89C52RC，握手波特率为 2400。');
    if (probe && !soft) throw new Error('验证需要串口触发。');
    if (profile && !['11x12', '11x6', '12x12', '12x6'].includes(profile)) throw new Error('无效的软复位时钟设置。');
    this.probe = probe;
    this.soft = soft;
    this.profile = profile;
    this.boot = boot;
    this.rate = rate;
    this.io = io;
    this.report = report;
  }

  cancel(): void {
    if (!this.writing) this.stopped = true;
  }

  private check(): void {
    if (this.stopped) throw new Error('已取消，未擦写。');
  }

  private async sync(): Promise<Target> {
    this.check();
    if (this.soft) {
      this.report('尝试串口软复位', this.probe ? '只验证免按键进入 ISP，请勿手动重启。不会擦写。' : '已请求监听程序复位，请保持供电。', 2);
      this.check();
      await this.io.send(new Uint8Array(SOFT_ISP));
      // At 2400 8N1, allow ~34 ms for the trigger to leave the CH340.
      await waitMs(52);
      this.check();
    } else if (this.profile) {
      this.report('首次写入 · 请重新上电一次', '现在关、开一次单片机电源，保持 CH340 连接。等待 25 秒，识别型号、时钟后才会擦写。', 3);
    } else {
      this.report('请将单片机断电再上电', '25 秒内重启 C51 电源。保持 CH340 和 USB 连接，无需按复位键。', 3);
    }
    const deadline = Date.now() + (this.probe ? 2500 : 25000);
    let marker = false;
    let inFrame = false;
    let fallback = false;
    let partial = 0;
    const pulse = new Uint8Array([0x7f]);
    while (Date.now() < deadline) {
      this.check();
      const start = Date.now();
      if (this.soft && !this.probe && !fallback && !this.rx.pending() && deadline - start < 23400) {
        fallback = true;
        this.report(this.acknowledged ? '监听已应答，尚未进入 ISP' : '尚未收到 STC 握手帧',
          '已切换为手动等待。现在关、开一次单片机电源，保持 CH340 连接。', 3);
        this.check();
      }
      if (!this.rx.pending()) await this.io.send(pulse);
      const chunk = await this.io.receive(32);
      // Only accept the optional marker in the preamble. Keep the bytes in the
      // regular parser so a split or coalesced STC frame is never truncated.
      if (this.soft && !inFrame && !this.acknowledged) {
        for (let i = 0; i < chunk.length; i++) {
          const b = chunk[i];
          if (b === 0x68) { inFrame = true; break; }
          if (marker && b === 0x5a) {
            this.acknowledged = true;
            this.report('收到监听应答', '等待 STC 引导程序的有效握手帧。', 4);
            break;
          }
          marker = b === 0xa5;
        }
      }
      this.rx.feed(chunk);
      const status = this.rx.take(true, false);
      if (status !== undefined) {
        this.check();
        return new Target(status, this.boot);
      }
      if (this.rx.pending()) {
        if (!partial) partial = Date.now();
        if (Date.now() - partial > 2000) throw new Error('只收到部分芯片信息，请重新连接。');
      } else {
        partial = 0;
        const gap = 32 - (Date.now() - start);
        if (gap > 0) await waitMs(gap);
      }
    }
    if (this.acknowledged) throw new Error('收到监听应答，但未等到 STC 握手帧。请检查 ISP 设置或手动重上电。未擦写。');
    if (this.probe) throw new Error('未等到 STC 握手帧。确认已写入含监听的固件，检查时钟与串口占用。验证未擦写。');
    if (this.profile && !this.soft) throw new Error('首次写入超时，未擦写。确认 CH340 保持连接，在提示后仅开关单片机电源。');
    throw new Error('未等到 STC 应答，未擦写。检查电源、串口跳帽与连接，关闭其他串口应用后重试。');
  }

  private async command(request: number[], expected: number, timeout: number = 2200, transition: boolean = false): Promise<Uint8Array> {
    this.check();
    const frame = hostFrame(new Uint8Array(request), this.modern);
    await this.io.send(frame);
    if (transition && this.boot !== this.rate) {
      await waitMs(100);
      await this.io.setRate(this.rate);
    }
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      this.check();
      const chunk = await this.io.receive(180);
      this.rx.feed(chunk);
      const reply = this.rx.take(false, this.modern);
      if (reply === undefined) continue;
      if (reply[0] !== expected) {
        throw new Error(this.step + '应答异常，收到 ' + hex(reply[0]) + '，预期 ' + hex(expected) + '。');
      }
      return reply;
    }
    throw new Error(this.step + '超时，命令 ' + hex(request[0]) + '。');
  }

  private async prepare(t: Target): Promise<void> {
    this.step = '握手';
    this.report('已识别芯片，正在确认通信', t.info(), 8);
    const factor = this.modern || (t.options & 1) !== 0 ? 32 : 16;
    const div = Math.round(t.hz / this.rate / factor);
    if (div < 2 || div > 65535 || Math.abs(t.hz / factor / div / this.rate - 1) > 0.03) {
      throw new Error('串口时钟误差过大，未擦写。');
    }
    const reload = 65536 - div;
    const hi = reload >> 8;
    const lo = reload & 255;
    if (this.modern) {
      const wait = t.hz < 10000000 ? 0x83 : (t.hz < 30000000 ? 0x82 : 0x81);
      await this.io.evenParity();
      await this.command([1, hi, lo, wait], 1);
      if (this.boot !== this.rate) await this.io.setRate(this.rate);
      await waitMs(120);
      await this.command([5, 0, 0, 0x46, 0xb9], 5);
    } else {
      const wait = t.hz < 5000000 ? 0x83 :
        (t.hz < 10000000 ? 0x82 : (t.hz < 20000000 ? 0x81 : 0x80));
      const test = (div * 2) & 255;
      await this.command([0x8f, hi, lo, 255 - hi, test, 0xa0, wait], 0x8f, 2200, true);
      if (this.boot !== this.rate) await this.io.setRate(this.boot);
      await this.command([0x8e, hi, lo, 255 - hi, test, 0xa0], 0x8e, 2200, true);
      for (let i = 0; i < 4; i++) await this.command([0x80, 0, 0, 0x36, 1, t.id >> 8, t.id & 255], 0x80);
    }
  }

  private async finish(): Promise<void> {
    await this.io.send(hostFrame(new Uint8Array([this.modern ? 0xff : 0x82]), this.modern));
    await waitMs(100);
  }

  async run(image?: HexImage): Promise<void> {
    if (image && this.probe) throw new Error('验证模式禁止写入。');
    if (image && (image.bytes.length > CAPACITY || image.bytes.length < 512 ||
      image.bytes.length % 512 !== 0 || image.length > image.bytes.length || image.used < 1)) {
      throw new Error('固件长度异常，未擦写。');
    }
    if (image && image.bytes.length > this.expected.capacity) throw new Error('文件超过所选芯片容量，未擦写。');
    const target = await this.sync();
    this.detectedProfile = target.clockProfile();
    if ((image || this.probe) && target.id !== this.expected.id) {
      throw new Error('选中 ' + this.expected.name + '，实际检测到 ' + getChip(target.id).name + '。未擦写，请确认型号。');
    }
    if (image && this.profile && target.clockProfile() !== this.profile) {
      const advice = target.clockHint() ? '请改选 ' + target.clockHint() + ' 后重新编译。' :
        '本次未能确认时钟，请使用手动模式。';
      throw new Error('软复位时钟不匹配，未擦写。' + advice);
    }
    this.detail = target.info();
    this.modern = target.modern;
    await this.prepare(target);
    this.check();
    if (!image) {
      await this.finish();
      if (this.probe) {
        this.report(this.acknowledged ? '监听与 ISP 验证通过，未擦写' : '已进入 ISP，未擦写',
          (this.acknowledged ? '' : '未见监听标记，旧版固件也可能如此。') + this.detail, 100);
      } else this.report('检测通过，未擦写', this.detail, 100);
      return;
    }

    // Past this point, do not start a second download or interrupt a write.
    this.writing = true;
    this.step = '擦除';
    this.report('正在擦除程序区', '保持应用在前台，请勿断电或拔线。', 12);
    const bytes = image.bytes;
    if (this.modern) {
      await this.command([3, 0, 0, 0x46, 0xb9], 3, 8000);
    } else {
      await this.command([0x84, bytes.length / 256, 0x33, 0x33, 0x33, 0x33, 0x33, 0x33], 0x80, 8000);
    }

    for (let off = 0; off < bytes.length; off += 128) {
      this.step = '写入 0x' + hex(off).padStart(4, '0');
      const n = off / 128 + 1;
      this.report('正在烧录 ' + n + ' / ' + (bytes.length / 128),
        '每块 128 字节，等待芯片确认。请勿断电。', 16 + Math.floor(79 * off / bytes.length));
      const block: number[] = this.modern ?
        [off === 0 ? 0x22 : 2, off >> 8, off & 255, 0x46, 0xb9] :
        [0, 0, 0, off >> 8, off & 255, 0, 128];
      for (let i = off; i < off + 128; i++) block.push(bytes[i]);
      const reply = await this.command(block, this.modern ? 2 : 0x80, 3500);
      if (!this.modern && (reply.length < 2 || reply[1] !== (sum(bytes, off, off + 128) & 255))) {
        throw new Error(this.step + ' 时芯片返回的块校验和不匹配。');
      }
      if (this.modern && reply.length > 1 && reply[1] !== 0x54) {
        throw new Error(this.step + ' 时芯片未确认写入。');
      }
    }
    this.step = '保留配置';
    this.report('保留原有芯片配置', '正在结束 ISP 会话，请保持供电。', 97);
    if (this.modern) {
      const result = await this.command([4, 0, 0, 0x46, 0xb9, target.options], 4);
      if (result.length > 1 && result[1] !== 0x54) throw new Error('芯片未确认配置写入。');
    } else {
      await this.command([0x8d, target.options, 0xff, 0xff, 0xff], 0x8d);
    }
    await this.finish();
    if (this.profile) {
      this.report('烧录完成 · 已写入监听固件', '各块应答校验通过。程序运行后可点「验证软复位」，无需重新上电。', 100);
      return;
    }
    this.report('烧录完成', this.modern ? '所有数据块已应答，请检查板上程序。' :
      '所有数据块的应答校验和均匹配，请检查板上程序。', 100);
  }
}
