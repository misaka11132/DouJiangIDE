"""Optional local regression. No network, no USB. python ui.py [path/to/course.zip]"""
from playwright.sync_api import sync_playwright
from pathlib import Path
from tempfile import TemporaryDirectory
import os, sys, zipfile
app=(Path(__file__).resolve().parents[1]/"entry/src/main/resources/rawfile/index.html").as_uri()
issues=[]
def listen(page):
    page.set_default_timeout(7500)
    page.on('pageerror',lambda e:issues.append(str(e)[:250]))
    page.on('request',lambda r:issues.append(r.url[:120]) if r.url.startswith(('https:','http:')) else None)
def wait(p,expr,timeout=7500):
    for _ in range(timeout//60):
        if p.evaluate(expr):return
        p.wait_for_timeout(60)
    raise TimeoutError(expr)
def build(p):
    p.keyboard.press('F7')
    try:
        wait(p,"document.querySelector('#output').textContent.includes('构建成功')",timeout=3500)
    except Exception:
        print(p.inner_text('#output')[:350],p.inner_text('#state'),issues)
        raise
def start(p):
    listen(p)
    p.goto(app)
    p.wait_for_selector('.cm-content')
    wait(p,"document.querySelector('#output').textContent.includes('SDCC')")
def download(p,selector,path):
    p.click('#export')
    if selector=='#flash':selector='#exportHex'
    with p.expect_download() as d:p.click(selector)
    d.value.save_as(path)
def edit(p,s):
    p.locator('.cm-content').click()
    p.keyboard.press('Control+a')
    p.keyboard.insert_text(s)
def room(p):
    return p.evaluate("document.body.scrollWidth<=innerWidth && document.querySelector('header').scrollWidth<=innerWidth")
with sync_playwright() as w,TemporaryDirectory() as tmp:
    opt={'headless':True,'args':['--no-sandbox']}
    if os.environ.get('TEST_BROWSER'):opt['executable_path']=os.environ['TEST_BROWSER']
    b=w.chromium.launch(**opt)
    ctx=b.new_context(viewport={'width':1280,'height':800},offline=True)
    d=Path(tmp)
    if len(sys.argv)>1: course=Path(sys.argv[1])
    else:
        course=d/'course.zip'
        with zipfile.ZipFile(course,'w') as z:
            z.writestr('test/main.c', ('#include "reg52.h"\n// 中文 LED\nsbit LED1=P2^0;\nvoid main(){LED1=0;while(1){}}').encode('gbk'))
            z.writestr('test/p.uvproj','<Project><Target><Device>AT89C52</Device><File><FileName>main.c</FileName></File></Target></Project>')
            z.writestr('test/old.hex','deliberately-invalid')
    p=ctx.new_page();start(p)
    p.set_input_files('#picker',str(course))
    p.wait_for_selector('#zipPreview:not([hidden])')
    assert 'test/main.c' in p.inner_text('#zipPreview') and 'old.hex' in p.inner_text('#zipPreview')
    p.locator('#choices .primary').click()
    wait(p,"document.querySelector('#encoding').value==='1'")
    src=p.inner_text('.cm-content')
    assert 'LED1=P2^0' in src and '�' not in src
    print('PASS ZIP / Keil target / GBK')
    build(p)
    download(p,'#flash',d/'led.hex')
    h=(d/'led.hex').read_text()
    assert 'C2A080FE' in h
    print('PASS F7 offline, D1 HEX',len(h))
    download(p,'#saveZip',d/'export.zip')
    with zipfile.ZipFile(d/'export.zip') as z:
        assert 'LED1=P2^0' in z.read('main.c').decode('gbk')
        assert z.read('main.hex').decode()==h and any(n.endswith('.uvproj') for n in z.namelist())
    print('PASS project export')
    edit(p,'#include <reg52.h>\nsbit LED1=P2^1;\nvoid main(){ LED1=0;while(1){} }')
    assert p.is_disabled('#exportHex')
    build(p)
    download(p,'#flash',d/'changed.hex')
    assert 'C2A180FE' in (d/'changed.hex').read_text()
    p.click('#save');p.reload()
    assert 'P2^1' in p.inner_text('.cm-content') and p.is_disabled('#exportHex')
    print('PASS edit, invalidate, recompile and restore draft')
    edit(p,'#include <reg52.h>\nvoid main(){\n  DOES_NOT_EXIST=0;\n}')
    p.keyboard.press('F7');p.wait_for_selector('#output .tap')
    p.click('#output .tap')
    assert '行 3' in p.inner_text('#pos') and p.is_disabled('#exportHex')
    print('PASS bad symbol and jump to source')
    p.set_input_files('#picker',d/'export.zip');p.locator('#choices .primary').click()
    wait(p,"document.querySelector('#title').textContent==='export'")
    build(p);download(p,'#flash',d/'reload.hex')
    assert h==(d/'reload.hex').read_text()
    print('PASS exported ZIP recompiled to same HEX')
    p.click('#theme')
    for width,height in [(320,620),(360,740),(393,812),(600,740),(801,730),(820,740),(1024,650),(1380,920)]:
        p.set_viewport_size(dict(width=width,height=height))
        p.wait_for_timeout(220)  # Wait for the 170 ms inspector transition and viewport resize.
        assert room(p),width
    print('PASS responsive layout (8 widths)')
    p.close()
    # Emulate only the two-way transport. No device is attached or written.
    ctx.clear_permissions()
    p=ctx.new_page()
    p.add_init_script("""window.sent=[]; window.djDevice={post(s){
      let x=JSON.parse(s);window.sent.push(x);
      setTimeout(()=>{
        const send=window.djReceive;
        if(x.op==='ready'){send('draft','');send('usb','CH340 已接入')}
        if(x.op==='save')send('export',x.name);
        if(x.op==='connect')send('connected');
        if(x.op==='close')send('closed');
        if(x.op==='send'){send('tx',x.body);send('rx',x.body)}
        if(x.op==='flash'||x.op==='detect'){send('progress','TEST','mock',100);send('idle')}
      },1)
    }}""")
    start(p);build(p)
    p.click('#serialTab');p.select_option('#baud','115200');p.click('#connect')
    p.fill('#sendText','00 01');p.click('#send')
    wait(p,"document.querySelector('#counter').textContent==='RX 2 · TX 2'")
    assert p.evaluate("sent.find(x=>x.op==='send').body==='AAE='")
    assert p.is_disabled('#flash')
    assert p.inner_text('#serialLog').count('00 01')==2
    p.check('#cycle');p.wait_for_timeout(100);p.uncheck('#cycle')
    p.click('#connect')
    wait(p,"!document.querySelector('#flash').disabled")
    print('PASS mocked serial transport and ISP exclusion')
    p.click('#flash')
    assert p.evaluate("sent.find(x=>x.op==='flash').body.includes('C2A080FE')")
    p.select_option('#chip',str(0xf104));assert p.is_disabled('#burn')
    print('PASS mock native flash payload and chip-change guard')
    p.select_option('#chip',str(0xf002))
    p.click('#advanced summary')
    p.select_option('#soft','11x12')
    p.click('#choices .primary')
    wait(p,"document.querySelector('#fwInfo').textContent.includes('含软复位')")
    p.click('#flash')
    wait(p,"!document.querySelector('#flash').disabled")
    q=p.evaluate("sent.filter(x=>x.op==='flash').at(-1)")
    assert not q['soft'] and q['profile']=='11x12' and q['boot']==2400 and 'D54A495350A639C3' in q['body']
    p.select_option('#soft','')
    assert p.is_disabled('#burn')
    p.click('#wsMore');p.click('#foldersBtn');p.click('#openFolder')
    assert p.evaluate("sent.some(x=>x.op==='folder')")
    p.evaluate('''() => {
      for (const [name,body] of [['实验一/src/main.c','#include "../inc/pin.h"\\nvoid main(){LED=0;while(1){}}'],
                                 ['实验一/inc/pin.h','#include <reg52.h>\\nsbit LED=P2^3;'],
                                 ['实验二/User/blink.c','void main(void){while(1){}}']]) {
        djReceive('part',btoa(body)); djReceive('file','课程/'+name);
      }
      djReceive('opened','folder');
    }''')
    assert p.locator('.folderRoot').count()==3
    assert p.locator('.fileName[title="实验二/User/blink.c"]').count()==1
    assert p.locator('.fileName[title="实验一/inc/pin.h"]').count()==1
    p.click('.fileName[title="实验一/src/main.c"]')
    build(p)
    p.click('#flash')
    wait(p,"!document.querySelector('#flash').disabled")
    q=p.evaluate("sent.filter(x=>x.op==='flash').at(-1)")
    assert not q['soft'] and not q['profile'] and 'C2A380FE' in q['body']
    print('PASS native simulated soft trigger, folder scan, separate src and inc, non-main.c entry')
    for width,height in [(360,740),(393,812),(600,740),(801,730),(820,740),(1024,650),(1380,920)]:
        p.set_viewport_size(dict(width=width,height=height))
        p.wait_for_timeout(220)  # Wait for the 170 ms inspector transition and viewport resize.
        assert room(p),width
    p.close()
    b.close()
    assert not issues,issues
    print('PASS no uncaught script errors or external requests')
