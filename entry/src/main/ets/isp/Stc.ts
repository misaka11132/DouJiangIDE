// STC89 / STC89A UART ISP. Protocol adapted from grigorig/stcgal (MIT).
// The default preserves the original 2400 bps handshake and transfer.
// See THIRD_PARTY.txt. No attempt to read back protected program memory.
import { HexImage, CAPACITY } from './Hex';

export type EntryMode = 'smart' | 'cold' | 'soft' | 'key' | 'manual';

export interface ProgrammerOptions {
  entryMode?: EntryMode;
  coldVerified?: boolean;
  autoRate?: boolean;
  pulseMs?: number;
}

export interface TargetResult {
  id: number;
  name: string;
  version: string;
  hz: number;
  clockMode: string;
  profile: string;
  boot: number;
  rate: number;
  entryMode: 'cold' | 'soft' | 'manual';
  coldOk: boolean;
  fallbackCount: number;
  ack: boolean;
  verified: boolean;
  totalBlocks: number;
  verifiedBlocks: number;
}

export interface BaudTiming {
  ok: boolean;
  factor: number;
  div: number;
  reload: number;
  error: number;
}

export interface Link {
  send(bytes: Uint8Array): Promise<void>;
  receive(ms: number): Promise<Uint8Array>;
  setRate(rate: number): Promise<void>;
  evenParity(): Promise<void>;
  coldStart?(pulseMs?: number): Promise<void>;
  safeLines?(): Promise<void>;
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
export const ENTRY_MODES: EntryMode[] = ['smart', 'cold', 'soft', 'key', 'manual'];

// Current STC89 series ROM bootloaders only enter ISP on power-up cold start
// (or opt-in firmware soft reset). Warm RST pin reset does not enter ISP.
export function supportsKeyReset(_chipId: number): boolean {
  return false;
}

export function baudTiming(hz: number, options: number, modern: boolean, rate: number): BaudTiming {
  const factor = modern || (options & 1) !== 0 ? 32 : 16;
  const div = Math.round(hz / rate / factor);
  const actual = div > 0 ? hz / factor / div : 0;
  const error = rate > 0 ? Math.abs(actual / rate - 1) : 1;
  const ok = div >= 2 && div <= 65535 && error <= 0.03;
  return { ok, factor, div, reload: 65536 - div, error };
}

export function planRates(hz: number, options: number, modern: boolean, boot: number, preferred: number = 0): number[] {
  const feasible = ISP_RATES.filter((r) => r >= boot && baudTiming(hz, options, modern, r).ok).reverse();
  const list: number[] = [];
  if (preferred >= boot && feasible.includes(preferred)) list.push(preferred);
  for (const r of feasible) {
    if (!list.includes(r)) list.push(r);
  }
  const capped = list.slice(0, 5);
  if (feasible.includes(boot) && !capped.includes(boot)) {
    if (capped.length >= 5) capped[capped.length - 1] = boot;
    else capped.push(boot);
  }
  return capped;
}

export function resolveEntryMode(mode: EntryMode, chipId: number, soft: boolean, coldVerified: boolean, probe: boolean): 'cold' | 'soft' | 'manual' {
  if (mode === 'key') {
    if (!supportsKeyReset(chipId)) {
      throw new Error('当前芯片型号无已验证的按键复位进 ISP 依据，未操作控制线。请使用冷启动、软复位或手动重新上电。');
    }
    return 'manual';
  }
  if (probe || mode === 'soft') return soft ? 'soft' : 'manual';
  if (mode === 'cold') return 'cold';
  if (mode === 'manual') return 'manual';
  // Smart mode: never pulse modem control lines on an unverified/unknown board.
  if (soft) return 'soft';
  if (coldVerified) return 'cold';
  return 'manual';
}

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
  private entryMode: EntryMode;
  private coldVerified: boolean;
  private autoRate: boolean;
  private pulseMs: number;
  private coldTested: boolean = false;
  private coldFallback: boolean = false;
  private syncSent: number = 0;
  private syncReceived: number = 0;
  private syncStarted: number = 0;
  private syncElapsed: number = 0;
  detectedProfile: string = '';
  detectedId: number = 0;
  detectedVersion: string = '';
  detectedHz: number = 0;
  detectedClockMode: string = '';
  negotiatedBoot: number;
  negotiatedRate: number;
  usedEntryMode: 'cold' | 'soft' | 'manual' = 'manual';
  fallbackCount: number = 0;
  fallbackLog: string[] = [];
  totalBlocks: number = 0;
  verifiedBlocks: number = 0;
  verified: boolean = false;
  failStage: string = '';
  acknowledged: boolean = false;
  private boot: number;
  private rate: number;
  private expected: Chip;

