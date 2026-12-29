// SPDX-License-Identifier: GPL-3.0-or-later
import { deviceInfo } from '@kit.BasicServicesKit';
import { common } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { webview } from '@kit.ArkWeb';
import { util } from '@kit.ArkTS';
import { CH340, usbLabel } from '../isp/CH340';
import {
  selectDocuments,
  selectFolder,
  saveDocument,
  shareDocument,
  readSharedUris,
  hasIncomingUris,
  takeIncomingUris,
  loadDraft,
  saveDraft,
} from '../isp/Documents';
import { Programmer, EntryMode, ENTRY_MODES, resolveEntryMode, getChip, waitMs } from '../isp/Stc';
import { parseHex, HexImage } from '../isp/Hex';

class Request {
  op: string = '';
  zipOnly: boolean = false;
  name: string = '';
  body: string = '';
  chip: number = 0;
  boot: number = 0;
  rate: number = 0;
  soft: boolean = false;
  probe: boolean = false;
  profile: string = '';
  entryMode: string = '';
  coldVerified: boolean = false;
  autoRate: boolean = false;
  pulseMs: number = 150;
  bits: number = 8;
  parity: string = 'N';
  stop: number = 1;
}

class IDEBridge {
  listener: (msg: string) => void = (msg: string): void => {};
  post(msg: string): void {
    if (typeof msg === 'string' && msg.length <= 3000000) {
      this.listener(msg);
    }
  }
}

@Entry
@Component
struct Index {
  private controller: webview.WebviewController = new webview.WebviewController();
  private api: IDEBridge = new IDEBridge();
  private timer: number = -1;
  private foreground: boolean = true;
  private live: boolean = false;
  private occupied: string = '';
  private documents: boolean = false;
  private pending: boolean = false;
  private draftLoaded: boolean = false;
  private task: Programmer | undefined = undefined;
  private uart: CH340 | undefined = undefined;
  private session: number = 0;
  private sending: boolean = false;
  private b64: util.Base64Helper = new util.Base64Helper();

  private host: window.Window | undefined = undefined;
  private watching: boolean = false;
  private lastInsets: string = '';
  private darkUI: boolean = false;

  private onInsets = (): void => {
    const win = this.host;
    if (!win || !this.live) return;
    const edges: number[] = [0, 0, 0, 0];
    const types: window.AvoidAreaType[] = [window.AvoidAreaType.TYPE_SYSTEM,
      window.AvoidAreaType.TYPE_CUTOUT, window.AvoidAreaType.TYPE_NAVIGATION_INDICATOR];
    for (let t of types) {
      try {
        const area = win.getWindowAvoidArea(t);
        edges[0] = Math.max(edges[0], area.topRect.height);
        edges[1] = Math.max(edges[1], area.rightRect.width);
        edges[2] = Math.max(edges[2], area.bottomRect.height);
        edges[3] = Math.max(edges[3], area.leftRect.width);
      } catch (_) {}
    }
    const raw = JSON.stringify(edges);
    if (raw !== this.lastInsets) {
      this.lastInsets = raw;
      this.emit('safeArea', raw);
    }
  };

  private async bars(): Promise<void> {
    if (!this.host || deviceInfo.deviceType === '2in1') return;
    if (!canIUse('SystemCapability.WindowManager.WindowManager.Core')) return;
    const ink = this.darkUI ? '#FFFFFF' : '#162432';
    try {
      await this.host.setWindowSystemBarProperties({
        statusBarColor: '#00000000', statusBarContentColor: ink,
        navigationBarColor: '#00000000', navigationBarContentColor: ink
      });
    } catch (err) {
      console.warn('窗口未能更新系统栏外观，保留系统默认设置。');
    }
  }

