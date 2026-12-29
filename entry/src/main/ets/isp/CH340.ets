// USB Host, not a /dev/tty path. Only WCH 1A86:7523 is supported.
// Register sequence based on usb-serial-for-android's Ch34xSerialDriver (MIT).
import { usbManager } from '@kit.BasicServicesKit';
import { Link, waitMs, UART_RATES } from './Stc';

export function findBridges(): usbManager.USBDevice[] {
  try {
    return usbManager.getDevices().filter((d: usbManager.USBDevice) =>
      d.vendorId === 0x1a86 && d.productId === 0x7523);
  } catch (err) {
    throw new Error('无法枚举 USB 设备，请检查 OTG 连接。');
  }
}

export function usbLabel(): string {
  const found = findBridges();
  if (found.length === 1) return 'CH340 已接入';
  if (found.length > 1) return '请只接一块板';
  return '等待 CH340';
}

export class CH340 implements Link {
  private dev: usbManager.USBDevice;
  private pipe: usbManager.USBDevicePipe;
  private iface: usbManager.USBInterface;
  private input: usbManager.USBEndpoint;
  private output: usbManager.USBEndpoint;
  private claimed: boolean = false;
  private closed: boolean = false;
  private linesTouched: boolean = false;
  private lastCheck: number = 0;

  private constructor(dev: usbManager.USBDevice, iface: usbManager.USBInterface,
    input: usbManager.USBEndpoint, output: usbManager.USBEndpoint) {
    this.dev = dev;
    this.iface = iface;
    this.input = input;
    this.output = output;
    try {
      this.pipe = usbManager.connectDevice(dev);
    } catch (err) {
      throw new Error('无法连接 CH340，请检查 USB 授权与连接。');
    }
  }

  static async open(rate: number = 2400, dataBits: number = 8, parity: string = 'N', stopBits: number = 1, serial: boolean = false): Promise<CH340> {
    const list = findBridges();
    if (list.length === 0) throw new Error('未发现 CH340（1A86:7523）。请接入 OTG 数据线，并退出其他串口应用。');
    if (list.length > 1) throw new Error('发现多块 CH340。为防写错，请只接目标开发板。');
    const dev = list[0];
    let allowed: boolean;
    try {
      allowed = usbManager.hasRight(dev.name) || await usbManager.requestRight(dev.name);
    } catch (err) {
      throw new Error('申请 USB 授权失败，请重新连接 CH340。');
    }
    if (!allowed) throw new Error('未获 USB 访问授权，请重试并允许连接。');
    for (const cfg of dev.configs) {
      for (const iface of cfg.interfaces) {
        let input: usbManager.USBEndpoint | undefined;
        let output: usbManager.USBEndpoint | undefined;
        for (const ep of iface.endpoints) {
          if ((ep.attributes & 3) !== 2) continue;
          if ((ep.address & 128) === 128) input = ep;
          else output = ep;
        }
        if (input && output) {
          const port = new CH340(dev, iface, input, output);
          try {
            if (usbManager.claimInterface(port.pipe, iface, true) !== 0) {
              throw new Error('串口被占用，请退出 Serial USB Terminal 并重新插线。');
            }
            port.claimed = true;
            await port.init(rate, dataBits, parity, stopBits, serial);
            return port;
          } catch (err) {
            port.close();
            throw new Error((err as Error).message || '无法打开 CH340，请检查授权并重新插线。');
          }
        }
      }
    }
    throw new Error('找不到 CH340 的 USB 数据端点。');
  }

  private async control(request: number, value: number, index: number, size: number = 0): Promise<Uint8Array> {
    const data = new Uint8Array(size);
    const args: usbManager.USBDeviceRequestParams = {
      bmRequestType: size > 0 ? 0xc0 : 0x40, bRequest: request, wValue: value,
      wIndex: index, wLength: size, data: data
    };
    let count: number;
    try {
      count = await usbManager.usbControlTransfer(this.pipe, args, 800);
    } catch (err) {
      throw new Error('CH340 控制传输异常 · USB ' + request.toString(16) + '，请检查连接。');
    }
    if (count !== size) throw new Error('CH340 控制传输不完整 · USB ' + request.toString(16) + '，请重新插线。');
    return data;
  }

  async setRate(rate: number): Promise<void> {
    if (!UART_RATES.includes(rate)) throw new Error('不支持此波特率。');
    let factor = Math.floor(1532620800 / rate);
    let div = 3;
    while (factor > 0xfff0 && div > 0) {
      factor >>= 3;
      div--;
    }
    if (factor > 0xfff0 || factor < 1) throw new Error('波特率超出范围。');
    const reload = 65536 - factor;
    await this.control(0x9a, 0x1312, (reload & 0xff00) | 0x80 | div);
    await this.control(0x9a, 0x0f2c, reload & 255);
  }

