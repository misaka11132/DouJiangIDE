// SPDX-License-Identifier: GPL-3.0-or-later
import { $, text, on, options, clock, el, toast, selecting } from './ui.js';
import {
  serialBytes,
  base64,
  decode64,
  normalizeSerialPrefs,
  formatSerialBytes,
  formatSerialLogExport,
} from './files.js';
import { UART_RATES } from '../entry/src/main/ets/isp/Stc.ts';

const MAX_PRESETS = 24;
const MAX_FRAMES = 480;
const MODE_TAG = { hex: 'HEX', 'utf-8': 'UTF8', gbk: 'GBK' };
const END_TAG = { none: '', crlf: '+CRLF', lf: '+LF', cr: '+CR' };

export function initSerial(post, blocked, sync, opts = {}) {
  options('baud', UART_RATES, 9600);
  const log = $('serialLog');
  const onPrefsChange = typeof opts.onPrefsChange === 'function' ? opts.onPrefsChange : () => {};
  const onExport = typeof opts.onExport === 'function' ? opts.onExport : () => {};
  let open = false,
    connecting = false,
    txBusy = false,
    tx = 0,
    rx = 0,
    period = null,
    pending = null,
    paused = false,
    pausedMissed = 0,
    lastUsb = '',
    applying = false;
  const frames = [],
    decoders = {},
    history = [],
    presets = [],
    rowFrame = new WeakMap();

  function notifyPrefs() {
    if (!applying) onPrefsChange();
  }

  function updatePauseHint() {
    const hint = $('pauseHint');
    if (!hint) return;
    if (!paused) {
      hint.hidden = true;
      hint.textContent = '';
      return;
    }
    hint.hidden = false;
    hint.textContent = pausedMissed ? `已暂停 · 缓冲 ${pausedMissed} 帧` : '已暂停显示';
  }

  function print(frame) {
    const { bytes, type, time, format } = frame;
    const mode = type === 'rx' ? $('rxMode').value : format;
    const row = el('div', type),
      stamp = el('time', '', time);
    if ($('stamp').checked) row.append(stamp);
    row.append(el('b', '', type.toUpperCase()));
    let value;
    if (mode === 'hex') {
      value = formatSerialBytes(bytes, 'hex');
    } else {
      const key = type + mode;
      if (!decoders[key]) decoders[key] = new TextDecoder(mode);
      value = decoders[key].decode(bytes, { stream: type === 'rx' }).replace(/\0/g, '␀');
    }
    row.append(el('span', '', value));
    rowFrame.set(row, frame);
    log.append(row);
    if (log.childNodes.length > MAX_FRAMES) log.firstChild.remove();
  }

  function write(type, s, format) {
    const bytes = decode64(s);
    if (type === 'rx') rx += bytes.length;
    else tx += bytes.length;
    text('counter', 'RX ' + rx + ' · TX ' + tx);
    const f = { type, bytes, time: clock(), format: format || 'hex' };
    frames.push(f);
    if (frames.length > MAX_FRAMES) frames.shift();
    if (paused) {
      pausedMissed++;
      updatePauseHint();
      return;
    }
    print(f);
    if ($('follow').checked && !selecting(log)) log.scrollTop = log.scrollHeight;
  }

  function clear() {
    frames.length = 0;
    tx = rx = pausedMissed = 0;
    text('counter', 'RX 0 · TX 0');
    updatePauseHint();
    redraw();
  }

  function redraw() {
    for (const k of Object.keys(decoders)) delete decoders[k];
    log.replaceChildren();
    frames.forEach(print);
    if ($('follow').checked && !selecting(log)) log.scrollTop = log.scrollHeight;
  }

  function endCycle() {
    if (period) {
      clearInterval(period);
      period = null;
    }
    $('cycle').checked = false;
    $('interval').disabled = false;
  }

  function renderPresets() {
    const box = $('serialPresets');
    if (!box) return;
    box.replaceChildren();
    box.hidden = presets.length === 0;
    presets.forEach((item, idx) => {
      const chip = el('div', 'cmdChip');
      const run = el('button', 'cmdRun');
      run.type = 'button';
      const tag = MODE_TAG[item.format] + END_TAG[item.ending];
      run.title = `${tag} · ${item.text}`;
      run.append(el('small', '', tag), el('span', '', item.text));
      run.onclick = () => {
        endCycle();
        $('txMode').value = item.format;
        $('ending').value = item.ending;
        $('sendText').value = item.text;
        $('sendText').placeholder = item.format === 'hex' ? '00 01' : '发送文本';
        notifyPrefs();
        if (open && !connecting && !blocked()) send();
        else toast('已填入常用指令，打开串口后可发送');
      };
      const del = el('button', 'cmdDel', '×');
      del.type = 'button';
      del.title = '删除常用指令';
      del.setAttribute('aria-label', '删除常用指令 ' + item.text);
      del.onclick = () => {
        presets.splice(idx, 1);
        renderPresets();
        notifyPrefs();
      };
      chip.append(run, del);
      box.append(chip);
    });
  }

  function update() {
    const isBlocked = !!blocked();
    if ((!open || connecting || isBlocked) && ($('cycle').checked || period)) endCycle();
    for (const id of ['baud', 'bits', 'stop', 'parity']) $(id).disabled = open || connecting || isBlocked;
    $('send').disabled = !open || txBusy || connecting || isBlocked;
    $('cycle').disabled = !open || connecting || isBlocked;
    $('connect').disabled = connecting || isBlocked;
    text('connect', connecting ? '请稍候' : open ? '关闭串口' : '打开串口');
    $('serialDot').hidden = !open;
  }

  function receive(k, a, b) {
    if (k === 'connected') {
      open = true;
      connecting = false;
      sync();
      toast('CH340 已连接');
    }
    if (k === 'closed' || (k === 'error' && b === 'connect')) {
      open = connecting = txBusy = false;
      pending = null;
      endCycle();
      sync();
      for (const key of Object.keys(decoders)) delete decoders[key];
    }
    if (k === 'rx') write(k, a);
    if (k === 'tx') {
      txBusy = false;
      write(k, a, pending?.format || 'hex');
      pending = null;
    }
    if (k === 'error') {
      if (b === 'send' || b === 'isp' || b === 'flash' || b === 'detect' || !b) {
        txBusy = false;
        pending = null;
        endCycle();
      }
    }
    update();
  }

  function onUsbChange(label) {
    const next = String(label || '');
    const attached = next.includes('已接入');
    const switched = !!lastUsb && lastUsb !== next && attached;
    lastUsb = next;
    if (!attached || switched) {
      endCycle();
      if (open || connecting) {
        open = connecting = txBusy = false;
        pending = null;
        post('close');
        sync();
        for (const key of Object.keys(decoders)) delete decoders[key];
        toast(switched ? '串口设备已切换，已停止发送并关闭串口。' : 'USB 已断开，已停止发送并关闭串口。');
      }
      update();
    }
  }

  function send() {
    if (txBusy) return;
    try {
      if (blocked()) throw Error('请先结束 ISP 会话。');
      if (!open) throw Error('请先打开串口。');
      const raw = $('sendText').value,
        format = $('txMode').value;
      const bytes = serialBytes(raw, format, $('ending').value);
      pending = { format };
      txBusy = true;
      update();
      if (!post('send', { body: base64(bytes) })) throw Error('串口不可用。');
      if (!history.includes(raw)) {
        history.unshift(raw);
        history.length = Math.min(10, history.length);
        $('commands').replaceChildren(...history.map((x) => new Option('', x)));
      }
    } catch (e) {
      txBusy = false;
      pending = null;
      endCycle();
      toast(e.message);
      update();
    }
  }

  function getPrefs() {
    const iv = Math.round(+$('interval').value);
    return normalizeSerialPrefs(
      {
        baud: +$('baud').value,
        bits: +$('bits').value,
        parity: $('parity').value,
        stop: +$('stop').value,
        rxMode: $('rxMode').value,
        txMode: $('txMode').value,
        ending: $('ending').value,
        stamp: $('stamp').checked,
        follow: $('follow').checked,
        interval: Number.isInteger(iv) && iv >= 100 && iv <= 60000 ? iv : 1000,
        presets: presets.map((p) => ({ ...p })),
      },
      UART_RATES,
    );
  }

  function applyPrefs(raw) {
    const p = normalizeSerialPrefs(raw, UART_RATES);
    applying = true;
    try {
      $('baud').value = String(p.baud);
      $('bits').value = String(p.bits);
      $('parity').value = p.parity;
      $('stop').value = String(p.stop);
      $('rxMode').value = p.rxMode;
      $('txMode').value = p.txMode;
      $('ending').value = p.ending;
      $('stamp').checked = p.stamp;
      $('follow').checked = p.follow;
      $('interval').value = String(p.interval);
      $('sendText').placeholder = p.txMode === 'hex' ? '00 01' : '发送文本';
      presets.length = 0;
      presets.push(...p.presets);
      renderPresets();
      // Never auto-enable timed sending or pause across restarts.
      endCycle();
      paused = false;
      pausedMissed = 0;
      if ($('pauseDisplay')) $('pauseDisplay').checked = false;
      updatePauseHint();
    } finally {
      applying = false;
    }
  }

  on('connect', () => {
    if (blocked()) {
      endCycle();
      return toast('请先结束 ISP 会话。');
    }
    if (open) {
      endCycle();
      connecting = true;
      post('close');
    } else
      connecting = post('connect', {
        rate: +$('baud').value,
        bits: +$('bits').value,
        stop: +$('stop').value,
        parity: $('parity').value,
      });
    sync();
    update();
  });

  on('send', send);
  on('saveCmd', () => {
    try {
      const raw = $('sendText').value,
        format = $('txMode').value,
        ending = $('ending').value;
      serialBytes(raw, format, ending);
      const exists = presets.some((p) => p.text === raw && p.format === format && p.ending === ending);
      if (exists) return toast('该常用指令已存在');
      if (presets.length >= MAX_PRESETS) return toast(`最多保存 ${MAX_PRESETS} 条常用指令，请先删除旧项。`);
      presets.push({ text: raw, format, ending });
      renderPresets();
      notifyPrefs();
      toast('已保存到常用指令');
    } catch (e) {
      toast(e.message);
    }
  });

  on('exportSerial', () => {
    if (!frames.length) return toast('暂无串口记录可导出');
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp =
      now.getFullYear() +
      pad(now.getMonth() + 1) +
      pad(now.getDate()) +
      '-' +
      pad(now.getHours()) +
      pad(now.getMinutes()) +
      pad(now.getSeconds());
    const content = formatSerialLogExport(frames, {
      baud: +$('baud').value,
      bits: +$('bits').value,
      parity: $('parity').value,
      stop: +$('stop').value,
      rxMode: $('rxMode').value,
      rx,
      tx,
    });
    onExport(`serial-${stamp}.txt`, content);
  });

  $('sendText').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) send();
  };
  for (const id of ['baud', 'bits', 'parity', 'stop']) $(id).onchange = notifyPrefs;
  $('txMode').onchange = () => {
    endCycle();
    $('sendText').placeholder = $('txMode').value === 'hex' ? '00 01' : '发送文本';
    notifyPrefs();
  };
  $('rxMode').onchange = () => {
    notifyPrefs();
    if (!paused) redraw();
  };
  $('stamp').onchange = () => {
    notifyPrefs();
    if (!paused) redraw();
  };
  $('follow').onchange = () => {
    notifyPrefs();
    if (!paused && $('follow').checked && !selecting(log)) log.scrollTop = log.scrollHeight;
  };
  if ($('pauseDisplay')) {
    $('pauseDisplay').onchange = () => {
      paused = $('pauseDisplay').checked;
      if (!paused) {
        pausedMissed = 0;
        redraw();
      }
      updatePauseHint();
    };
  }
  $('interval').onchange = () => {
    const ms = Math.round(+$('interval').value);
    if (Number.isInteger(ms) && ms >= 100 && ms <= 60000) notifyPrefs();
  };
  $('cycle').onchange = () => {
    if (!$('cycle').checked) return endCycle();
    if (blocked()) {
      endCycle();
      return toast('请先结束 ISP 会话。');
    }
    if (!open || connecting) {
      endCycle();
      return toast('请先打开串口。');
    }
    const ms = +$('interval').value;
    if (!Number.isInteger(ms) || ms < 100 || ms > 60000) {
      endCycle();
      return toast('定时间隔为 100 至 60000 ms。');
    }
    notifyPrefs();
    $('interval').disabled = true;
    period = setInterval(send, ms);
    send();
  };
  $('sendText').oninput = endCycle;
  $('ending').onchange = () => {
    endCycle();
    notifyPrefs();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      endCycle();
      if (open || connecting) post('close');
    }
  });
  window.addEventListener('pagehide', endCycle);
  window.addEventListener('beforeunload', endCycle);
  update();

  function remove(rows) {
    const doomed = new Set(rows.map((r) => rowFrame.get(r)).filter(Boolean));
    for (let i = frames.length - 1; i >= 0; i--) {
      if (doomed.has(frames[i])) frames.splice(i, 1);
    }
    if (paused) {
      rows.forEach((r) => r.remove());
    } else {
      redraw();
    }
  }

  return {
    receive,
    clear,
    update,
    remove,
    stopCycle: endCycle,
    onUsbChange,
    getPrefs,
    applyPrefs,
    busy: () => open || connecting,
    cycling: () => !!period,
  };
}
