import { common } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { CH340, usbLabel } from '../isp/CH340';
import { pickHex, Firmware } from '../isp/Firmware';
import { Programmer } from '../isp/Stc';

const INK = '#102E31';
const MUTED = '#486364';
const TEAL = '#006955';
const BG = '#F1F5F4';
const ALERT = '#AC391F';

@Entry
@Component
struct Index {
  @State private bridge: string = '等待 CH340';
  @State private title: string = '准备连接';
  @State private hint: string = '用 USB 数据线接入普中 A2，退出其他串口应用。可直接选择文件，也可先点「只检测芯片」。';
  @State private percent: number = 0;
  @State private fileName: string = '';
  @State private summary: string = '';
  @State private busy: boolean = false;
  @State private picking: boolean = false;
  @State private canCancel: boolean = false;
  @State private failed: boolean = false;
  @State private detected: string = '';
  @State private confirming: boolean = false;
  private firmware: Firmware | undefined = undefined;
  private device: Programmer | undefined = undefined;
  private pollTimer: number = -1;

  private refresh(): void {
    if (this.busy) return;
    try {
      this.bridge = usbLabel();
    } catch (_) {
      this.bridge = 'USB 不可用';
    }
  }

  aboutToAppear(): void {
    this.refresh();
    this.pollTimer = setInterval(() => { this.refresh(); }, 1800);
  }

  aboutToDisappear(): void {
    clearInterval(this.pollTimer);
    this.device?.cancel();
  }

  onBackPress(): boolean {
    return this.busy;
  }

  private uiContext(): common.UIAbilityContext {
    return this.getUIContext().getHostContext() as common.UIAbilityContext;
  }

  private async selectFile(): Promise<void> {
    if (this.picking || this.busy || this.confirming) return;
    this.picking = true;
    try {
      const item = await pickHex(this.uiContext());
      if (!item) return;
      this.firmware = item;
      this.fileName = item.name;
      this.summary = item.image.used + ' B 有效数据   ·   0000–' +
        (item.image.length - 1).toString(16).toUpperCase().padStart(4, '0') +
        'H   ·   已校验';
      this.percent = 0;
      this.failed = false;
      this.detected = '';
      this.title = '文件已就绪';
      this.hint = '点击「开始烧录」并确认，看到上电提示后再拨动开发板电源。';
    } catch (err) {
      this.firmware = undefined;
      this.fileName = '';
      this.summary = '';
      this.percent = 0;
      this.detected = '';
      this.title = '没有载入固件';
      this.failed = true;
      this.hint = (err as Error).message || '请从本地文件中选择 HEX 程序。';
    } finally {
      this.picking = false;
    }
  }

  private confirm(): void {
    if (!this.firmware || this.busy || this.picking || this.confirming) return;
    this.confirming = true;
    this.getUIContext().showAlertDialog({
      title: '确认覆盖原程序？',
      message: '将写入「' + this.firmware.name +
        '」。原程序会被覆盖，EEPROM 也可能随芯片配置被清除。确认固件适用于这块板，并确保已有备份。',
      primaryButton: { value: '取消', action: () => { this.confirming = false; } },
      secondaryButton: { value: '确认烧录', fontColor: ALERT, action: () => {
        this.confirming = false;
        this.start(true);
      } },
      cancel: () => { this.confirming = false; }
    });
  }

  private async start(write: boolean): Promise<void> {
    if (this.busy || this.picking || this.confirming || (write && !this.firmware)) return;
    this.busy = true;
    this.failed = false;
    this.percent = 0;
    this.canCancel = false;
    this.detected = '';
    this.title = '正在打开 CH340';
    this.hint = '请允许 USB 访问，暂时保持开发板通电。';
    let port: CH340 | undefined = undefined;
    let win: window.Window | undefined = undefined;
    try {
      port = await CH340.open();
      this.bridge = 'CH340 已连接';
      try {
        win = await window.getLastWindow(this.uiContext());
        await win.setWindowKeepScreenOn(true);
      } catch (_) {
        // Some form factors do not implement this window flag.
      }
      const task = new Programmer(port, (label: string, detail: string, value: number) => {
        this.title = label;
        this.hint = detail;
        this.percent = value;
        this.canCancel = value < 12;
        if (this.device) this.detected = this.device.detail;
      });
      this.device = task;
      if (write && this.firmware) await task.run(this.firmware.image);
      else await task.run();
    } catch (err) {
      const message = (err as Error).message || '请检查 USB 授权、连接和供电。';
      const changed = this.device?.writing === true;
      const canceled = message.startsWith('已取消');
      this.failed = !canceled;
      this.title = changed ? '未能确认烧录完成' : (canceled ? '已取消' : '未擦写芯片');
      this.hint = message + (changed ? ' 原程序可能不完整，请检查连接并重新烧录。' : '');
      if (!changed) this.percent = 0;
    } finally {
      port?.close();
      this.device = undefined;
      this.canCancel = false;
      try {
        if (win) await win.setWindowKeepScreenOn(false);
      } catch (_) {
        // Window might have been closed already.
      }
      this.busy = false;
      this.refresh();
    }
  }

