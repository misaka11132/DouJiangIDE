"""dev.6 offline Chinese diagnostics, real-time lint, problems panel & quick fixes regression."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os, json

app = (Path(__file__).resolve().parents[1] / "entry/src/main/resources/rawfile/index.html").as_uri()
errors = []

def listen(p):
    p.set_default_timeout(7000)
    p.on('pageerror', lambda e: errors.append(str(e)[:240]))
    p.on('request', lambda r: errors.append(r.url[:120]) if r.url.startswith(('http:', 'https:')) else None)

def wait(p, expr, timeout=6500):
    p.wait_for_function('() => ' + expr, timeout=timeout)

def edit(p, s):
    p.locator('.cm-content').click()
    p.keyboard.press('Control+a')
    p.keyboard.insert_text(s)

def text(p):
    return p.inner_text('.cm-content').replace('\xa0', ' ')

def build_and_wait(p):
    p.keyboard.press('F7')
    wait(p, "document.querySelector('#output').textContent.includes('构建') || document.querySelector('#state').textContent.includes('失败')")
    wait(p, "!document.querySelector('#build').classList.contains('compiling')")

with sync_playwright() as w:
    opts = {'headless': True, 'args': ['--no-sandbox']}
    if os.environ.get('TEST_BROWSER'):
        opts['executable_path'] = os.environ['TEST_BROWSER']
    b = w.chromium.launch(**opts)

    # Desktop session
    ctx = b.new_context(viewport={'width': 1280, 'height': 800}, offline=True)
    p = ctx.new_page()
    listen(p)
    p.goto(app)
    p.wait_for_selector('.cm-content')
    wait(p, "document.querySelector('#output').textContent.includes('SDCC')")

    # 1. Valid C51 (incl. dev.5 multiline sbit/interrupt/_at_ + comments/strings with fullwidth) -> ZERO lint marks
    valid_code = (
        '#include <reg52.h>\n'
        '#include <intrins.h>\n'
        '#include <absacc.h>\n'
        'sbit\nKEY1 = P3^1,\nLED1 = P2^0;\n'
        'unsigned char xdata buf[4] _at_ 0x1000;\n'
        'void isr(void)\n  interrupt (1)\n  using 1\n{\n    TH0 = 0xFC;\n    _nop_();\n}\n'
        'void main(void) {\n'
        '    const char *s = "hello；world (unclosed";\n'
        '    /* 全角；括号（未闭合 */\n'
        '    buf[0] = XBYTE[0x1234];\n'
        '    if (s && !KEY1) LED1 = 0;\n'
        '    while (1) {}\n'
        '}\n'
    )
    edit(p, valid_code)
    p.wait_for_timeout(520)
    assert p.locator('.dj-diag-err,.dj-diag-warn').count() == 0, p.inner_text('#probList')
    assert p.locator('#probBadge').is_hidden()
    build_and_wait(p)
    assert '构建成功' in p.inner_text('#output')
    assert not p.is_disabled('#exportHex')
    print('PASS valid C51 (dev.5 + comments + strings) has zero lint marks & builds cleanly')

    # 2. Official compile error preserves FULL English raw output + Chinese explanation underneath + jumps to line/col
    edit(p, '#include <reg52.h>\nvoid main(void) {\n    UNKNOWN_SYM = 1;\n}\n')
    build_and_wait(p)
    out_txt = p.inner_text('#output')
    assert "Undefined identifier 'UNKNOWN_SYM'" in out_txt, out_txt
    assert '中文：' in out_txt and '未声明' in out_txt, out_txt
    assert '建议：' in out_txt, out_txt
    assert p.is_disabled('#exportHex')
    p.click('#output .tap')
    assert '行 3' in p.inner_text('#pos')
    print('PASS official build output keeps raw English + Chinese reason/hint + jump')

    # 3. Live background diagnostics: squiggles, gutter markers, hover tooltip, problems panel, filters, raw toggle, copy
    buggy = (
        '#include <reg52.h>\n'
        'void helper(unsigned char a, unsigned char b) { P2 = a + b; }\n'
        'void main(void) {\n'
        '    P2 = 0；\n'
        '    helper(1)\n'
        '    _nop_();\n'
        '}\n'
    )
    edit(p, buggy)
    wait(p, "document.querySelectorAll('.dj-dot').length >= 2")
    assert p.locator('.dj-diag-err').count() >= 1
    assert p.locator('.dj-diag-warn').count() >= 1
    # Hover over wavy underline opens detail tooltip
    err_span = p.locator('.dj-diag-err').first
    box = err_span.bounding_box()
    p.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    p.wait_for_selector('.diagTip:not([hidden])')
    tip_txt = p.inner_text('.diagTip')
    assert '全角' in tip_txt or '分号' in tip_txt or '参数' in tip_txt, tip_txt
    p.keyboard.press('Escape')
    assert p.locator('.diagTip').is_hidden()

    # Problems panel counts, filter, English toggle, prev/next, copy
    p.click('#problemsTab')
    assert not p.locator('#problems').is_hidden()
    total_n = int(p.inner_text('#probCountAll'))
    err_n = int(p.inner_text('#probCountErr'))
    warn_n = int(p.inner_text('#probCountWarn'))
    assert total_n == err_n + warn_n and err_n >= 2 and warn_n >= 1, (total_n, err_n, warn_n)
    p.click('.probFilter[data-filter="error"]')
    assert p.locator('.probRow').count() == err_n
    p.click('.probFilter[data-filter="warning"]')
    assert p.locator('.probRow').count() == warn_n
    p.click('.probFilter[data-filter="all"]')
    assert p.locator('.probRow').count() == total_n
    assert p.locator('.probRaw').count() >= 1
    p.uncheck('#probEn')
    assert p.locator('.probRaw').count() == 0
    p.check('#probEn')
    assert p.locator('.probRaw').count() >= 1

    # Prev / Next navigation highlights and jumps
    p.click('#probNext')
    assert p.locator('.probRow.selected').count() == 1
    pos1 = p.inner_text('#pos')
    p.click('#probNext')
    pos2 = p.inner_text('#pos')
    assert pos1 != pos2 or total_n == 1, (pos1, pos2)
    p.click('#probPrev')
    assert p.inner_text('#pos') == pos1

    # Copy filtered problems
    p.evaluate("window._clip='';Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:t=>{window._clip=t;return Promise.resolve()}}})")
    p.click('#probCopy')
    wait(p, "window._clip.length > 0")
    clip = p.evaluate('window._clip')
    assert '错误' in clip and '建议：' in clip and '原文：' in clip, clip
    print('PASS editor squiggles, gutter, hover tooltip, problems panel filters/counts/toggle/nav/copy')

    # 4. Deterministic quick fixes (single-transaction, undoable with Ctrl+Z)
    # 4a) Halfwidth fix
    p.locator('.probRow', has_text='全角').locator('.probFixBtn').click()
    assert 'P2 = 0;' in text(p) and '；' not in text(p)
    p.keyboard.press('Control+z')
    assert 'P2 = 0；' in text(p)
    p.locator('.probRow', has_text='全角').locator('.probFixBtn').click() if False else None
    wait(p, "document.querySelector('#probList').textContent.includes('全角')")
    p.locator('.probRow', has_text='全角').locator('.probFixBtn').click()
    assert 'P2 = 0;' in text(p)
    # 4b) Missing semicolon fix
    wait(p, "document.querySelector('#probList').textContent.includes('缺少分号')")
    p.locator('.probRow', has_text='缺少分号').locator('.probFixBtn').click()
    assert 'helper(1);' in text(p)
    p.keyboard.press('Control+z')
    assert 'helper(1);' not in text(p)
    wait(p, "document.querySelector('#probList').textContent.includes('缺少分号')")
    p.locator('.probRow', has_text='缺少分号').locator('.probFixBtn').click()
    # 4c) Missing include fix for _nop_
    wait(p, "document.querySelector('#probList').textContent.includes('intrins.h')")
    p.locator('.probRow', has_text='intrins.h').locator('.probFixBtn').click()
    assert '#include <intrins.h>' in text(p)
    p.keyboard.press('Control+z')
    assert '#include <intrins.h>' not in text(p)
    print('PASS deterministic quick fixes (halfwidth, semicolon, include) are user-triggered & undoable')

    # 5. Live diagnostics do NOT corrupt valid firmware/HEX/build state
    p.click('#outputTab')
    edit(p, '#include <reg52.h>\nvoid main(void) {\n    P2 = 0;\n    while (1) {}\n}\n')
    build_and_wait(p)
    assert '构建成功' in p.inner_text('#state')
    assert not p.is_disabled('#exportHex')
    p.wait_for_timeout(450)
    assert '构建成功' in p.inner_text('#state')
    assert not p.is_disabled('#exportHex')
    # Non-source file (.md) produces zero lint marks
    p.click('#wsMore');p.click('#add')
    p.fill('#answer', 'README.md')
    p.click('#choices .primary')
    edit(p, '# 标题；含全角（无报错\n')
    p.wait_for_timeout(400)
    assert p.locator('.dj-diag-err,.dj-diag-warn').count() == 0
    print('PASS lint never alters valid HEX/state and skips non-source files')

    # 6. Cross-file jump & cross-project async isolation
    ws = p.evaluate("JSON.parse(localStorage.getItem('doujiang.ide.v2') || '{\"folders\":[]}')")
    projA = {
        'name': 'projA',
        'files': {
            'main.c': '#include "a.h"\nvoid main(void) { bad_in_a(); }\n',
            'a.h': 'void other_fn(void);\n',
            'other.c': 'void bad_in_a(void) {}\n',
        },
        'active': 'main.c',
        'chip': 0xF002,
        'compat': True,
        'gbk': False,
    }
    projB = {
        'name': 'projB',
        'files': {
            'main.c': '#include <reg52.h>\nvoid main(void) {\n    P2 = 0;\n    while (1) {}\n}\n',
        },
        'active': 'main.c',
        'chip': 0xF002,
        'compat': True,
        'gbk': False,
    }
    # Save first so beforeunload doesn't overwrite our injected workspace on reload
    p.click('#save')
    p.wait_for_timeout(120)
    payload = {'folders': [projA, projB], 'current': 'projA', 'activeKey': 'projA/main.c', 'tabs': ['projA/main.c', 'projB/main.c'], 'folded': []}
    p.evaluate("s => localStorage.setItem('doujiang.ide.v2', s)", json.dumps(payload))
    p.reload()
    p.wait_for_selector('.cm-content')
    p.click('#problemsTab')
    wait(p, "document.querySelector('#probList').textContent.includes('bad_in_a')")
    # Switch immediately to clean projB; stale projA diagnostics must be cleared and never reappear
    p.click('.tabName[title="projB/main.c"]')
    p.wait_for_timeout(480)
    assert 'bad_in_a' not in p.inner_text('#probList')
    assert p.locator('#probBadge').is_hidden()
    assert p.locator('.dj-diag-err,.dj-diag-warn').count() == 0
    # Cross-file jump inside projA: duplicate function between main.c and other.c
    p.click('.tabName[title="projA/main.c"]')
    edit(p, 'void bad_in_a(void) {}\nvoid main(void) { bad_in_a(); }\n')
    wait(p, "document.querySelector('#probList').textContent.includes('other.c')")
    p.locator('.probRow', has_text='other.c').click()
    assert 'projA/main.c' in p.inner_text('#pos') or p.locator('.tab.current').get_attribute('data-key') == 'projA/main.c'
    # Build error in other.c and click from problems panel to jump cross-file
    p.click('.fileName[title="projA/other.c"]')
    edit(p, 'void bad_in_a(void) {\n    NO_SUCH_X = 1;\n}\n')
    p.click('.fileName[title="projA/main.c"]')
    p.click('#outputTab')
    build_and_wait(p)
    p.click('#problemsTab')
    wait(p, "document.querySelector('#probList').textContent.includes('NO_SUCH_X')")
    p.locator('.probRow', has_text='NO_SUCH_X').click()
    assert p.locator('.tab.current').get_attribute('data-key') == 'projA/other.c'
    assert '行 2' in p.inner_text('#pos')
    print('PASS cross-project async isolation & cross-file jump from problems panel')

    # 7. Multi-viewport layout check with problems panel active
    for width, height in [(286, 654), (320, 615), (360, 740), (390, 844), (768, 900), (1280, 800)]:
        p.set_viewport_size({'width': width, 'height': height})
        p.wait_for_timeout(120)
        ok = p.evaluate("() => ['header','main','footer','.panelTabs','#tabBar'].every(q => { const a = document.querySelector(q); return a.scrollWidth <= a.clientWidth + 1; })")
        assert ok, (width, height)
    print('PASS problems panel multi-viewport layout (incl. 286px narrow phone)')
    p.close()
    ctx.close()

    # 8. Touch device check: tapping gutter dot opens diagnostic detail tooltip cleanly inside viewport
    tctx = b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, offline=True)
    tp = tctx.new_page()
    listen(tp)
    tp.goto(app)
    tp.wait_for_selector('.cm-content')
    edit(tp, '#include <reg52.h>\nvoid main(void) {\n    P2 = 0；\n}\n')
    wait(tp, "document.querySelectorAll('.dj-dot').length >= 1")
    dot = tp.locator('.dj-dot').first
    dot.tap()
    tp.wait_for_selector('.diagTip:not([hidden])')
    r = tp.locator('.diagTip').bounding_box()
    assert r['x'] >= 0 and r['x'] + r['width'] <= 390 and r['y'] >= 0 and r['y'] + r['height'] <= 844, r
    assert '全角' in tp.inner_text('.diagTip')
    tp.locator('.diagTip .probFixBtn').tap()
    assert 'P2 = 0;' in text(tp)
    print('PASS touch gutter tap opens clamped detail card and applies quick fix')
    tp.close()
    tctx.close()

    b.close()
    assert not errors, errors
    print('PASS dev.6 Playwright suite with zero page errors or external requests')
