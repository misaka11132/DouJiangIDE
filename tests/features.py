"""User-facing 1.0.0 regressions. Chromium and local files only."""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright
import os,zipfile,json
app=(Path(__file__).resolve().parents[1]/"entry/src/main/resources/rawfile/index.html").as_uri()
errors=[]
def start(native=False, touch=False):
    ctx=b.new_context(offline=True,has_touch=touch,viewport={'width':1280,'height':800})
    p=ctx.new_page()
    p.set_default_timeout(5800)
    p.on('pageerror',lambda e:errors.append(str(e)[:200]))
    p.on('request',lambda r:errors.append(r.url[:120]) if r.url.startswith(('http:','https:')) else None)
    if native:
        p.add_init_script("""window.sent=[];window.djDevice={post(s){
        const req=JSON.parse(s);sent.push(req);
        if(req.op==='ready')setTimeout(()=>{djReceive('draft');djReceive('usb','CH340 已接入')},2);
        if(req.op==='draft')setTimeout(()=>djReceive('saved'),1);
        }}""")
    p.goto(app);p.wait_for_selector('.cm-content')
    return p
def edit(txt):
    p.click('.cm-content'); k.press('Control+a'); k.insert_text(txt)
def text():
    return p.inner_text('.cm-content').replace('\xa0',' ')
def wait(expr):p.wait_for_function('() => '+expr)
def compile():
    k.press('F7')
    wait("document.querySelector('#output').textContent.includes('构建')")
    wait("!document.querySelector('#build').classList.contains('compiling')")
    assert '构建成功' in p.inner_text('#output'),(p.inner_text('#output'),text(),errors)
def drag(x,y,X,Y):
    p.mouse.move(x,y);p.mouse.down();p.mouse.move(X,Y,steps=9);p.mouse.up()
def screenshot(name):
    if os.environ.get('DJ_SHOTS'):
        p.wait_for_timeout(220);p.screenshot(path=str(Path(os.environ['DJ_SHOTS'])/(name+'.png')))
def menu(name):
    p.click('#'+name)
def clickLine(number):
    p.locator('.cm-line').nth(number-1).click();k.press('End')