  @Builder
  heading() {
    Row({ space: 12 }) {
      Image($r('app.media.chip')).width(50).height(50)
      Column({ space: 3 }) {
        Text($r('app.string.app_name')).fontSize(25).fontColor(INK).fontWeight(FontWeight.Bold)
        Text('普中 A2   ·   STC89C52RC').fontColor(MUTED).fontSize(13)
      }.alignItems(HorizontalAlign.Start).layoutWeight(1)
      Text(this.bridge)
        .fontSize(13).fontWeight(FontWeight.Medium)
        .fontColor(this.bridge.startsWith('CH340') ? TEAL : '#805312')
        .backgroundColor(this.bridge.startsWith('CH340') ? '#D5F0E6' : '#FBEAC9')
        .borderRadius(18).padding({ left: 12, right: 12, top: 8, bottom: 8 })
    }.width('100%').margin({ bottom: 6 })
  }

  @Builder
  fileBox() {
    Column({ space: 12 }) {
      Row() {
        Text('程序文件').fontColor(MUTED).fontSize(15).fontWeight(FontWeight.Medium)
        Blank()
        Button(this.fileName ? '重新选择' : '选择 HEX 文件')
          .fontSize(15).fontColor(TEAL).fontWeight(FontWeight.Medium)
          .backgroundColor('#E2F4EE').height(42).padding({ left: 18, right: 18 })
          .enabled(!this.busy && !this.picking && !this.confirming)
          .onClick(() => { this.selectFile(); })
      }.width('100%')
      Text(this.fileName || '尚未选择文件')
        .fontColor(INK).fontSize(22).fontWeight(FontWeight.Medium)
        .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
      Text(this.summary || '选择 Keil 导出的 Intel HEX 程序，容量 8 KiB，地址 0000–1FFFH。')
        .fontSize(14).fontColor(MUTED).lineHeight(22)
    }.width('100%').alignItems(HorizontalAlign.Start)
    .padding(22).backgroundColor(Color.White).borderRadius(22)
  }

  @Builder
  progressBox() {
    Column({ space: 14 }) {
      Row({ space: 8 }) {
        Text(this.title).fontSize(21).fontWeight(FontWeight.Bold)
          .fontColor(this.failed ? '#FFCCB7' : '#FFFFFF').layoutWeight(1)
        Text(this.percent + '%').fontSize(23).fontWeight(FontWeight.Medium).fontColor('#8CE9CC')
      }.width('100%')
      Progress({ value: this.percent, total: 100, type: ProgressType.Linear })
        .color(this.failed ? '#FFAF90' : '#76E4BE').backgroundColor('#3D6262')
        .style({ strokeWidth: 7 }).width('100%')
      Text(this.hint).fontSize(15).fontColor('#E4F2F1').lineHeight(24)
      if (this.detected.length > 0 && this.detected !== this.hint) {
        Text(this.detected).fontSize(13).fontColor('#93CFC5')
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
    .padding(22).backgroundColor('#103D3F').borderRadius(22)
  }

  build() {
    Scroll() {
      Column({ space: 16 }) {
        this.heading()
        this.fileBox()
        this.progressBox()
        Row({ space: 12 }) {
          if (this.busy && this.canCancel) {
            Button('取消等待').width('100%').height(54).fontSize(17)
              .fontColor(TEAL).backgroundColor('#D8ECE6').onClick(() => { this.device?.cancel(); })
          } else {
            Button('只检测芯片').layoutWeight(1).height(54).fontSize(16)
              .fontColor(TEAL).backgroundColor('#D8ECE6')
              .enabled(!this.busy && !this.picking && !this.confirming)
              .onClick(() => { this.start(false); })
            Button(this.busy ? '处理中…' : '开始烧录').layoutWeight(1.4).height(54)
              .fontColor(Color.White).fontWeight(FontWeight.Medium).backgroundColor(TEAL).fontSize(17)
              .enabled(this.fileName.length > 0 && !this.busy && !this.picking && !this.confirming)
              .onClick(() => { this.confirm(); })
          }
        }.width('100%')
        Text('首次使用建议先检测芯片。检测不会擦写。烧录时请保持本应用在前台，完成后再断开 USB。')
          .width('100%').fontColor(MUTED).fontSize(14).lineHeight(23)
      }.width('100%').constraintSize({ maxWidth: 740 }).padding({ left: 18, right: 18, top: 26, bottom: 24 })
    }.width('100%').height('100%').backgroundColor(BG).align(Alignment.Top)
  }
}