  private async watchWindow(): Promise<void> {
    if (this.watching) return;
    this.watching = true;
    try {
      const win = await window.getLastWindow(this.contextOfPage());
      if (!this.live) return;
      await win.setWindowLayoutFullScreen(true);
      if (!this.live) return;
      this.host = win;
      this.onInsets();
      this.bars();
      win.on('avoidAreaChange', this.onInsets);
      win.on('windowSizeChange', this.onInsets);
    } catch (_) {
      // A non-fullscreen window can rely on the platform-provided client area.
    }
  }

  private contextOfPage(): common.UIAbilityContext {
    return this.getUIContext().getHostContext() as common.UIAbilityContext;
  }

  private emit(kind: string, first: string = '', second: string = '', number: number = 0): void {
    if (!this.live) return;
    const parts: string[] = [kind, first, second, number.toString()];
    this.controller.runJavaScript('window.djReceive && window.djReceive(...' + JSON.stringify(parts) + ')')
      .catch(() => {});
  }

  private refresh(): void {
    if (!this.live || !this.foreground) return;
    let label: string = 'USB 不可用';
    try { label = usbLabel(); } catch (_) { /* Treat enumeration failure as lost contact. */ }
    if (this.pending && label !== 'CH340 已接入') this.session++;
    this.emit('usb', label);
  }

  aboutToAppear(): void {
    this.api.listener = (msg: string): void => {
      setTimeout(() => { this.handle(msg); }, 0);
    };
    this.timer = setInterval(() => { this.refresh(); }, 1800);
  }

  onPageHide(): void {
    this.foreground = false;
    this.stopSession();
  }

  onPageShow(): void {
    this.foreground = true;
    this.refresh();
    if (this.draftLoaded) setTimeout(() => { this.flushIncoming(); }, 0);
  }

  aboutToDisappear(): void {
    this.live = false;
    try { this.host?.off('avoidAreaChange', this.onInsets); } catch (_) {}
    try { this.host?.off('windowSizeChange', this.onInsets); } catch (_) {}
    this.host = undefined;
    this.watching = false;
    this.stopSession();
    clearInterval(this.timer);
  }

  onBackPress(): boolean {
    return this.occupied === 'isp' || this.pending;
  }

  private stopSession(): void {
    this.session++;
    this.task?.cancel(); // Ignored after erase has begun.
  }

  private async flushIncoming(): Promise<void> {
    if (!this.live || !this.foreground || !this.draftLoaded || !hasIncomingUris()) return;
    if (this.documents || this.pending || this.occupied === 'isp') {
      this.emit('error', '正在执行其他操作，外部文件已暂存，请完成后重试。', 'open');
      return;
    }
    const uris = takeIncomingUris();
    if (!uris.length) return;
    this.documents = true;
    try {
      const files = await readSharedUris(uris);
      for (const doc of files) {
        for (let i = 0; i < doc.body.length; i += 48000) {
          this.emit('part', doc.body.slice(i, i + 48000));
        }
        this.emit('file', doc.name);
      }
      if (files.length) this.emit('opened', 'external');
    } catch (err) {
      this.emit('error', (err as Error).message || '无法打开外部文件。', 'open');
    } finally {
      this.documents = false;
    }
  }