  private async init(rate: number, bits: number, parity: string, stop: number, serial: boolean): Promise<void> {
    if (![6, 7, 8].includes(bits) || !['N', 'O', 'E'].includes(parity) || ![1, 2].includes(stop)) {
      throw new Error('串口帧参数无效。');
    }
    const format = 0xc0 | (bits - 5) | (stop === 2 ? 4 : 0) | (parity === 'O' ? 8 : (parity === 'E' ? 24 : 0));
    await this.control(0x5f, 0, 0, 2);
    await this.control(0xa1, 0, 0);
    await this.setRate(rate);
    await this.control(0x95, 0x2518, 0, 2);
    await this.control(0x9a, 0x2518, format);
    await this.control(0x95, 0x0706, 0, 2);
    await this.control(0xa1, 0x501f, 0xd90a);
    await this.setRate(rate);
    await this.control(0xa4, 0xffff, 0);
    await this.control(0x95, 0x0706, 0, 2);
    await this.control(0x9a, 0x2518, format);
    if (serial) return;
    // Drop leftover bytes before a new session. Never reuse an old ACK.
    for (let i = 0; i < 8; i++) {
      if ((await this.receive(20)).length === 0) break;
    }
  }

  async evenParity(): Promise<void> {
    await this.control(0x9a, 0x2518, 0xdb);
  }

  // CH340 modem control (request 0xA4): bit 5 = DTR# (active-low), bit 6 = RTS# (active-low).
  // Calling this on an unknown board is gated by the caller; never invoke blindly.
  private async setModemLines(dtrLow: boolean, rtsLow: boolean): Promise<void> {
    if (this.closed) throw new Error('串口已关闭。');
    const mask = (dtrLow ? 0x20 : 0) | (rtsLow ? 0x40 : 0);
    if (mask !== 0) this.linesTouched = true;
    const wValue = (~mask) & 0xffff;
    await this.control(0xa4, wValue, 0);
  }

  async safeLines(): Promise<void> {
    if (this.closed || !this.linesTouched) return;
    try {
      await this.control(0xa4, 0xffff, 0);
      this.linesTouched = false;
    } catch (err) {
      throw new Error('无法确认控制线已恢复空闲，请检查 USB 连接与单片机供电。');
    }
  }

  // High-side power-cut pulse for compatible DTR#/RTS# circuits:
  // DTR#=HIGH + RTS#=LOW opens the power switch, restoring DTR#=HIGH + RTS#=HIGH powers the MCU back on.
  async coldStart(pulseMs: number = 150): Promise<void> {
    if (this.closed) throw new Error('串口已关闭。');
    const hold = Math.max(100, Math.min(600, Math.round(pulseMs)));
    try {
      await this.setModemLines(false, true);
      await waitMs(hold);
    } finally {
      await this.safeLines();
    }
  }

  async send(bytes: Uint8Array): Promise<void> {
    if (this.closed) throw new Error("串口已关闭。");
    let n: number;
    try {
      n = await usbManager.bulkTransfer(this.pipe, this.output, bytes, 1500);
    } catch (err) {
      throw new Error('CH340 发送失败，请检查 USB 连接和供电。');
    }
    if (n !== bytes.length) throw new Error('CH340 发送中断，检查 USB 数据线和供电。');
  }

  async receive(ms: number): Promise<Uint8Array> {
    const buf = new Uint8Array(this.input.maxPacketSize || 32);
    const start = Date.now();
    let count: number;
    try {
      count = await usbManager.bulkTransfer(this.pipe, this.input, buf, ms);
    } catch (err) {
      throw new Error('CH340 接收失败，请检查 USB 连接和供电。');
    }
    if (count > 0) return buf.slice(0, count);
    // Some host drivers report a read timeout as -1. Check attachment
    // separately; the caller enforces a finite deadline on every command.
    if (start - this.lastCheck > 450) {
      this.lastCheck = start;
      const connected = findBridges().some((d: usbManager.USBDevice) =>
        d.name === this.dev.name && d.devAddress === this.dev.devAddress && d.busNum === this.dev.busNum);
      if (!connected) throw new Error('USB 已断开。保持 CH340 供电，只重启单片机。');
    }
    if (Date.now() - start < 5) await waitMs(5);
    return new Uint8Array(0);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      if (this.claimed) usbManager.releaseInterface(this.pipe, this.iface);
    } catch (_) {
      console.warn('CH340 接口释放失败，将继续关闭 USB 连接。');
    }
    try {
      usbManager.closePipe(this.pipe);
    } catch (_) {
      console.warn('CH340 连接关闭失败，请检查设备是否已移除。');
    }
  }
}
