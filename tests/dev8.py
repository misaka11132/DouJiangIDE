# SPDX-License-Identifier: GPL-3.0-or-later
"""Dev.8 Playwright regression: serial terminal enhancements (HEX/UTF-8/GBK, presets,
pause display with live counters, log export, parameter memory, timed-send stop guards on
close/error/disconnect/switch-device/ISP with zero auto-resume and intact flash protection)
and local file history (project/file isolation, preview & diff, backup before restore,
stale HEX invalidation, rename migration, legacy draft migration, quota safety, and
abnormal-exit crash recovery)."""
import base64
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
URL = (ROOT / 'entry/src/main/resources/rawfile/index.html').as_uri()
EXEC = os.environ.get('TEST_BROWSER')

NATIVE_MOCK = """
window.sent = [];
window.holdIsp = false;
window.savedExports = [];
window.savedDraft = '';
window.djDevice = {
  post(raw) {
    const req = JSON.parse(raw);
    sent.push(req);
    if (req.op === 'ready') {
      setTimeout(() => {
        djReceive('draft', window.savedDraft || '');
        djReceive('usb', 'CH340 已接入');
      }, 2);
    }
    if (req.op === 'draft') {
      window.savedDraft = req.body;
      setTimeout(() => djReceive('saved'), 2);
    }
    if (req.op === 'save') {
      window.savedExports.push({ name: req.name, body: req.body });
      setTimeout(() => djReceive('export', req.name), 2);
    }
    if (req.op === 'connect') setTimeout(() => djReceive('connected'), 2);
    if (req.op === 'close') setTimeout(() => djReceive('closed'), 2);
    if (req.op === 'send') {
      setTimeout(() => {
        djReceive('tx', req.body);
        djReceive('rx', req.body);
      }, 2);
    }
    if (req.op === 'detect' || req.op === 'flash') {
      if (!window.holdIsp) {
        setTimeout(() => {
          djReceive('progress', 'TEST', 'mock', 100);
          djReceive('idle');
        }, 5);
      }
    }
  }
};
"""


