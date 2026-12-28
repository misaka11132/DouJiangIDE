// SPDX-License-Identifier: GPL-3.0-or-later
import { $, text, on, options, clock, el, toast, selecting } from './ui.js';
import { serialBytes, base64, decode64 } from './files.js';
import { UART_RATES } from '../entry/src/main/ets/isp/Stc.ts';
export function initSerial(post, blocked, sync) {
  options('baud', UART_RATES, 9600);
  const log = $('serialLog');
  let open = false,
    connecting = false,
    txBusy = false,
    tx = 0,
    rx = 0,
    period,
    pending = null;
  const frames = [],
    decoders = {},
    history = [];
  function print(frame) {
    const { bytes, type, time, format } = frame;
    const mode = type === 'rx' ? $('rxMode').value : format;
    const row = el('div', type),
      stamp = el('time', '', time);
    if ($('stamp').checked) row.append(stamp);
    row.append(el('b', '', type.toUpperCase()));
    let value;
    if (mode === 'hex') {
      value = Array.from(bytes, (n) => n.toString(16).padStart(2, '0').toUpperCase()).join(' ');
    } else {
      const key = type + mode;
      if (!decoders[key]) decoders[key] = new TextDecoder(mode);
      value = decoders[key].decode(bytes, { stream: type === 'rx' }).replace(/\0/g, '␀');
    }
    row.append(el('span', '', value));
    log.append(row);
    if (log.childNodes.length > 480) log.firstChild.remove();
  }
  function write(type, s, format) {
    const bytes = decode64(s);
    if (type === 'rx') rx += bytes.length;
    else tx += bytes.length;
    text('counter', 'RX ' + rx + ' · TX ' + tx);
    const f = { type, bytes, time: clock(), format };
    frames.push(f);
    if (frames.length > 480) frames.shift();
    print(f);
    if ($('follow').checked && !selecting(log)) log.scrollTop = log.scrollHeight;
  }
  function clear() {
    frames.length = 0;
    tx = rx = 0;
    text('counter', 'RX 0 · TX 0');
    redraw();
  }
  function redraw() {
    for (const k of Object.keys(decoders)) delete decoders[k];
    log.replaceChildren();
    frames.forEach(print);
    log.scrollTop = log.scrollHeight;
  }
  function endCycle() {
    clearInterval(period);
    $('cycle').checked = false;
    $('interval').disabled = false;
  }
  function update() {
    for (const id of ['baud', 'bits', 'stop', 'parity']) $(id).disabled = open || connecting;
    $('send').disabled = !open || txBusy || connecting;
    $('connect').disabled = connecting || blocked();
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
      for (const k of Object.keys(decoders)) delete decoders[k];
    }
    if (k === 'rx') write(k, a);
    if (k === 'tx') {
      txBusy = false;
      write(k, a, pending?.format || 'hex');
      pending = null;
    }
    if (k === 'error' && b === 'send') {
      txBusy = false;
      endCycle();
    }
    update();
  }
  function send() {
    if (txBusy) return;
    try {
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
  on('connect', () => {
    if (blocked()) return toast('请先结束 ISP 会话。');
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
  $('sendText').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) send();
  };
  $('txMode').onchange = () => {
    endCycle();
    $('sendText').placeholder = $('txMode').value === 'hex' ? '00 01' : '发送文本';
  };
  $('rxMode').onchange = $('stamp').onchange = redraw;
  $('cycle').onchange = () => {
    if (!$('cycle').checked) return endCycle();
    const ms = +$('interval').value;
    if (!Number.isInteger(ms) || ms < 100 || ms > 60000) {
      endCycle();
      return toast('定时间隔为 100 至 60000 ms。');
    }
    $('interval').disabled = true;
    period = setInterval(send, ms);
    send();
  };
  $('sendText').oninput = $('ending').onchange = endCycle;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      endCycle();
      if (open || connecting) post('close');
    }
  });
  update();
  function remove(rows) {
    const set = new Set(rows);
    for (let i = frames.length - 1; i >= 0; i--) if (set.has(log.children[i])) frames.splice(i, 1);
    redraw();
  }
  return { receive, clear, update, remove, busy: () => open || connecting };
}
