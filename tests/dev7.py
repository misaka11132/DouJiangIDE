# SPDX-License-Identifier: GPL-3.0-or-later
"""Dev.7 Playwright UI regression: smart ISP mode, DTR/RTS safety gate, external HEX,
device memory persistence without confirm/HEX leakage, one-click compile-and-flash,
and multi-viewport layout."""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
URL = (ROOT / 'entry/src/main/resources/rawfile/index.html').as_uri()
EXEC = os.environ.get('TEST_BROWSER')

MOCK = """
window.sent = [];
window.djDevice = {
  post(raw) {
    const req = JSON.parse(raw);
    sent.push(req);
    if (req.op === 'ready') {
      setTimeout(() => { djReceive('draft', ''); djReceive('usb', 'CH340 已接入'); }, 2);
    }
    if (req.op === 'draft') setTimeout(() => djReceive('saved'), 2);
    if (req.op === 'connect') setTimeout(() => djReceive('connected'), 2);
    if (req.op === 'close') setTimeout(() => djReceive('closed'), 2);
    if (req.op === 'detect' || req.op === 'flash') {
      if (window.holdIsp) return;
      setTimeout(() => {
        djReceive('progress', 'TEST', 'mock', 100);
        djReceive('target', '11x12', '');
        djReceive('targetInfo', JSON.stringify({
          id: 0xf002, name: 'STC89C52RC', version: '6.6C', hz: 11059200,
          clockMode: '12T', profile: '11x12', boot: 2400, rate: 57600,
          entryMode: req.entryMode === 'cold' ? 'cold' : (req.soft ? 'soft' : 'manual'),
          coldOk: req.entryMode === 'cold', fallbackCount: 1, ack: !!req.soft,
          verified: true, totalBlocks: 4, verifiedBlocks: 4
        }));
        djReceive('idle');
      }, 5);
    }
  }
};
"""