  constructor(io: Link, report: Report, id: number = 0xf002, boot: number = 2400, rate: number = 2400,
    soft: boolean = false, profile: string = '', probe: boolean = false, opts: ProgrammerOptions = {}) {
    this.expected = getChip(id);
    if (!BOOT_RATES.includes(boot) || !ISP_RATES.includes(rate)) throw new Error('ISP 波特率无效。');
    if ((soft || profile !== '') && (id !== 0xf002 || boot !== 2400)) throw new Error('软复位仅支持 STC89C52RC，握手波特率为 2400。');
    if (probe && !soft) throw new Error('验证需要串口触发。');
    if (profile && !['11x12', '11x6', '12x12', '12x6'].includes(profile)) throw new Error('无效的软复位时钟设置。');
    const mode: EntryMode = opts.entryMode && ENTRY_MODES.includes(opts.entryMode) ? opts.entryMode : 'smart';
    if (opts.entryMode && !ENTRY_MODES.includes(opts.entryMode)) throw new Error('无效的烧录进入模式。');
    this.entryMode = mode;
    this.coldVerified = opts.coldVerified === true;
    this.autoRate = opts.autoRate === true;
    const rawPulse = typeof opts.pulseMs === 'number' && Number.isFinite(opts.pulseMs) ? Math.round(opts.pulseMs) : 150;
    this.pulseMs = Math.max(100, Math.min(600, rawPulse));
    this.usedEntryMode = resolveEntryMode(mode, id, soft, this.coldVerified, probe);
    this.probe = probe;
    this.soft = soft;
    this.profile = profile;
    this.boot = boot;
    this.rate = rate;
    this.negotiatedBoot = boot;
    this.negotiatedRate = rate;
    this.io = io;
    this.report = report;
  }

  result(): TargetResult {
    return {
      id: this.detectedId,
      name: this.detectedId ? getChip(this.detectedId).name : '',
      version: this.detectedVersion,
      hz: this.detectedHz,
      clockMode: this.detectedClockMode,
      profile: this.detectedProfile,
      boot: this.negotiatedBoot,
      rate: this.negotiatedRate,
      entryMode: this.usedEntryMode,
      coldOk: this.usedEntryMode === 'cold' && !this.coldFallback && this.verified && this.detectedId === this.expected.id,
      fallbackCount: this.fallbackCount,
      ack: this.acknowledged,
      verified: this.verified,
      totalBlocks: this.totalBlocks,
      verifiedBlocks: this.verifiedBlocks,
    };
  }

  // Only protocol counters and controlled labels. No USB identifiers, paths, payloads or raw exceptions.
  diagnostic(): string {
    const elapsed = this.syncElapsed || (this.syncStarted ? Date.now() - this.syncStarted : 0);
    const cold = this.usedEntryMode === 'cold'
      ? ' · RTS# 低脉冲设定 ' + this.pulseMs + ' ms' + (this.coldFallback ? ' · 已转手动等待' : '') : '';
    return this.expected.name + ' · ' + this.usedEntryMode + cold +
      '\n阶段 ' + (this.failStage || (this.verified ? '完成' : this.step)) +
      ' · 握手 ' + this.boot + ' bps · ' + elapsed + ' ms · 同步发送 ' + this.syncSent +
      ' 次 · 收到 ' + this.syncReceived + ' B · ' + (this.detectedId ? '已识别 ' + hex(this.detectedId) : '无有效引导帧') +
      '\n下载' + (this.autoRate ? '自动' : '指定') + ' · 起始请求 ' + this.rate +
      ' bps · 降速 ' + this.fallbackCount + ' 次 · 已确认 ' + this.verifiedBlocks + '/' + this.totalBlocks + ' 块';
  }

  cancel(): void {
    if (!this.writing) this.stopped = true;
  }

  private check(): void {
    if (this.stopped) throw new Error('已取消，未擦写。');
  }

