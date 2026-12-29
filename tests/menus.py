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
    page.set_viewport_size({'width': 390, 'height': 740})
    page.tap('#treeBtn')
    assert page.is_hidden('#wsSearch') and page.is_hidden('#config select')
    page.tap('#wsFind')
    assert page.evaluate("document.activeElement.id") == 'wsQuery'
    for title in ['文件', '内容', '全部']:
        page.tap('#wsMode')
        check_menu('#wsMode')
        popup.get_by_text(title, exact=True).tap()
        assert page.locator('#wsMode').evaluate("""e => {
          const style = getComputedStyle(e), c = document.createElement('canvas').getContext('2d')
          c.font = style.font
          return parseFloat(style.paddingRight) >= 22 &&
              c.measureText(e.selectedOptions[0].text).width <= e.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        }""")
    page.fill('#wsQuery', 'LED1')
    page.wait_for_selector('.searchHit')
    page.tap('#wsFind')
    assert page.input_value('#wsQuery') == '' and page.is_visible('#files')
    page.tap('#wsMore')
    page.tap('#foldersBtn')
    assert page.is_visible('#openWorkspace') and page.is_visible('#openFolder')
    page.keyboard.press('Escape')
    assert page.evaluate('document.activeElement.id') == 'wsMore'
    view = page.locator('.file.active .fileName')
    box = view.bounding_box()
    x, y = box['x'] + 10, box['y'] + 12
    cdp = page.context.new_cdp_session(page)
    cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y}]})
    page.wait_for_selector('#treeMenu')
    cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
    assert page.is_visible('#treeMenu') and page.is_visible('#tree')
    page.keyboard.press('Escape')
    view.click(button='right')
    page.wait_for_selector('#treeMenu')
    page.keyboard.press('Escape')
    page.tap('#wsMore')
    page.tap('#newProject')
    page.fill('#answer', '另一个目录')
    page.tap('#choices .primary')
    page.set_viewport_size({'width': 1280, 'height': 820})
    page.wait_for_function("document.querySelector('#tabs').scrollLeft === 0")
    def check_active_tab():
        page.wait_for_function("""() => {
          const bar = document.querySelector('#tabs').getBoundingClientRect()
          const tab = document.querySelector('.tab.current').getBoundingClientRect()
          const close = document.querySelector('.tab.current .closeTab').getBoundingClientRect()
          return tab.left >= bar.left - 1 && tab.right <= bar.right + 1 &&
            close.right <= bar.right + 1 && close.width >= 30
        }""", timeout=2500)
    for width in [390, 286]:
        page.set_viewport_size({'width': width, 'height': 740})
        check_active_tab()
    assert page.get_attribute('.tab.current', 'data-key') == '另一个目录/main.c'
    page.set_viewport_size({'width': 390, 'height': 740})
    page.tap('#scopeLink')
    popup.get_by_text('C51_Project', exact=True).tap()
    assert '锁定' in page.inner_text('#scopeLink')
    assert page.get_attribute('.tab.current', 'data-key') == 'C51_Project/main.c'
    page.click('.cm-content')
    page.keyboard.insert_text('/* original */')
    page.keyboard.press('Control+s')
    files = page.evaluate("JSON.parse(localStorage.getItem('doujiang.ide.v2')).folders.map(f=>f.files['main.c'])")
    assert 'original' in files[0] and 'original' not in files[1]
    page.tap('#newTab')
    page.fill('#answer', '多位显示与控制程序使用说明.md')
    page.tap('#choices .primary')
    page.wait_for_selector('#mdModes')
    page.set_viewport_size({'width': 286, 'height': 740})
    check_active_tab()
    page.tap('.tab.current .closeTab')
    assert page.is_hidden('#mdModes')
    print('PASS active tab and close target after rotation and Markdown toolbar resize')
    print('PASS search width, folder choices, touch hold, context and cross-root edit isolation')
    assert not errors, errors
    browser.close()
    print('PASS themed options, disabled choices, focus, keyboard, touch and viewport edges')