with sync_playwright() as w,TemporaryDirectory() as tmp:
    opts={'headless':True,'args':['--no-sandbox']}
    if os.getenv('TEST_BROWSER'):opts['executable_path']=os.environ['TEST_BROWSER']
    b=w.chromium.launch(**opts)
    p=start();k=p.keyboard
    code='#include <reg52.h>\nvoid main(void)\n{\n    while (1) {\n        P2 = ~P2;\n        \n    }\n}\n'
    edit(code);clickLine(6);k.type('del');k.press('Tab')
    assert 'delay_10us(50000);' in text() and text().count('static void delay_10us')==1,text()
    k.press('Control+z')
    assert 'delay_10us' not in text(),text()
    k.press('Control+y')
    assert 'delay_10us' in text(),text()
    compile()
    print('PASS quick Tab, function + invocation as a single undo, redo and compile')
    code2='static void delay_led(unsigned int count){ while(count) --count; }\n'+code
    edit(code2);clickLine(7);k.type('del')
    p.wait_for_selector('.cm-tooltip-autocomplete li')
    assert 'delay_led' in p.locator('.cm-tooltip-autocomplete li').first.inner_text()
    screenshot('candidates')
    k.press('Tab');k.type('100');k.press('Tab')
    assert 'delay_led(100);' in text() and 'delay_10us' not in text(),text()
    compile()
    edit(code);clickLine(6);k.type('del');p.wait_for_selector('.cm-tooltip-autocomplete li')
    k.press('ArrowDown');k.press('Tab')
    assert 'delay_ms(500);' in text(),text()
    compile()
    edit(code);clickLine(6);k.type('wh');k.press('Tab')
    assert 'while (1)' in text() and text().count('while')==2,text()
    edit('// del');k.press('Tab')
    assert 'delay_' not in text()
    edit('');k.type('ma');k.press('Control+Space');p.wait_for_selector('.cm-tooltip-autocomplete li')
    k.press('Tab')
    assert 'void main' in text(),text()
    edit('#include <reg5');k.press('Tab')
    assert '#include <reg52.h>' in text(),text()
    print('PASS local function priority, explicit list, argument, second candidate, snippets and comment guard')
    edit('one\ntwo\nthree\nfour\nfive')
    clickLine(2);k.press('Home');k.press('Shift+ArrowDown');k.press('Shift+ArrowDown');k.press('Control+Shift+k')
    assert 'two' not in text() and 'three' not in text() and 'four' in text(),text()
    k.press('Control+z');clickLine(3);k.press('Control+d')
    assert text().count('three')==2,text()
    k.press('Control+/')
    assert '//' in text(),text()
    print('PASS delete selected lines, duplicate and comment toggling')
    edit(code)
    l=p.locator('.cm-line')
    a=l.nth(1).bounding_box();d=l.nth(3).bounding_box()
    drag(a['x']+14,a['y']+12,d['x']+210,d['y']+10)
    k.press('Backspace')
    assert 'main' not in text() and 'P2 = ~P2;' in text(),text()
    k.press('Control+z');compile()
    rows=p.locator('#output>div')
    a=rows.nth(0).bounding_box();d=rows.nth(1).bounding_box()
    drag(a['x']+80,a['y']+10,d['x']+200,d['y']+10)
    assert '构建' in p.evaluate('getSelection().toString()')
    p.evaluate("window.copied='';document.addEventListener('copy',()=>{window.copied=getSelection().toString()})")
    menu('copyLog')
    assert '构建' in p.evaluate('window.copied')
    menu('deleteLog');assert rows.count()==1,rows.count()
    p.click('#output'); k.press('Control+a');k.press('Delete')
    assert rows.count()==0,rows.count()
    print('PASS drag across code and console, range deletion, log copy and keyboard select-all')
    # Precise character selection (including detail=0 mouse events), context menu, IME, find/replace, cursor+scroll memory.
    sample='#include <reg52.h>\n#define LED_PORT P2\nvoid main(void)\n{\n    LED_PORT = 0xFE;\n    LED_PORT = 0xFF;\n}\n'
    edit(sample)
    box=p.evaluate("""() => {
        const line = document.querySelectorAll('.cm-line')[4];
        const w = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        let n, r = document.createRange();
        while ((n = w.nextNode())) {
            const i = n.textContent.indexOf('LED_PORT');
            if (i >= 0) { r.setStart(n, i); r.setEnd(n, i + 3); break; }
        }
        const b = r.getBoundingClientRect();
        return { x1: b.left + 1, x2: b.right - 1, y: b.top + b.height / 2 };
    }""")
    # 1) ArkWeb-style detail=0 mouse drag over LED inside LED_PORT must NOT select the whole line
    sel0=p.evaluate("""(b) => {
        const line = document.querySelectorAll('.cm-line')[4];
        line.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, detail: 0, clientX: b.x1, clientY: b.y }));
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, buttons: 1, detail: 0, clientX: b.x2, clientY: b.y }));
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, buttons: 0, detail: 0, clientX: b.x2, clientY: b.y }));
        return getSelection().toString();
    }""", box)
    assert sel0=='LED',repr(sel0)
    # 2) Right-click context menu preserves LED selection and Cut removes only LED; Undo restores LED_PORT
    p.evaluate("""(b) => {
        const line = document.querySelectorAll('.cm-line')[4];
        line.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: b.x1 + 4, clientY: b.y }));
    }""", box)
    assert p.is_visible('.editorMenu') and p.evaluate('getSelection().toString()')=='LED'
    p.click('.editorMenu button[data-op="cut"]')
    assert '    _PORT = 0xFE;' in text() and '    LED_PORT = 0xFF;' in text(),text()
    k.press('Control+z')
    assert text().count('LED_PORT')==3,text()
    # 3) Normal mouse drag right-to-left over LED inside LED_PORT + cross-line partial drag
    drag(box['x2'],box['y'],box['x1'],box['y'])
    assert p.evaluate('getSelection().toString()')=='LED'
    k.press('ArrowLeft')
    box2=p.evaluate("""() => {
        const line = document.querySelectorAll('.cm-line')[5];
        const w = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        let n, r = document.createRange();
        while ((n = w.nextNode())) {
            const i = n.textContent.indexOf('LED_PORT');
            if (i >= 0) { r.setStart(n, i); r.setEnd(n, i + 3); break; }
        }
        const b = r.getBoundingClientRect();
        return { x2: b.right - 1, y: b.top + b.height / 2 };
    }""")
    drag(box['x1'],box['y'],box2['x2'],box2['y'])
    assert p.evaluate('getSelection().toString()')=='LED_PORT = 0xFE;\n    LED'
    # 4) Find & Replace via Ctrl+H, Undo & Redo
    k.press('Control+h')
    p.wait_for_selector('.cm-search input[name="replace"]')
    p.fill('.cm-search input[name="search"]','LED_PORT')
    p.fill('.cm-search input[name="replace"]','OUT_PORT')
    p.click('.cm-search button[name="replaceAll"]')
    assert text().count('OUT_PORT')==3 and 'LED_PORT' not in text(),text()
    k.press('Escape');p.click('.cm-content');k.press('Control+z')
    assert text().count('LED_PORT')==3,text()
    k.press('Control+y')
    assert text().count('OUT_PORT')==3,text()
    # 5) Chinese IME composition input does not break editor or trigger shortcuts
    edit('// ')
    clickLine(1)
    p.evaluate("""() => {
        const el = document.querySelector('.cm-content');
        el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
        el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 's', ctrlKey: true, isComposing: true }));
        el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '点亮指示灯' }));
    }""")
    k.insert_text('点亮指示灯')
    assert '// 点亮指示灯' in text(),text()
    # 6) Cursor & scroll memory across tab switch and reload
    tall='\n'.join(f'/* line {i} */' for i in range(1, 140))+'\n#include <reg52.h>\nvoid main(void){while(1){}}\n'
    edit(tall)
    p.click('#wsMore');p.click('#add');p.fill('#answer','extra.h');p.click('#choices .primary')
    p.click('.tabName[title$="/main.c"]')
    p.evaluate("""() => {
        const sc = document.querySelector('.cm-scroller');
        sc.scrollTop = 900;
    }""")
    p.locator('.cm-line').last.click()
    pos_before=p.inner_text('#pos')
    scroll_before=p.evaluate("document.querySelector('.cm-scroller').scrollTop")
    assert scroll_before>400,scroll_before
    p.click('.tabName[title$="/extra.h"]')
    p.click('.tabName[title$="/main.c"]')
    p.wait_for_timeout(120)
    assert p.inner_text('#pos')==pos_before and abs(p.evaluate("document.querySelector('.cm-scroller').scrollTop")-scroll_before)<40
    menu('save');p.reload();p.wait_for_selector('.cm-content');p.wait_for_timeout(120)
    assert p.inner_text('#pos')==pos_before and abs(p.evaluate("document.querySelector('.cm-scroller').scrollTop")-scroll_before)<60
    p.click('.tabName[title$="/extra.h"]');p.click('.file.active .moreAction');p.click('#treeMenu button:has-text("删除文件")');p.click('#choices .primary')
    edit(code);compile()
    print('PASS precise char/detail=0/cross-line selection, context menu, find/replace, IME and cursor/scroll memory')
    menu('theme')
    for mode in ['light','dark','system']:
        p.click(f'[data-theme="{mode}"]')
        assert p.get_attribute('html','data-palette')==mode
        for color in ['teal','coral','violet','amber','blue']:
            p.click(f'[data-accent="{color}"].swatch')
            assert p.is_visible('#themes') and p.get_attribute('html','data-accent')==color
            assert p.locator('#colors [aria-pressed=true]').count()==1
    for scheme in ['dark','light','dark']:
        p.emulate_media(color_scheme=scheme)
        p.wait_for_function("dark => document.documentElement.classList.contains('dark')===dark",arg=scheme=='dark')
    k.press('Escape')
    assert p.evaluate('document.activeElement.id')=='theme'
    menu('export');screenshot('exports')
    assert p.locator('#exports button').count()==6
    with p.expect_download() as f:menu('saveDir')
    path=Path(tmp)/'s.zip';f.value.save_as(path)
    with zipfile.ZipFile(path) as z:assert z.namelist()==['main.c']
    k.press('Control+Shift+s');assert p.is_visible('#exports');k.press('Escape')
    assert not p.is_visible('#exports')
    print('PASS three modes, five accents, export menu, directory export contains sources only')
    if not p.is_visible('#language'):p.click('#config summary')
    assert p.is_visible('#language')
    p.click('#config summary')
    for grip,dx in [('leftGrip',90),('rightGrip',-48)]:
        r=p.locator('#'+grip).bounding_box()
        drag(r['x']+2,r['y']+170,r['x']+2+dx,r['y']+170)
    assert p.locator('#tree').bounding_box()['width']>264
    assert p.locator('#inspector').bounding_box()['width']>308
    menu('wsMore');menu('hideTree');menu('hideRight');menu('save')
    p.reload();p.wait_for_selector('.cm-content')
    assert p.get_attribute('html','data-palette')=='system' and p.get_attribute('html','data-accent')=='blue'
    for node,btn in [('tree','treeBtn'),('inspector','rightBtn')]:
        assert not p.is_visible('#'+node)
        menu(btn);assert p.is_visible('#'+node)
    assert not p.is_visible('#language')
    assert p.locator('#tree').bounding_box()['width']>264
    k.press('F11')
    assert not p.is_visible('#tree') and not p.is_visible('#bottom')
    k.press('Escape'); assert p.is_visible('#tree') and p.is_visible('#bottom')
    print('PASS dock drag, collapse, restore width and config, F11 focus')
    menu("save")
    ws=p.evaluate("JSON.parse(localStorage.getItem('doujiang.ide.v2'))")
    for legacy,mode,color in [('mint','light','teal'),('night','dark','teal'),('blue','dark','blue'),
                              ('plum','dark','violet'),('olive','dark','amber'),('paper','light','amber'),
                              (None,'dark','teal')]:
        old=dict(ws,palette=legacy,night=True)
        old.pop('accent')
        p.evaluate("s=>localStorage.setItem('doujiang.ide.v2',s)",json.dumps(old))
        p.reload();p.wait_for_selector('.cm-content')
        assert p.get_attribute('html','data-palette')==mode and p.get_attribute('html','data-accent')==color
    print('PASS legacy palette and night migration')
    ws['layout']={}; ws['folders']=[dict(ws['folders'][0],name='long_directory_for_lesson_'+str(i)) for i in range(24)]
    ws['current']=ws['folders'][0]['name'];ws['tabs']=[ws['current']+'/main.c']
    p.evaluate("s=>localStorage.setItem('doujiang.ide.v2',s)",json.dumps(ws))
    p.reload();p.wait_for_selector('#title')
    for n in [0,9,23]:
        btn=p.locator('.folderRoot .moreAction').nth(n);btn.scroll_into_view_if_needed()
        assert btn.evaluate("""e=>{let r=e.getBoundingClientRect(),a=document.getElementById('files').getBoundingClientRect();return r.right<a.right-14 && e.contains(document.elementFromPoint(r.right-4,r.top+r.height/2))}""")
    btn.click();p.click('#treeMenu button:has-text("移出工作区")');assert p.is_visible('#veil');k.press('Escape')
    ws['folders'][0]['files']={'main.c':code,'other.h':'void delay_from_header(unsigned int ticks);','other.c':'static void delay_hidden(void) {}'}
    ws['folders'][1]['files']={'main.c':'void delay_unrelated(void) {}'}
    p.evaluate("s=>localStorage.setItem('doujiang.ide.v2',s)",json.dumps(ws))
    p.reload();p.wait_for_selector('#title');clickLine(6);k.type('del');p.wait_for_selector('.cm-tooltip-autocomplete li')
    labels=p.locator('.cm-tooltip-autocomplete').inner_text()
    assert 'delay_from_header' in labels and 'delay_hidden' not in labels and 'delay_unrelated' not in labels,labels
    k.press('Tab')
    assert 'delay_from_header(ticks);' in text()
    print('PASS project-local header completion and isolation from other folders and static functions')
    print('PASS overflow tree hit test and close confirmation at end of a 24-folder workspace')
    p.close()
    p=start(True,True);k=p.keyboard
    p.touchscreen.tap(400, 200)
    p.evaluate("""() => {
        const cm = document.querySelector('.cm-content');
        cm.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 400, clientY: 200 }));
    }""")
    assert not p.is_visible('.editorMenu')
    menu('detect')
    p.evaluate("djReceive('target','11x12');djReceive('idle')")
    menu('useClock');p.click('#choices .primary')
    wait("!document.querySelector('#flash').disabled")
    assert p.input_value('#entryStep')=='first' and not p.is_visible('#testSoft')
    assert '含软复位' in p.inner_text('#fwInfo'),p.inner_text('#output')
    menu('flash')
    q=p.evaluate("sent.filter(x=>x.op==='flash').at(-1)")
    assert not q['soft'] and q['profile']=='11x12' and 'D54A495350A639C3' in q['body']
    p.evaluate("djReceive('idle')")
    assert p.input_value('#entryStep')=='first'
    menu('flash')
    p.evaluate("djReceive('progress','首次写入','CH340',3);djReceive('progress','烧录完成','监听',100);djReceive('target','11x12');djReceive('idle')")
    assert p.input_value('#entryStep')=='ready'
    menu('testSoft')
    q=p.evaluate("sent.filter(x=>x.op==='detect').at(-1)")
    assert q['probe'] and q['soft'] and 'body' not in q
    p.evaluate("djReceive('target','11x12','ack');djReceive('idle')")
    menu('flash')
    assert p.evaluate("sent.filter(x=>x.op==='flash').at(-1).soft")
    p.evaluate("djReceive('progress','擦除','',12);djReceive('error','test','isp');djReceive('idle')")
    assert p.input_value('#entryStep')=='first'
    p.select_option('#entryStep','ready');p.evaluate("djReceive('usb','等待 CH340')")
    assert p.input_value('#entryStep')=='first'
    print('PASS manual installation, clock hint, cancelled/failed/successful flash states, safe probe, later trigger and USB reset')
    p.evaluate("djReceive('rx','AQI=');djReceive('rx','AwQ=');djReceive('rx','BQY=')")
    menu('serialTab');p.click('#serialLog');k.press('Control+a');k.press('Backspace')
    p.uncheck('#stamp')
    assert p.locator('#serialLog>div').count()==0 and 'RX 6' in p.inner_text('#counter')
    print('PASS serial record deletion survives redraw with traffic counts intact')
    menu('outputTab'); menu('theme');p.click('[data-theme="dark"]');k.press("Escape")
    p.select_option('#soft','')
    p.evaluate("djReceive('usb','CH340 已接入');djReceive('safeArea','[20,0,18,0]')")
    for width,height in [(286,654),(320,615),(360,740),(390,844),(443,810),(540,720),(615,720),(700,720),(768,900),(821,650),(920,670),(998,720),(1140,700),(1350,906),(1960,1070),(1040,390),(852,330)]:
        p.set_viewport_size(dict(width=width,height=height))
        p.wait_for_timeout(90)
        assert p.evaluate("""() => ['header','main','footer','.panelTabs','#tabBar'].every(q=>{let a=document.querySelector(q);return a.scrollWidth<=a.clientWidth+1})"""),(width,p.evaluate("""['header','main','footer','.panelTabs','#tabBar'].map(q=>{let a=document.querySelector(q);return [q,a.scrollWidth,a.clientWidth]})"""))
        for selector in ['#treeBtn','#rightBtn','#build','#flash','#export','#focus','#theme']:
            assert p.locator(selector).evaluate("""e=>{const r=e.getBoundingClientRect();return r.top>=20 && r.right<=innerWidth && r.width>=20}"""),(selector,width)
        if width in [390,768,1350]:screenshot('width'+str(width))
        if width<=810:
            menu('treeBtn');assert p.is_visible('#tree');menu('rightBtn')
            assert not p.is_visible('#tree') and p.is_visible('#inspector')
            menu('hideRight');assert not p.is_visible('#inspector')
    for width in [286,320,390]:
        p.set_viewport_size(dict(width=width,height=620))
        menu('serialTab')
        assert p.locator('#serial').evaluate("e=>e.scrollWidth<=e.clientWidth && e.clientHeight>410")
        menu('outputTab')
    print('PASS 17 viewports, dock/drawer transitions and safe areas, serial full height')
    assert not errors,errors
    b.close()