  private async drainQuietly(): Promise<void> {
    for (let i = 0; i < 3; i++) {
      const extra = await this.io.receive(15);
      if (extra.length === 0) break;
    }
  }

  private async sync(): Promise<Target> {
    this.check();
    if (this.usedEntryMode === 'cold') {
      if (!this.coldVerified) throw new Error('未确认兼容 DTR/RTS 断电电路，未操作控制线。');
      if (typeof this.io.coldStart !== 'function') {
        throw new Error('当前连接不支持 DTR/RTS 控制线操作，未擦写。请改用软复位或手动重新上电。');
      }
      this.step = '冷启动连接';
      this.report('执行 DTR/RTS 自动冷启动', '仅适用于兼容断电电路，正在发送短断电脉冲（' + this.pulseMs + ' ms）。未擦写。', 2);
      this.check();
      this.coldTested = true;
      await this.io.coldStart(this.pulseMs);
      this.check();
      this.step = '等待 STC 引导应答';
    } else if (this.soft) {
      this.step = '软复位连接';
      this.report('尝试串口软复位', this.probe ? '只验证免按键进入 ISP，请勿手动重启。不会擦写。' : '已请求监听程序复位，请保持供电。', 2);
      this.check();
      await this.io.send(new Uint8Array(SOFT_ISP));
      // At 2400 8N1, allow ~34 ms for the trigger to leave the CH340.
      await waitMs(52);
      this.check();
    } else if (this.profile) {
      this.step = '等待上电';
      this.report('首次写入 · 请重新上电一次', '现在关、开一次单片机电源，保持 CH340 连接。等待 25 秒，识别型号、时钟后才会擦写。', 3);
    } else {
      this.step = '等待上电';
      this.report('请将单片机断电再上电', '25 秒内重启 C51 电源。保持 CH340 和 USB 连接，无需按复位键。', 3);
    }
    const began = Date.now();
    this.syncStarted = began;
    const deadline = began + (this.probe ? 2500 : (this.usedEntryMode === 'cold' ? 10000 : 25000));
    let marker = false;
    let inFrame = false;
    let fallback = false;
    let partial = 0;
    const pulse = new Uint8Array([0x7f]);
    while (Date.now() < deadline) {
      this.check();
      const start = Date.now();
      if (this.usedEntryMode === 'cold' && !fallback && !this.rx.pending() && start - began >= 2500) {
        fallback = true;
        this.coldFallback = true;
        this.report('未收到自动冷启动应答', '请确认板载具备兼容 DTR/RTS 断电电路及跳帽，或现在手动开关一次单片机电源。未擦写。', 3);
        this.check();
      } else if (this.soft && !this.probe && !fallback && !this.rx.pending() && deadline - start < 23400) {
        fallback = true;
        this.report(this.acknowledged ? '监听已应答，尚未进入 ISP' : '尚未收到 STC 握手帧',
          '已切换为手动等待。现在关、开一次单片机电源，保持 CH340 连接。', 3);
        this.check();
      }
      if (!this.rx.pending()) {
        await this.io.send(pulse);
        this.syncSent++;
        if (this.usedEntryMode === 'cold' && this.syncSent === 1)
          this.report(this.step, '已发出恢复供电指令，正在以 ' + this.boot + ' bps 探测引导帧。', 3);
      }
      const chunk = await this.io.receive(32);
      this.syncReceived += chunk.length;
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
        this.syncElapsed = Date.now() - began;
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
    if (this.usedEntryMode === 'cold') {
      const reason = this.syncReceived ? '收到数据但无有效引导帧，请核对晶振、串口接线与握手速率。' :
        '串口未收到数据，请检查兼容断电电路、跳帽和外设倒灌。';
      throw new Error('DTR/RTS 自动冷启动未等到 STC 应答，未擦写。' + reason + '可改用手动重新上电只检测。');
    }
    if (this.acknowledged) throw new Error('收到监听应答，但未等到 STC 握手帧。请检查 ISP 设置或手动重上电。未擦写。');
    if (this.probe) throw new Error('未等到 STC 握手帧。确认已写入含监听的固件，检查时钟与串口占用。验证未擦写。');
    if (this.profile && !this.soft) throw new Error('首次写入超时，未擦写。确认 CH340 保持连接，在提示后仅开关单片机电源。');
    throw new Error('未等到 STC 应答，未擦写。检查电源、串口跳帽与连接，关闭其他串口应用后重试。');
  }

  private async command(request: number[], expected: number, timeout: number = 2200,
    transition: boolean = false, targetRate: number = this.rate): Promise<Uint8Array> {
    this.check();
    const frame = hostFrame(new Uint8Array(request), this.modern);
    await this.io.send(frame);
    if (transition && this.boot !== targetRate) {
      await waitMs(100);
      await this.io.setRate(targetRate);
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

  private async handshakeAt(t: Target, rate: number, timing: BaudTiming): Promise<void> {
    const hi = timing.reload >> 8;
    const lo = timing.reload & 255;
    if (this.modern) {
      const wait = t.hz < 10000000 ? 0x83 : (t.hz < 30000000 ? 0x82 : 0x81);
      await this.command([1, hi, lo, wait], 1, 2200, false, rate);
      if (this.boot !== rate) await this.io.setRate(rate);
      await waitMs(120);
      await this.command([5, 0, 0, 0x46, 0xb9], 5, 2200, false, rate);
    } else {
      const wait = t.hz < 5000000 ? 0x83 :
        (t.hz < 10000000 ? 0x82 : (t.hz < 20000000 ? 0x81 : 0x80));
      const test = (timing.div * 2) & 255;
      await this.command([0x8f, hi, lo, 255 - hi, test, 0xa0, wait], 0x8f, 2200, true, rate);
      if (this.boot !== rate) await this.io.setRate(this.boot);
      await this.command([0x8e, hi, lo, 255 - hi, test, 0xa0], 0x8e, 2200, true, rate);
      for (let i = 0; i < 4; i++) {
        await this.command([0x80, 0, 0, 0x36, 1, t.id >> 8, t.id & 255], 0x80, 2200, false, rate);
      }
    }
  }

  private async prepare(t: Target): Promise<void> {
    this.step = '握手';
    const candidates = this.autoRate
      ? planRates(t.hz, t.options, this.modern, this.boot, this.rate)
      : [this.rate];
    if (!candidates.length) {
      throw new Error('串口时钟误差过大，未擦写。');
    }
    this.report('已识别芯片，正在确认通信', t.info() + (this.autoRate ? ' · 自动协商 ' + candidates[0] + ' bps' : ''), 7);
    if (this.modern) await this.io.evenParity();
    let lastErr: Error | undefined = undefined;
    for (let i = 0; i < candidates.length; i++) {
      this.check();
      const cand = candidates[i];
      const timing = baudTiming(t.hz, t.options, this.modern, cand);
      if (!timing.ok) {
        if (!this.autoRate) throw new Error('串口时钟误差过大，未擦写。');
        continue;
      }
      if (i > 0) {
        this.report('速率协商降级', '正在尝试 ' + cand + ' bps（第 ' + (i + 1) + '/' + candidates.length + ' 档）。未擦写。', 8);
      } else {
        this.report('正在确认下载速率', cand + ' bps' + (this.autoRate ? '（自动协商）' : '（手动指定）'), 8);
      }
      try {
        await this.handshakeAt(t, cand, timing);
        this.negotiatedRate = cand;
        return;
      } catch (err) {
        if (this.stopped) throw err;
        lastErr = err as Error;
        if (!this.autoRate || i === candidates.length - 1) throw lastErr;
        this.fallbackCount++;
        this.fallbackLog.push(cand + ' bps: ' + (lastErr.message || '失败'));
        if (cand !== this.boot) await this.io.setRate(this.boot);
        this.rx = new Receiver();
        await this.drainQuietly();
        await waitMs(40);
      }
    }
    throw lastErr || new Error('速率协商失败，未擦写。');
  }

  private async finish(): Promise<void> {
    await this.io.send(hostFrame(new Uint8Array([this.modern ? 0xff : 0x82]), this.modern));
    await waitMs(100);
  }

  async run(image?: HexImage): Promise<void> {
    try {
      await this.execute(image);
    } catch (err) {
      if (!this.failStage) this.failStage = this.step || '连接';
      throw err;
    } finally {
      if (this.coldTested && this.io.safeLines) {
        try {
          await this.io.safeLines();
        } catch (err) {
          this.failStage = '控制线恢复失败';
          throw err;
        }
      }
    }
  }

  private async execute(image?: HexImage): Promise<void> {
    if (image && this.probe) throw new Error('验证模式禁止写入。');
    if (image && (image.bytes.length > CAPACITY || image.bytes.length < 512 ||
      image.bytes.length % 512 !== 0 || image.length > image.bytes.length || image.used < 1)) {
      throw new Error('固件长度异常，未擦写。');
    }
    if (image && image.bytes.length > this.expected.capacity) throw new Error('文件超过所选芯片容量，未擦写。');
    const target = await this.sync();
    this.step = '核对型号和时钟';
    this.detectedProfile = target.clockProfile();
    this.detectedId = target.id;
    this.detectedVersion = target.version;
    this.detectedHz = target.hz;
    this.detectedClockMode = target.modern ? '' : ((target.options & 1) ? '12T' : '6T');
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
      this.verified = true;
      const rateNote = ' · ' + this.negotiatedRate + ' bps' +
        (this.fallbackCount ? '（降速 ' + this.fallbackCount + ' 次）' : '');
      if (this.probe) {
        this.report(this.acknowledged ? '监听与 ISP 验证通过，未擦写' : '已进入 ISP，未擦写',
          (this.acknowledged ? '' : '未见监听标记，旧版固件也可能如此。') + this.detail + rateNote, 100);
      } else {
        this.report(this.result().coldOk ? '检测与冷启动通过，未擦写' : '检测通过，未擦写',
          this.detail + rateNote, 100);
      }
      return;
    }

    // Explicit pre-erase recheck immediately before entering the irreversible write phase.
    this.step = '擦写前复核';
    this.check();
    const detectedChip = getChip(target.id);
    if (this.probe || image.bytes.length > detectedChip.capacity || image.bytes.length % 512 !== 0) {
      throw new Error('擦写前复核未通过，已中止且未擦写。');
    }
    const bytes = image.bytes;
    this.totalBlocks = bytes.length / 128;
    this.verifiedBlocks = 0;
    this.report('擦写前复核通过', detectedChip.name + ' · ' + this.negotiatedRate + ' bps · ' + image.used + ' B', 10);
    this.check();

    // Past this point, do not start a second download, change baud or interrupt a write.
    this.writing = true;
    this.step = '擦除';
    this.report('正在擦除程序区', '保持应用在前台，请勿断电或拔线。', 12);
    if (this.modern) {
      await this.command([3, 0, 0, 0x46, 0xb9], 3, 8000);
    } else {
      await this.command([0x84, bytes.length / 256, 0x33, 0x33, 0x33, 0x33, 0x33, 0x33], 0x80, 8000);
    }

    for (let off = 0; off < bytes.length; off += 128) {
      this.step = '写入 0x' + hex(off).padStart(4, '0');
      const n = off / 128 + 1;
      this.report('正在烧录 ' + n + ' / ' + this.totalBlocks,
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
      this.verifiedBlocks++;
    }
    this.step = '写后校验与保留配置';
    if (this.verifiedBlocks !== this.totalBlocks) {
      throw new Error('写后块校验计数异常（' + this.verifiedBlocks + '/' + this.totalBlocks + '）。');
    }
    this.report('保留原有芯片配置', '写后块校验 ' + this.verifiedBlocks + '/' + this.totalBlocks + '，正在结束 ISP 会话。', 97);
    if (this.modern) {
      const result = await this.command([4, 0, 0, 0x46, 0xb9, target.options], 4);
      if (result.length > 1 && result[1] !== 0x54) throw new Error('芯片未确认配置写入。');
    } else {
      await this.command([0x8d, target.options, 0xff, 0xff, 0xff], 0x8d);
    }
    await this.finish();
    this.verified = true;
    const summary = '已按 ' + this.negotiatedRate + ' bps 完成（' + this.verifiedBlocks + '/' + this.totalBlocks +
      ' 块应答校验一致；受保护芯片不支持回读）';
    if (this.profile) {
      this.report('烧录完成 · 已写入监听固件', summary + '。程序运行后可点「验证软复位」，无需重新上电。', 100);
      return;
    }
    this.report('烧录完成', summary + '。请检查板上程序。', 100);
  }
}
