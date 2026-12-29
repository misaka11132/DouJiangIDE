// SPDX-License-Identifier: GPL-3.0-or-later
import { AbilityConstant, UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { queueIncomingUris } from '../isp/Documents';

function captureWant(want: Want): void {
  const uris: string[] = [];
  if (typeof want?.uri === 'string' && want.uri.length > 0) uris.push(want.uri);
  const params: Record<string, Object> | undefined = want?.parameters;
  if (params) {
    const keys: string[] = ['ability.params.stream', 'ohos.aafwk.param.stream'];
    for (const key of keys) {
      const value: Object | null | undefined = params[key];
      if (typeof value === 'string') {
        if (value.length > 0) uris.push(value);
      } else if (value !== null && value !== undefined) {
        const items: Array<Object | null | undefined> = value as Array<Object | null | undefined>;
        if (Array.isArray(items)) {
          for (const item of items) {
            if (typeof item === 'string' && item.length > 0) uris.push(item);
          }
        }
      }
    }
  }
  if (uris.length > 0) queueIncomingUris(uris);
}

export default class EntryAbility extends UIAbility {
  onCreate(want: Want, _launchParam: AbilityConstant.LaunchParam): void {
    captureWant(want);
  }

  onNewWant(want: Want, _launchParam: AbilityConstant.LaunchParam): void {
    captureWant(want);
  }

  onWindowStageCreate(stage: window.WindowStage): void {
    try {
      stage.loadContent('pages/Index').catch((err: Error) => {
        console.error('主页面加载失败：' + err.message);
      });
    } catch (err) {
      console.error('无法启动主页面：' + (err as Error).message);
    }
  }
}
