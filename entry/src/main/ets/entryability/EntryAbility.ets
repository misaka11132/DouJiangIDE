// SPDX-License-Identifier: GPL-3.0-or-later
import { AbilityConstant, UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { queueIncomingUris } from '../isp/Documents';

function captureWant(want: Want): void {
  const uris: string[] = [];
  if (typeof want?.uri === 'string' && want.uri.length > 0) uris.push(want.uri);
  const params = want?.parameters;
  if (params) {
    for (const key of ['ability.params.stream', 'ohos.aafwk.param.stream']) {
      const value = params[key];
      if (typeof value === 'string' && value.length > 0) uris.push(value);
      else if (Array.isArray(value)) {
        for (const item of value) if (typeof item === 'string' && item.length > 0) uris.push(item);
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
    stage.loadContent('pages/Index');
  }
}
