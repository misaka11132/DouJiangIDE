"""Selection versus reference matches on a scrolled, scaled WebView."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

app = (Path(__file__).resolve().parents[1] / 'entry/src/main/resources/rawfile/index.html').as_uri()
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('TEST_BROWSER'), args=['--no-sandbox'])
    page = browser.new_page(offline=True, device_scale_factor=2, viewport={'width': 1060, 'height': 730})
    page.set_default_timeout(8000)
    page.goto(app)
    page.click('.cm-content')
    page.keyboard.press('Control+a')
    line = ' ' * 45 + 'sbit LED1 = P2^0;'
    page.keyboard.insert_text('// line\n' * 40 + line + '\nvoid main(void){ LED1 = 0; }\n' + '// line\n' * 12)
    page.evaluate("""() => {
        document.querySelector('#editor').style.zoom = '1.15'
        document.addEventListener('copy', e => window.copied = e.clipboardData.getData('text/plain'))
    }""")
    page.wait_for_timeout(250)
    page.evaluate("""() => {
        const scroller = document.querySelector('.cm-scroller')
        scroller.scrollLeft = 270
        scroller.scrollTop = 36 * parseFloat(getComputedStyle(scroller).lineHeight)
    }""")
    page.wait_for_timeout(250)
    bounds = page.evaluate("""() => {
        const w = document.createTreeWalker(document.querySelector('.cm-content'), NodeFilter.SHOW_TEXT)
        let n
        while (n = w.nextNode()) {
            const i = n.data.indexOf('LED1')
            if (i < 0 || !n.parentElement.closest('.cm-line').innerText.includes('sbit')) continue
            const r = new Range()
            r.setStart(n, i)
            r.setEnd(n, i+4)
            const b = r.getBoundingClientRect()
            return [b.left+1, b.right-1, b.top + b.height/2]
        }
    }""")
    x, end, y = bounds
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(end, y, steps=8)
    page.mouse.up()
    assert page.evaluate('getSelection().toString()') == 'LED1'
    assert page.evaluate("getSelection().anchorNode.parentElement.closest('.cm-line').innerText.includes('sbit')")
    assert '已选 4' in page.inner_text('#pos')
    ref = page.locator('.cm-selectionMatch')
    assert ref.count() == 1 and ref.inner_text() == 'LED1'
    assert ref.evaluate("e=>getComputedStyle(e).backgroundColor") == 'rgba(0, 0, 0, 0)'
    page.keyboard.press('Control+c')
    assert page.evaluate("window.copied") == 'LED1'
    if os.environ.get('DJ_SHOTS'):
        page.screenshot(path=str(Path(os.environ['DJ_SHOTS'])/'selection.png'))
    # A repeated, zero-detail drag with a dropped button state must stay character-precise.
    page.evaluate("""([x,end,y]) => {
        const line = document.elementFromPoint(x,y)
        for (let i=0; i<2; ++i) {
            for (const [type, node, clientX] of [['mousedown',line,x],['mousemove',document,end-11],['mouseup',document,end-11]])
                node.dispatchEvent(new MouseEvent(type, {bubbles:true, cancelable:true, clientX, clientY:y, detail:0}))
        }
    }""", bounds)
    assert page.evaluate('getSelection().toString()') == 'LED'
    page.mouse.click(x+3, y, button='right')
    page.click('[data-op="copy"]')
    assert page.evaluate('window.copied') == 'LED'
    page.mouse.click(x+3, y, button='right')
    page.evaluate("""() => {
        document.execCommand = () => false
        Object.defineProperty(navigator, 'clipboard', {value: undefined})
    }""")
    page.click('[data-op="cut"]')
    assert '无法复制' in page.inner_text('#toast') and 'sbit LED1' in page.inner_text('.cm-content')
    browser.close()
    print('PASS zoom, scroll, repeated reference, zero detail, clipboard data and failed cut')