def wait(p, expr, timeout=10000):
    for _ in range(timeout // 50):
        if p.evaluate(expr):
            return
        p.wait_for_timeout(50)
    raise TimeoutError(expr)


def edit(p, txt):
    p.click('.cm-content')
    p.keyboard.press('Control+a')
    p.keyboard.insert_text(txt)


def editor_text(p):
    return p.inner_text('.cm-content').replace('\xa0', ' ')


def compile_ok(p):
    p.keyboard.press('F7')
    wait(p, "document.querySelector('#output').textContent.includes('构建成功')")
    wait(p, "!document.querySelector('#build').classList.contains('compiling')")


def room(p):
    return p.evaluate(
        "document.body.scrollWidth<=innerWidth && document.querySelector('header').scrollWidth<=innerWidth"
    )


with sync_playwright() as pw:
    opts = {'headless': True, 'args': ['--no-sandbox']}
    if EXEC:
        opts['executable_path'] = EXEC
    browser = pw.chromium.launch(**opts)

    # ===== PART 1: SERIAL TERMINAL ENHANCEMENTS & TIMED-SEND SAFETY =====
    ctx = browser.new_context(offline=True, viewport={'width': 1280, 'height': 840})
    ctx.add_init_script(NATIVE_MOCK)
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.on('request', lambda r: errors.append(r.url) if r.url.startswith(('http:', 'https:')) else None)
    p.goto(URL)
    wait(p, "document.querySelector('#usb').textContent.includes('CH340')")

    p.click('#serialTab')
    p.select_option('#baud', '115200')
    p.select_option('#bits', '7')
    p.select_option('#parity', 'E')
    p.select_option('#stop', '2')
    p.select_option('#rxMode', 'hex')
    p.select_option('#txMode', 'hex')
    p.select_option('#ending', 'none')
    p.fill('#interval', '120')

    # Save two presets (HEX + UTF-8 with CRLF)
    p.fill('#sendText', 'AA 55')
    p.click('#saveCmd')
    p.select_option('#txMode', 'utf-8')
    p.select_option('#ending', 'crlf')
    p.fill('#sendText', 'AT')
    p.click('#saveCmd')
    assert p.locator('#serialPresets .cmdChip').count() == 2

    # Open serial & test UTF-8 + CRLF send
    p.click('#connect')
    wait(p, "document.querySelector('#connect').textContent.includes('关闭')")
    p.click('#send')
    wait(p, "document.querySelector('#counter').textContent === 'RX 4 · TX 4'")
    assert p.locator('#serialLog > div').count() == 2

    # Pause display: DOM freezes while counters & buffer keep tracking accurately
    p.check('#pauseDisplay')
    assert p.is_visible('#pauseHint')
    # Click HEX preset chip while paused -> sends immediately (2 bytes TX + 2 bytes RX)
    p.locator('#serialPresets .cmdRun').first.click()
    wait(p, "document.querySelector('#counter').textContent === 'RX 6 · TX 6'")
    assert p.locator('#serialLog > div').count() == 2  # DOM frozen!
    assert '缓冲 2 帧' in p.inner_text('#pauseHint')

    # Export serial log while paused -> includes ALL 4 frames & live totals
    p.click('#exportSerial')
    wait(p, "window.savedExports.length >= 1")
    exp = p.evaluate("window.savedExports.at(-1)")
    assert exp['name'].startswith('serial-') and exp['name'].endswith('.txt')
    exp_text = base64.b64decode(exp['body']).decode('utf-8')
    assert '115200 7E2' in exp_text and 'RX 6 B · TX 6 B · 记录 4 帧' in exp_text
    assert 'AA 55' in exp_text and '41 54 0D 0A' in exp_text

    # Resume display -> buffered frames appear immediately
    p.uncheck('#pauseDisplay')
    assert p.is_hidden('#pauseHint')
    assert p.locator('#serialLog > div').count() == 4
    print('PASS serial presets, pause display with live counters, resume, and log export')

    # Timed-send guard 1: stop on close, NO auto-resume on reconnect
    p.fill('#sendText', '01 02')
    p.select_option('#txMode', 'hex')
    p.select_option('#ending', 'none')
    p.fill('#interval', '120')
    p.check('#cycle')
    before_close = p.evaluate("sent.filter(x => x.op === 'send').length")
    wait(p, f"sent.filter(x => x.op === 'send').length >= {before_close + 2}")
    p.click('#connect')  # close serial
    wait(p, "document.querySelector('#connect').textContent.includes('打开')")
    assert not p.is_checked('#cycle')
    after_close = p.evaluate("sent.filter(x => x.op === 'send').length")
    p.wait_for_timeout(280)
    assert p.evaluate("sent.filter(x => x.op === 'send').length") == after_close
    # Reconnect -> must NOT auto-resume cycle
    p.click('#connect')
    wait(p, "document.querySelector('#connect').textContent.includes('关闭')")
    assert not p.is_checked('#cycle')
    p.wait_for_timeout(240)
    assert p.evaluate("sent.filter(x => x.op === 'send').length") == after_close

    # Timed-send guard 2: stop on send error / exception
    p.check('#cycle')
    p.wait_for_timeout(150)
    p.evaluate("djReceive('error', '发送异常', 'send')")
    assert not p.is_checked('#cycle')
    after_err = p.evaluate("sent.filter(x => x.op === 'send').length")
    p.wait_for_timeout(260)
    assert p.evaluate("sent.filter(x => x.op === 'send').length") == after_err

    # Timed-send guard 3: stop on USB disconnect, NO auto-resume on USB reconnect
    p.check('#cycle')
    p.wait_for_timeout(150)
    p.evaluate("djReceive('usb', '等待 CH340')")
    assert not p.is_checked('#cycle')
    after_disc = p.evaluate("sent.filter(x => x.op === 'send').length")
    p.evaluate("djReceive('usb', 'CH340 已接入')")
    p.wait_for_timeout(260)
    assert not p.is_checked('#cycle')
    assert p.evaluate("sent.filter(x => x.op === 'send').length") == after_disc
    assert '打开' in p.inner_text('#connect')

    # Timed-send guard 4: stop on USB device switch
    p.click('#connect')
    wait(p, "document.querySelector('#connect').textContent.includes('关闭')")
    p.check('#cycle')
    p.wait_for_timeout(150)
    p.evaluate("djReceive('usb', 'CH340 已接入 (设备2)')")
    assert not p.is_checked('#cycle')
    after_sw = p.evaluate("sent.filter(x => x.op === 'send').length")
    p.wait_for_timeout(260)
    assert p.evaluate("sent.filter(x => x.op === 'send').length") == after_sw
    assert '打开' in p.inner_text('#connect')
    print('PASS timed send stops on close, error, USB disconnect, and device switch without auto-resume')

    # Timed-send guard 5: strict ISP mutex & flash protection intact
    p.click('#connect')
    wait(p, "document.querySelector('#connect').textContent.includes('关闭')")
    assert p.is_disabled('#flash') and p.is_disabled('#burn') and p.is_disabled('#detect')
    p.click('#connect')
    wait(p, "document.querySelector('#connect').textContent.includes('打开')")
    # Hold ISP active -> serial connect/send/cycle strictly blocked
    p.evaluate("window.holdIsp = true")
    p.click('#detect')
    wait(p, "document.querySelector('#connect').disabled")
    assert p.is_disabled('#send') and p.is_disabled('#cycle')
    p.evaluate("djReceive('idle'); window.holdIsp = false")
    wait(p, "!document.querySelector('#connect').disabled")
    # Cold-start safety gate still protects flash after serial operations
    p.select_option('#ispMode', 'cold')
    before_det = p.evaluate("sent.filter(x => x.op === 'detect').length")
    p.click('#detect')
    p.wait_for_timeout(50)
    assert p.evaluate("sent.filter(x => x.op === 'detect').length") == before_det
    assert '等待电路确认' in p.inner_text('#stage')
    print('PASS strict serial/ISP mutex and intact flash protection')

    # Parameter memory survives reload (without auto-connecting or auto-cycling)
    p.click('#save')
    wait(p, "window.savedDraft.includes('115200')")
    saved_draft = p.evaluate("window.savedDraft")
    p2 = ctx.new_page()
    p2.on('pageerror', lambda e: errors.append(str(e)))
    p2.add_init_script(f"window.savedDraft = {json.dumps(saved_draft)};")
    p2.goto(URL)
    wait(p2, "document.querySelector('#usb').textContent.includes('CH340')")
    p2.click('#serialTab')
    assert p2.input_value('#baud') == '115200'
    assert p2.input_value('#bits') == '7'
    assert p2.input_value('#parity') == 'E'
    assert p2.input_value('#stop') == '2'
    assert p2.input_value('#interval') == '120'
    assert p2.locator('#serialPresets .cmdChip').count() == 2
    assert not p2.is_checked('#cycle')
    assert '打开' in p2.inner_text('#connect')
    # Delete a preset chip and verify removal
    p2.locator('#serialPresets .cmdDel').first.click()
    assert p2.locator('#serialPresets .cmdChip').count() == 1
    p2.close()
    p.close()
    ctx.close()
    print('PASS serial parameter & preset persistence across restart without auto-send')

    # The fallback editor may export, but must not overwrite an unread or late native draft.
    for response in ["djReceive('error','读取草稿失败','ready')", "djReceive('draft','{')", ""]:
        p = browser.new_page(offline=True)
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.add_init_script("""window.sent = [];
          window.djDevice = { post(raw) {
            const req = JSON.parse(raw);
            sent.push(req);
            if (req.op === 'ready') setTimeout(() => {""" + response + """}, 2);
          }};""")
        p.goto(URL)
        wait(p, "document.querySelector('#state').textContent.includes('暂停保存')")
        edit(p, '/* temporary edit */')
        p.evaluate("body => djReceive('draft', body)", saved_draft)
        p.wait_for_timeout(650)
        p.click('#save')
        assert p.locator('.tab.current.dirty').count() == 1
        assert '未保存' in p.inner_text('#state')
        assert not p.evaluate("sent.some(x => x.op === 'draft')")
        p.click('#export')
        p.click('#saveAll')
        assert p.evaluate("sent.some(x => x.op === 'save' && x.name.endsWith('.zip'))")
        p.close()
    print('PASS read error, malformed and delayed drafts block overwrite but allow ZIP backup')

    # ===== PART 2: LOCAL FILE HISTORY, QUOTA SAFETY, MIGRATION & CRASH RECOVERY =====
    ctx2 = browser.new_context(offline=True, viewport={'width': 1280, 'height': 840})
    p = ctx2.new_page()
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.on('request', lambda r: errors.append(r.url) if r.url.startswith(('http:', 'https:')) else None)
    p.goto(URL)
    p.wait_for_selector('.cm-content')

    # A missing localStorage key is a first launch, not an unreadable draft.
    p.click('#save')
    assert p.evaluate("JSON.parse(localStorage.getItem('doujiang.ide.v2')).folders.length") == 1

    # 1. Legacy 2.0.0 draft migration (no fileHistory, no serialPrefs, no sessionClean)
    legacy = {
        'project': {
            'name': 'ProjA',
            'files': {'main.c': '#include <reg52.h>\nsbit LED=P2^0;\nvoid main(){LED=0;while(1){}}\n'},
            'active': 'main.c',
            'chip': 0xf002,
            'compat': True,
            'gbk': False,
        },
        'night': False,
        'font': 16,
    }
    p.evaluate("s => localStorage.setItem('doujiang.ide.v2', s)", json.dumps(legacy))
    p.reload()
    p.wait_for_selector('.cm-content')
    assert 'P2^0' in editor_text(p)
    assert p.is_hidden('#recoveryBar')
    print('PASS legacy 2.0.0 draft migrates cleanly without false crash banner')

    # 2. Create second project with same filename main.c -> verify strict isolation
    p.click('#wsMore');p.click('#newProject')
    p.fill('#answer', 'ProjB')
    p.click('#choices .primary')
    wait(p, "document.querySelector('#title').textContent === 'ProjB'")
    edit(p, '#include <reg52.h>\nsbit LED=P2^7;\nvoid main(){LED=0;while(1){}}\n')
    p.click('#save')

    # Switch to ProjA/main.c, edit V2, save, compile -> HEX enabled
    p.click('.fileName[title="ProjA/main.c"]')
    wait(p, "document.querySelector('#title').textContent === 'ProjA'")
    v2_code = '#include <reg52.h>\nsbit LED=P2^3;\nvoid main(){LED=0;while(1){}}\n'
    edit(p, v2_code)
    p.click('#save')
    compile_ok(p)
    assert not p.is_disabled('#exportHex')

    # Open File History for ProjA/main.c -> must NOT contain ProjB's P2^7
    p.click('#historyBtn')
    p.wait_for_selector('#historyVeil:not([hidden])')
    assert 'ProjA/main.c' in p.inner_text('#histTitle')
    assert p.locator('#histList .histItem').count() >= 2
    # Select oldest snapshot (V1: P2^0), check content preview and diff preview
    p.locator('#histList .histItem').last.click()
    assert 'P2^0' in p.inner_text('#histPreview')
    assert 'P2^7' not in p.inner_text('#histPreview')
    p.click('.histModeBtns button[data-hmode="diff"]')
    assert p.locator('#histPreview .diffRow.del').count() >= 1
    assert p.locator('#histPreview .diffRow.add').count() >= 1

    # Restore V1 -> editor reverts, old HEX invalidated, pre-restore backup created!
    p.click('#histRestore')
    wait(p, "document.querySelector('#historyVeil').hidden")
    assert 'P2^0' in editor_text(p)
    assert p.is_disabled('#exportHex')  # Stale HEX invalidated!
    # Reopen history -> top entry is '恢复前备份' with V2 (P2^3)
    p.click('#historyBtn')
    p.wait_for_selector('#historyVeil:not([hidden])')
    assert '恢复前备份' in p.locator('#histList .histItem').first.inner_text()
    assert 'P2^3' in p.inner_text('#histPreview')
    p.click('#histSnapNow')
    p.click('#histPrune')
    p.click('#histClose')
    wait(p, "document.querySelector('#historyVeil').hidden")

    # Verify ProjB/main.c history is completely isolated
    p.click('.fileName[title="ProjB/main.c"]')
    p.click('#historyBtn')
    p.wait_for_selector('#historyVeil:not([hidden])')
    assert 'ProjB/main.c' in p.inner_text('#histTitle')
    assert 'P2^7' in p.inner_text('#histPreview')
    assert 'P2^3' not in p.inner_text('#histPreview')
    p.click('#histClose')
    print('PASS file history isolation, preview/diff, pre-restore backup, and stale HEX invalidation')

    # 3. Rename ProjA/main.c -> ProjA/led_app.c and verify history migrates
    p.click('.fileName[title="ProjA/main.c"]')
    p.click('.file[data-key="ProjA/main.c"] .moreAction');p.click('#treeMenu button:has-text("重命名文件")')
    p.fill('#answer', 'led_app.c')
    p.click('#choices .primary')
    wait(p, "document.querySelector('.file[data-key=\"ProjA/led_app.c\"]') !== null")
    p.click('#historyBtn')
    p.wait_for_selector('#historyVeil:not([hidden])')
    assert 'ProjA/led_app.c' in p.inner_text('#histTitle')
    assert p.locator('#histList .histItem').count() >= 3
    p.click('#histClose')
    print('PASS file rename migrates history snapshots intact')

    # 4. Abnormal exit crash recovery (edit without Ctrl+S, wait auto-save, reload)
    crash_marker = '/* UNSAVED_BEFORE_CRASH */'
    edit(p, f'#include <reg52.h>\n{crash_marker}\nvoid main(){{while(1){{}}}}\n')
    p.wait_for_timeout(700)  # let 500ms debounced auto-save persist unclean session
    p.evaluate("window.onbeforeunload = null;")
    p.reload()
    p.wait_for_selector('.cm-content')
    assert p.is_visible('#recoveryBar')
    assert '异常退出' in p.inner_text('#recoveryMsg')
    assert crash_marker in editor_text(p)
    p.click('#recoveryHistory')
    p.wait_for_selector('#historyVeil:not([hidden])')
    assert '异常恢复' in p.locator('#histList').inner_text()
    p.click('#histClose')
    # Explicit save clears recovery banner and marks clean exit
    p.click('#save')
    assert p.is_hidden('#recoveryBar')
    p.reload()
    p.wait_for_selector('.cm-content')
    assert p.is_hidden('#recoveryBar')
    assert crash_marker in editor_text(p)
    print('PASS abnormal-exit draft recovery, crash snapshot, and clean-save dismissal')

    # 5. Quota exceeded during save trims history/recent without losing edited file
    # First bulk up history so full draft is large
    for i in range(6):
        edit(p, f'#include <reg52.h>\n/* pad {i} {"Z" * 1500} */\nvoid main(){{while(1){{}}}}\n')
        p.click('#save')
    p.evaluate("""() => {
      const orig = Storage.prototype.setItem;
      const curLen = (localStorage.getItem('doujiang.ide.v2') || '').length;
      window.__quotaCap = Math.max(2500, Math.floor(curLen * 0.45));
      Storage.prototype.setItem = function(k, v) {
        if (k === 'doujiang.ide.v2' && v.length > window.__quotaCap) {
          throw new DOMException('QuotaExceededError', 'QuotaExceededError');
        }
        return orig.call(this, k, v);
      };
    }""")
    edit(p, '#include <reg52.h>\n/* QUOTA_SURVIVOR */\nvoid main(){while(1){}}\n')
    p.click('#save')
    stored_after = p.evaluate("localStorage.getItem('doujiang.ide.v2') || ''")
    assert 'QUOTA_SURVIVOR' in stored_after
    p.reload()
    p.wait_for_selector('.cm-content')
    assert 'QUOTA_SURVIVOR' in editor_text(p)
    print('PASS quota-exceeded save trims history and preserves current workspace data')

    # 6. Responsive layout check with History dialog & Serial panel across viewports
    for w, h in [(320, 620), (360, 740), (820, 740), (1280, 800)]:
        p.set_viewport_size({'width': w, 'height': h})
        p.wait_for_timeout(150)
        assert room(p), f'overflow at {w}x{h}'
        p.click('#historyBtn')
        p.wait_for_selector('#historyVeil:not([hidden])')
        assert room(p), f'history dialog overflow at {w}x{h}'
        p.click('#histClose')
    print('PASS dev.8 responsive layout across 4 viewports')

    p.close()
    ctx2.close()
    browser.close()
    assert not errors, errors
    print('PASS dev.8 zero uncaught errors or external requests')
