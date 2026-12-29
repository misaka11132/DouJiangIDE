"""Exercise rendered menus with real pointer, keyboard and touch input, offline."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

app = (Path(__file__).resolve().parents[1] / 'entry/src/main/resources/rawfile/index.html').as_uri()
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('TEST_BROWSER'), args=['--no-sandbox'])
    page = browser.new_page(offline=True, has_touch=True, viewport={'width': 1200, 'height': 800})
    page.set_default_timeout(8000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('request', lambda r: errors.append(r.url) if r.url.startswith(('http:', 'https:')) else None)
    page.goto(app)
    page.wait_for_selector('.cm-content')
    popup = page.locator('#optionMenu')

    def check_menu(field):
        popup.wait_for()
        assert page.get_attribute(field, 'aria-expanded') == 'true'
        assert popup.locator('[aria-selected=true] svg').count() == 1
        assert popup.evaluate("""e => {
            const r = e.getBoundingClientRect()
            return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight
                && e.scrollWidth <= e.clientWidth && e.contains(document.activeElement)
        }""")
        return popup.evaluate('e => getComputedStyle(e).backgroundColor')

    page.click('#ispMode')
    assert check_menu('#ispMode') == 'rgb(48, 52, 65)'
    assert popup.locator('button:disabled').count() == 1
    page.keyboard.press('End')
    page.keyboard.press('ArrowUp')
    assert '软复位' in page.locator(':focus').inner_text()
    page.keyboard.press('Escape')
    assert popup.is_hidden() and page.evaluate("document.activeElement.id") == 'ispMode'
    assert page.input_value('#ispMode') == 'smart'
    page.keyboard.press('Space')
    check_menu('#ispMode')
    page.keyboard.press('ArrowDown')
    page.keyboard.press('Enter')
    assert page.input_value('#ispMode') == 'cold'
    assert page.evaluate("document.activeElement.id") == 'ispMode'
    page.tap('#rate')
    check_menu('#rate')
    popup.get_by_text('57600', exact=True).tap()
    assert page.input_value('#rate') == '57600'
    page.tap('#rate')
    page.focus('#build')
    assert popup.is_hidden()
    page.tap('#rate')
    page.evaluate('document.activeElement.blur()')
    assert popup.is_hidden()
    page.click('#chip')
    page.mouse.click(420, 20)
    assert popup.is_hidden()
    page.click('#theme')
    page.click('[data-theme=light]')
    page.keyboard.press('Escape')
    for width, height in [(820, 1080), (390, 720), (286, 480), (852, 330)]:
        page.set_viewport_size({'width': width, 'height': height})
        if not page.is_visible('#inspector'):
            page.tap('#rightBtn')
        page.tap('#rate')
        assert check_menu('#rate') == 'rgb(255, 255, 255)'
        assert page.locator(':focus').inner_text().strip() == '57600'
        page.keyboard.press('Escape')
        assert popup.is_hidden() and page.is_visible('#inspector')
    assert not errors, errors
    browser.close()
    print('PASS themed options, disabled choices, focus, keyboard, touch and viewport edges')