def wait(p, expr, timeout=10000):
    for _ in range(timeout // 60):
        if p.evaluate(expr):
            return
        p.wait_for_timeout(60)
    raise TimeoutError(expr)


with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=EXEC) if EXEC else pw.chromium.launch()
    ctx = b.new_context(viewport=dict(width=1350, height=900))
    ctx.add_init_script(MOCK)
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL)
    wait(p, "document.querySelector('#usb').textContent.includes('CH340')")

    # 1. Default smart mode + autoRate + disabled key reset
    assert p.is_hidden('#coldConfirmLine')
    assert p.input_value('#ispMode') == 'smart'
    assert p.input_value('#rate') == '0'
    assert p.is_visible('#rate') and p.is_hidden('#boot') and p.is_hidden('#soft')
    assert p.is_visible('#compileBurn') and p.is_hidden('#burn')
    p.click('#advanced summary')
    p.wait_for_selector('#soft')
    assert p.is_visible('#boot')
    p.select_option('#boot', '9600')
    p.click('#advanced summary')
    assert p.is_hidden('#boot') and p.input_value('#boot') == '9600' and p.input_value('#rate') == '0'
    assert p.inner_text('#bootSummary') == '握手 9600'
    p.select_option('#ispMode', 'soft')
    assert p.is_visible('#soft') and p.is_hidden('#boot')
    assert '未启用监听' in p.inner_text('#ispModeHelp')
    p.select_option('#ispMode', 'smart')
    assert p.locator('#ispMode option[value="key"]').is_disabled()
    assert '不盲动控制线' in p.inner_text('#ispModeHelp')
    print('PASS default smart mode, autoRate and gated key reset')

    # 2. Cold-start safety gate: unconfirmed board blocks detect & flash
    p.select_option('#ispMode', 'cold')
    assert p.is_visible('#coldConfirmLine')
    assert p.is_hidden('#entryMode')
    before = p.evaluate("sent.filter(x=>x.op==='detect'||x.op==='flash').length")
    p.click('#detect')
    p.wait_for_timeout(40)
    assert p.evaluate("sent.filter(x=>x.op==='detect'||x.op==='flash').length") == before
    assert '等待电路确认' in p.inner_text('#stage')
    p.click('#compileBurn')
    wait(p, "document.querySelector('#fwName').textContent.includes('.hex') && !document.querySelector('#burn').disabled")
    assert p.evaluate("sent.filter(x=>x.op==='detect'||x.op==='flash').length") == before
    assert p.is_hidden('#compileBurn') and p.is_visible('#burn')
    p.select_option('#chip', str(0xf104))
    p.select_option('#chip', str(0xf002))
    assert p.is_visible('#compileBurn') and p.is_hidden('#burn')

    # Confirm compatible circuit -> read-only detect records device memo & coldSessionOk
    p.check('#coldConfirm')
    p.click('#detect')
    wait(p, "document.querySelector('#deviceMemo') && !document.querySelector('#deviceMemo').hidden")
    q = p.evaluate("sent.filter(x=>x.op==='detect').at(-1)")
    assert q['entryMode'] == 'cold' and q['coldVerified'] is True and q['autoRate'] is True
    assert '已记忆：' in p.inner_text('#deviceMemoText') and '57600' in p.inner_text('#deviceMemoText')
    assert '曾验证冷启动' in p.inner_text('#deviceMemoText')
    print('PASS cold-start safety gate and verified device memo')

    p.uncheck('#coldConfirm')
    p.click('#detect')
    assert p.evaluate("sent.filter(x=>x.op==='detect').length") == 1
    p.check('#coldConfirm')
    p.evaluate('''() => {
      Object.defineProperty(navigator, 'clipboard', {value: {writeText: async value => window.report = value}})
      djReceive('ispDiagnostic', '冷启动 · 同步发送 20 次 · 收到 0 B')
    }''')
    p.click('#copyIsp')
    assert p.evaluate('window.report') == '冷启动 · 同步发送 20 次 · 收到 0 B'
    # 3. Compile-and-flash (cold mode does not inject soft listener)
    p.click('#flash')
    wait(p, "sent.filter(x=>x.op==='flash').length >= 1")
    qf = p.evaluate("sent.filter(x=>x.op==='flash').at(-1)")
    assert qf['boot'] == 9600 and p.is_hidden('#compileBurn') and p.is_visible('#burn')
    assert qf['entryMode'] == 'cold' and qf['coldVerified'] is True and qf['autoRate'] is True
    assert qf['profile'] == '' and qf['soft'] is False
    assert 'D54A495350A639C3' not in qf['body']
    assert qf['rate'] == 57600  # starts from remembered stable rate
    print('PASS one-click compile-and-flash in cold mode uses remembered rate without soft injection')

    # A verified smart cold start takes precedence over manual first installation.
    wait(p, "!document.querySelector('#ispMode').disabled")
    p.select_option('#ispMode', 'smart')
    p.click('#useClock')
    p.click('#choices .primary')
    wait(p, "document.querySelector('#fwInfo').textContent.includes('含软复位')")
    assert p.inner_text('#bootSummary') == '握手 2400'
    assert '自动冷启动' in p.inner_text('#entryStep option:checked')
    assert '自动冷启动' in p.inner_text('#softHelp')
    p.select_option('#ispMode', 'soft')
    assert '手动上电' in p.inner_text('#entryStep option:checked')
    p.select_option('#soft', '')
    p.select_option('#ispMode', 'cold')
    assert p.inner_text('#bootSummary') == '握手 9600'
    assert p.evaluate("sent.filter(x=>x.op==='flash').length") == 1

    # 4. External HEX preserved in cold mode
    ext_hex = ':03000000020000FB\n:00000001FF\n'
    ext_path = ROOT / 'entry/src/main/resources/rawfile/.tmp_dev7_test.hex'
    ext_path.write_text(ext_hex, encoding='utf-8')
    try:
        p.set_input_files('#picker', str(ext_path))
        wait(p, "document.querySelector('#fwInfo').textContent.includes('外部文件')")
        assert '外部 HEX' in p.inner_text('#burn')
        p.click('#burn')
        wait(p, "sent.filter(x=>x.op==='flash').length >= 2")
        qe = p.evaluate("sent.filter(x=>x.op==='flash').at(-1)")
        assert qe['body'] == ext_hex and qe['entryMode'] == 'cold' and qe['profile'] == ''
    finally:
        if ext_path.exists():
            ext_path.unlink()
    print('PASS external HEX preserved byte-for-byte in cold mode')

    # 5. Serial mutex blocks flash while UART active
    p.click('#serialTab')
    p.click('#connect')
    wait(p, "document.querySelector('#connect').textContent.includes('关闭')")
    assert p.is_disabled('#compileBurn') and p.is_disabled('#flash') and p.is_disabled('#burn') and p.is_disabled('#detect')
    p.click('#connect')
    wait(p, "document.querySelector('#connect').textContent.includes('打开')")
    print('PASS serial mutex blocks ISP actions while UART open')

    # 6. Compile failure aborts compile-and-flash immediately
    p.click('#outputTab')
    p.evaluate("sent.length = 0")
    p.click('.cm-content')
    p.keyboard.press('Control+a')
    p.keyboard.type('void main(void) { undefined_sym = 1; }\n')
    p.click('#flash')
    wait(p, "document.querySelector('#state').textContent.includes('构建失败')")
    assert p.evaluate("sent.filter(x=>x.op==='flash').length") == 0
    print('PASS compile failure aborts compile-and-flash without sending flash request')

    # 7. USB unplug clears coldSessionOk & coldConfirmed so unknown next board is gated
    p.evaluate('window.holdIsp = true')
    p.click('#detect')
    assert p.is_disabled('#detect')
    assert p.evaluate("sent.at(-1).op === 'detect' && !('body' in sent.at(-1))")
    p.evaluate("djReceive('usb', '等待 CH340')")
    p.evaluate("djReceive('usb', 'CH340 已接入')")
    p.evaluate("""() => {
      djReceive('target','11x12','ack')
      djReceive('targetInfo', JSON.stringify({
        id: 0xf002, verified: true, entryMode: 'cold', coldOk: true, rate: 115200
      }))
    }""")
    assert p.is_disabled('#detect')
    p.evaluate("djReceive('idle')")
    assert '57600' in p.inner_text('#deviceMemoText')
    assert not p.is_checked('#coldConfirm')
    p.select_option('#ispMode', 'smart')
    assert p.is_hidden('#useClock')
    assert '不盲动控制线' in p.inner_text('#ispModeHelp')
    print('PASS USB unplug clears session cold-start confirmation')

    # 8. Persist memo cleanly (no confirm / installed / hex leakage), clearMemo works
    p.wait_for_timeout(600)
    draft_raw = p.evaluate("sent.filter(x=>x.op==='draft').at(-1).body")
    saved = json.loads(draft_raw)
    assert set(saved['isp'].keys()) == {'chip', 'boot', 'rate', 'soft'}
    assert 'confirm' not in json.dumps(saved['ispExt'])
    assert 'installed' not in json.dumps(saved['ispExt'])
    assert 'firmware' not in json.dumps(saved['ispExt'])
    assert '0xF002' in saved['ispExt']['devices']
    p.click('#clearMemo')
    assert p.is_hidden('#deviceMemo')
    print('PASS device memo persists safely without confirm/HEX and clears cleanly')

    # 9. Multi-viewport overflow check for #inspector
    for width, height in [(286, 654), (390, 844), (768, 900), (1350, 900)]:
        p.set_viewport_size(dict(width=width, height=height))
        p.wait_for_timeout(80)
        if width <= 810:
            p.click('#rightBtn')
        assert p.locator('#inspector').evaluate("e => e.scrollWidth <= e.clientWidth + 1"), width
        if width <= 810:
            p.click('#hideRight')
    print('PASS inspector responsive layout across 4 viewports')

    assert not errors, errors
    b.close()