  private async handle(raw: string): Promise<void> {
    let op = '';
    try {
      const req = JSON.parse(raw) as Request;
      op = req.op;
      if (op === 'ready') {
        this.live = true;
        this.lastInsets = '';
        this.watchWindow();
        this.onInsets();
        this.refresh();
        const draft = loadDraft(this.contextOfPage());
        for (let i = 0; i < draft.length; i += 32000) {
          this.emit('draftPart', draft.slice(i, i + 32000));
        }
        this.emit('draft');
        this.draftLoaded = true;
        setTimeout(() => { this.flushIncoming(); }, 0);
        return;
      }
      if (!this.live) return;
      if (op === 'palette') { this.darkUI = req.name === 'dark'; this.bars(); return; }
      if (op === 'draft') { saveDraft(this.contextOfPage(), req.body); this.emit('saved'); return; }
      if (op === 'close' && this.occupied === 'uart') { this.stopSession(); return; }
      if (op === 'cancel' && this.occupied === 'isp') { this.stopSession(); return; }
      if (!this.foreground) throw new Error('请返回应用前台操作。');
      if (op === 'send') {
        const port = this.uart;
        if (!port || this.sending) throw new Error('串口未就绪。');
        const data = this.b64.decodeSync(req.body);
        if (data.length < 1 || data.length > 512) throw new Error('每次可发送 1 至 512 字节。');
        this.sending = true;
        try {
          await port.send(data);
          this.emit('tx', req.body);
        } catch (err) {
          this.stopSession();
          throw new Error((err as Error).message);
        } finally {
          this.sending = false;
        }
        return;
      }
      if (this.documents || this.pending || this.occupied === 'isp') throw new Error('请等待当前操作完成。');
      if (op === 'open' || op === 'folder' || op === 'save' || op === 'share') {
        this.documents = true;
        try {
          if (op === 'open' || op === 'folder') {
            const files = op === 'folder' ? await selectFolder(this.contextOfPage()) :
              await selectDocuments(this.contextOfPage(), req.zipOnly === true);
            for (const doc of files) {
              for (let i = 0; i < doc.body.length; i += 48000) {
                this.emit('part', doc.body.slice(i, i + 48000));
              }
              this.emit('file', doc.name);
            }
            this.emit('opened', op);
          } else if (op === 'share') {
            const mode = await shareDocument(this.contextOfPage(), req.name, req.body);
            this.emit('shared', mode, req.name);
          } else {
            const saved = await saveDocument(this.contextOfPage(), req.name, req.body);
            this.emit('export', saved ? req.name : '');
          }
        } finally { this.documents = false; }
        return;
      }
      if (this.occupied !== '') throw new Error('串口正在使用，请先关闭串口。');
      if (op === 'connect') { await this.serial(req); return; }
      if (op === 'detect' || op === 'flash') {
        const rawMode = (req.entryMode || 'smart') as EntryMode;
        if (!ENTRY_MODES.includes(rawMode)) throw new Error('无效的烧录进入模式。');
        if (rawMode === 'key') {
          throw new Error('当前芯片型号无已验证的按键复位进 ISP 依据，未操作控制线。请使用冷启动、软复位或手动重新上电。');
        }
        if (rawMode === 'cold' && req.coldVerified !== true) {
          throw new Error('未确认兼容 DTR/RTS 断电电路，已阻止操作控制线。');
        }
      }
      if (op === 'detect') { await this.program(req); return; }
      if (op === 'flash') {
        if (req.probe === true) throw new Error('验证模式禁止写入。');
        const chip = getChip(req.chip);
        const image = parseHex(req.body, chip.capacity);
        const rawMode = (req.entryMode || 'smart') as EntryMode;
        const resolved = resolveEntryMode(rawMode, req.chip, req.soft === true, req.coldVerified === true, false);
        const modeNote = resolved === 'cold'
          ? '\n将发送 DTR/RTS 硬件冷启动脉冲（仅限兼容断电电路）。'
          : resolved === 'soft'
            ? '\n将向当前串口发送软复位指令。'
            : req.profile
              ? '\n首次写入监听固件。请等界面提示后，再开关一次单片机电源。'
              : '\n请等界面提示后手动重新上电一次。';
        const rateNote = req.autoRate === true ? ' · 自动协商速率' : (' · ' + req.rate + ' bps');
        const confirmationSession = this.session;
        this.pending = true;
        this.getUIContext().showAlertDialog({
          title: '确认覆盖原程序？',
          message: chip.name + '  ·  ' + req.name.slice(0, 80) + '  ·  ' + image.used +
            ' 字节' + rateNote + modeNote +
            '\n请确认程序适用并已备份。芯片设置可能导致 EEPROM 随擦除丢失。开始后请保持前台和供电。',
          primaryButton: { value: '取消', action: () => { this.dismiss(); } },
          secondaryButton: { value: '确认烧录', fontColor: '#B23E2B', action: () => {
            this.pending = false;
            if (confirmationSession !== this.session) {
              this.emit('error', '连接或前台状态已变化，未擦写。请重新核对设备并确认烧录。', 'flash');
              this.dismiss();
            } else if (this.foreground && this.occupied === '') this.program(req, image);
            else this.dismiss();
          } },
          cancel: () => { this.dismiss(); }
        });
      }
    } catch (err) {
      if (op === 'flash') this.pending = false;
      this.emit('error', (err as Error).message || '操作失败，请重试。', op);
    }
  }

  private dismiss(): void {
    this.pending = false;
    this.emit('idle');
  }

  private async program(req: Request, image?: HexImage): Promise<void> {
    this.occupied = 'isp';
    const token = ++this.session;
    let port: CH340 | undefined = undefined;
    let win: window.Window | undefined = undefined;
    this.emit('progress', '连接 CH340', '请允许 USB 访问，保持开发板通电。', 1);
    try {
      port = await CH340.open(req.boot);
      try {
        win = await window.getLastWindow(this.contextOfPage());
        await win.setWindowKeepScreenOn(true);
      } catch (_) {}
      if (token !== this.session || !this.foreground) throw new Error('已取消，未擦写。');
      const rawMode = (req.entryMode || 'smart') as EntryMode;
      if (!ENTRY_MODES.includes(rawMode)) throw new Error('无效的烧录进入模式。');
      const task = new Programmer(port, (label: string, detail: string, value: number) => {
        this.emit('progress', label, detail, value);
      }, req.chip, req.boot, req.rate, req.soft === true, req.profile || '', req.probe === true, {
        entryMode: rawMode,
        coldVerified: req.coldVerified === true,
        autoRate: req.autoRate === true,
        pulseMs: req.pulseMs || 150,
      });
      this.task = task;
      await task.run(image);
      this.emit('ispDiagnostic', task.diagnostic());
      this.emit('target', task.detectedProfile, task.acknowledged ? 'ack' : '');
      this.emit('targetInfo', JSON.stringify(task.result()));
    } catch (err) {
      const detail = (err as Error).message || '检查 USB 连接及供电。';
      const stage = this.task?.failStage || '连接 CH340';
      this.emit('ispDiagnostic', this.task?.diagnostic() || '连接 CH340 失败，未进入握手。');
      this.emit('error', stage + ' · ' + detail + (this.task?.writing ?
        ' 原程序可能不完整，请检查连接后重新烧录。' : ''), 'isp');
    } finally {
      port?.close();
      this.task = undefined;
      try { if (win) await win.setWindowKeepScreenOn(false); } catch (_) {}
      this.occupied = '';
      this.emit('idle');
      this.refresh();
    }
  }

  private async serial(req: Request): Promise<void> {
    this.occupied = 'uart';
    const token = ++this.session;
    let port: CH340 | undefined = undefined;
    try {
      port = await CH340.open(req.rate, req.bits, req.parity, req.stop, true);
      if (token !== this.session || !this.foreground) return;
      this.uart = port;
      this.emit('connected');
      while (token === this.session) {
        const bytes = await port.receive(60);
        if (bytes.length !== 0 && token === this.session) this.emit('rx', this.b64.encodeToStringSync(bytes));
      }
    } finally {
      this.uart = undefined;
      while (this.sending) await waitMs(10);
      port?.close();
      this.occupied = '';
      this.emit('closed');
      this.refresh();
    }
  }

  build() {
    Column() {
      Web({ src: $rawfile('index.html'), controller: this.controller })
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .fileAccess(false)
        .zoomAccess(false)
        .javaScriptProxy({ object: this.api, name: 'djDevice', methodList: ['post'], controller: this.controller })
        .onOverrideUrlLoading((request: WebResourceRequest): boolean => {
          return !request.getRequestUrl().startsWith('resource://rawfile/index.html');
        })
        .onPageEnd(() => {
          this.live = true;
          this.emit('native');
          this.refresh();
        })
        .width('100%').height('100%')
    }.width('100%').height('100%')
  }
}
