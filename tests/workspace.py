"""Offline regression for 1.0.0. Uses Chromium + Playwright, no network or USB."""
from playwright.sync_api import sync_playwright
from tempfile import TemporaryDirectory
from pathlib import Path
import os, zipfile, json

app=(Path(__file__).resolve().parents[1]/"entry/src/main/resources/rawfile/index.html").as_uri()
errors=[]
def wait(expr):
    p.wait_for_function('() => '+expr, timeout=8000)
def build():
    p.click('#build')
    try: wait("document.querySelector('#output').textContent.includes('构建成功')")
    except Exception:
        print(p.inner_text('#output'),errors)
        raise
def download(selector,name):
    path=d/name
    p.click('#export')
    if selector=='#flash':selector='#exportHex'
    with p.expect_download() as event: p.click(selector)
    event.value.save_as(path)
    return path
def edit(value):
    p.click('.cm-content')
    p.keyboard.press('Control+a')
    p.keyboard.insert_text(value)
def reload():
    p.click('#save')
    p.reload()
    p.wait_for_selector('#title',state='attached')
def src(n):
    return '#include <reg52.h>\nsbit LED=P2^'+str(n)+';\nvoid main(void){LED=0;while(1){}}\n'
def example():
    root=d/'实训'
    for num,folder in enumerate(('实验一','实验二')):
        path=root/folder
        path.mkdir(parents=True)
        (path/'main.c').write_text(src(num),encoding='utf8')
        (path/'extra.h').write_text('/* 头文件 */', encoding='utf8')
    (root/'ignore.bin').write_text('skip me')
    return root
def editor():
    return p.inner_text('.cm-content')
def verify_blank():
    assert p.is_visible('#empty') and p.is_hidden('#editor') and p.is_disabled('#build')
    assert p.locator('.tab').count()==0
with sync_playwright() as w,TemporaryDirectory() as tmp:
    d=Path(tmp)
    opts={'headless':True,'args':['--no-sandbox']}
    if os.getenv('TEST_BROWSER'):opts['executable_path']=os.environ['TEST_BROWSER']
    browser=w.chromium.launch(**opts)
    ctx=browser.new_context(offline=True,viewport={'width':1280,'height':800})
    p=ctx.new_page()
    p.set_default_timeout(5000)
    p.on('pageerror',lambda e:errors.append(str(e)[:240]))
    p.on('request',lambda r:errors.append(r.url[:150]) if r.url.startswith(('http:','https:')) else None)
    p.goto(app)
    old={'project':{'name':'旧草稿','files':{'main.c':src(3),'old.h':'// 草稿'},'active':'main.c','chip':0xf002,'compat':True,'gbk':False}, 'night':False,'font':16}
    p.evaluate("s=>localStorage.setItem('doujiang.ide.v2',s)",json.dumps(old))
    p.reload()
    assert 'P2^3' in editor() and p.locator('.tab').count()==2
    edit(src(4))
    p.click('.tab:not(.current) .closeTab')
    assert 'P2^4' in editor() and p.locator('.fileName').count()==2
    p.click('.closeTab')
    verify_blank()
    reload()
    verify_blank()
    p.click('#reopen')
    assert 'P2^4' in editor()
    print('PASS migrated v2 draft, close inactive + last, restore empty view, reopen edited file')
    p.set_input_files('#folderPicker',str(example()))
    try: wait("document.querySelectorAll('.folderRoot').length===3")
    except Exception:
        print(p.inner_text('#output'),errors)
        raise
    p.click('[title="实验一/main.c"]' + '.fileName')
    assert 'P2^0' in editor()
    build()
    assert 'C2A080FE' in download('#flash','first.hex').read_text()
    p.click('.fileName[title="实验二/main.c"]')
    assert 'P2^1' in editor() and p.is_disabled('#exportHex')
    build()
    assert 'C2A180FE' in download('#flash','second.hex').read_text()
    edit(src(2))
    p.click('.tabName[title="实验一/main.c"]')
    assert 'P2^0' in editor()
    p.click('.tabName[title="实验二/main.c"]')
    assert 'P2^2' in editor()
    p.click('#undo')
    assert 'P2^1' in editor()
    p.click('#redo')
    assert 'P2^2' in editor()
    if os.environ.get('DJ_VIEW'):
        build()
        p.wait_for_timeout(400)
        p.screenshot(path=os.environ['DJ_VIEW'])
    print('PASS multiple main.c folders with independent drafts, HEX, undo and redo, stale firmware blocked')
    p.click('.tab:first-child .closeTab')
    p.click('.tab.current .closeTab')
    assert 'P2^0' in editor()
    reload()
    assert p.locator('.folderRoot').count()==3 and p.locator('.tab').count()==1
    p.click('.fileName[title="实验二/main.c"]')
    assert 'P2^2' in editor()
    p.click('#wsMore');p.click('#add');p.fill('#answer','inc/pin.h');p.click('#choices .primary')
    edit('#define PIN 5\n')
    p.click('.fileName[title="实验二/main.c"]')
    edit(src(2).replace('P2^2','P2^PIN').replace('#include <reg52.h>','#include <reg52.h>\n#include "inc/pin.h"'))
    build()
    assert 'C2A580FE' in download('#flash','pin.hex').read_text()
    f=download('#saveAll','all.zip')
    with zipfile.ZipFile(f) as z:
        assert b'PIN' in z.read('实验二/main.c') and '实验二/inc/pin.h' in z.namelist()
        assert b'P2^0' in z.read('实验一/main.c') and b'P2^4' in z.read('旧草稿/main.c')
        assert b'.\\inc\\pin.h' in z.read('实验二/实验二.uvproj')
    p.set_input_files('#picker',f)
    p.click('#choices .primary')
    wait("document.querySelectorAll('.folderRoot').length===6")
    p.click('.fileName[title="实验二_2/main.c"]')
    build()
    assert 'C2A580FE' in download('#flash','again.hex').read_text()
    p.click('.folderRoot.selected .moreAction');p.click('#treeMenu button:has-text("移出工作区")')
    p.click('#choices .primary')
    assert p.locator('.folderRoot').count()==5 and p.is_disabled('#exportHex')
    print('PASS nested header, full workspace ZIP export/reimport, collision-safe names, safe folder removal')
    p.click('.fileName[title="实验一/main.c"]')
    if p.is_hidden('#soft'):
        p.click('#advanced summary')
    p.select_option('#soft','11x12')
    p.click('#choices .primary')
    wait("document.querySelector('#fwInfo').textContent.includes('含软复位')")
    assert p.is_disabled('#boot') and p.input_value('#boot')=='2400'
    soft=download('#flash','soft.hex')
    assert 'D54A495350A639C3' in soft.read_text()
    assert 'djisp' not in editor()
    p.set_input_files('#picker',soft)
    wait("document.querySelector('#fwInfo').textContent.includes('外部文件')")
    assert download('#exportHex','external.hex').read_bytes()==soft.read_bytes()
    p.select_option('#soft','')
    assert p.inner_text('#fwName')=='soft.hex'
    if p.is_hidden('#soft'):
        p.click('#advanced summary')
    p.select_option('#soft','11x12')
    p.click('#choices .primary')
    assert '外部文件' in p.inner_text('#fwInfo')
    assert download('#exportHex','reused.hex').read_bytes()==soft.read_bytes()
    edit('#include <reg52.h>\nvoid main(){SCON=0x50;while(1){}}')
    p.click('#build')
    wait("document.querySelector('#output').textContent.includes('可能与软复位监听冲突')")
    assert p.is_disabled('#exportHex')
    p.select_option('#soft','')
    build()
    assert 'D54A495350A639C3' not in download('#flash','normal.hex').read_text()
    print('PASS explicit soft reset, unchanged source and external HEX, UART conflict, manual fallback')
    p.click('#wsMore');p.click('#newProject');p.fill('#answer','其它');p.click('#choices .primary')
    p.click('.file.active .moreAction');p.click('#treeMenu button:has-text("重命名文件")')
    p.fill('#answer','src/blink.c');p.click('#choices .primary')
    assert 'void main' in editor()
    p.click('#newTab');p.fill('#answer','inc/blink.h');p.click('#choices .primary')
    p.click('.file.active .moreAction');p.click('#treeMenu button:has-text("删除文件")');p.click('#choices .primary')
    assert not p.locator('[title="其它/inc/blink.h"]').count()
    p.click('.fileName[title="其它/src/blink.c"]')
    build()
    p.emulate_media(reduced_motion='reduce')
    assert p.eval_on_selector('.tab.current','e=>getComputedStyle(e).animationName')=='none'
    for width in (320,393,768,992,1280):
        p.set_viewport_size({'width':width,'height':740})
        assert p.evaluate("document.querySelector('#tabBar').scrollWidth<=document.querySelector('#tabBar').clientWidth")
    print('PASS add, rename, delete nested files, small-screen tab overflow, reduced motion')
    # Cross-project and restart ISP settings persistence without leaking HEX or confirmation state.
    p.set_viewport_size({'width':1280,'height':800})
    p.click('.fileName[title="实验一/main.c"]')
    p.select_option('#chip',str(0xf104))
    p.select_option('#boot','9600')
    p.select_option('#rate','57600')
    build()
    assert not p.is_disabled('#exportHex')
    p.click('.fileName[title="实验二/main.c"]')
    assert p.input_value('#chip')==str(0xf104) and p.input_value('#boot')=='9600' and p.input_value('#rate')=='57600'
    assert p.is_disabled('#exportHex') and p.inner_text('#fwName')=='等待编译'
    reload()
    assert p.input_value('#chip')==str(0xf104) and p.input_value('#boot')=='9600' and p.input_value('#rate')=='57600'
    assert p.is_disabled('#exportHex') and p.inner_text('#fwName')=='等待编译'
    p.select_option('#chip',str(0xf002))
    if p.is_hidden('#soft'):
        p.click('#advanced summary')
    p.select_option('#soft','11x12')
    p.click('#choices .primary')
    wait("document.querySelector('#fwInfo').textContent.includes('含软复位')")
    p.click('.fileName[title="实验一/main.c"]')
    assert p.input_value('#soft')=='11x12' and p.input_value('#boot')=='2400' and p.input_value('#rate')=='57600'
    assert p.is_disabled('#exportHex')
    reload()
    assert p.input_value('#chip')==str(0xf002) and p.input_value('#soft')=='11x12' and p.input_value('#boot')=='2400' and p.input_value('#rate')=='57600'
    assert p.input_value('#entryStep')=='first' and p.is_disabled('#exportHex')
    p.select_option('#soft','')
    assert p.input_value('#boot')=='9600'
    p.click('#save')
    saved=p.evaluate("JSON.parse(localStorage.getItem('doujiang.ide.v2'))")
    assert set(saved['isp'].keys())=={'chip','boot','rate','soft'}
    saved['isp'].update({'installed':True,'confirm':True,'firmware':'bad','boot':123456})
    p.evaluate("s=>localStorage.setItem('doujiang.ide.v2',s)",json.dumps(saved))
    p.reload();p.wait_for_selector('#title',state='attached')
    assert p.input_value('#boot')=='2400' and p.input_value('#rate')=='57600' and p.input_value('#entryStep')=='first' and p.is_disabled('#exportHex')
    print('PASS cross-project and restart ISP settings persistence without leaking HEX or confirm state')
    # 6-level training directory: whole-tree import, lazy DOM rendering, auto/manual scope, isolation & stale-HEX guard.
    deep=d/'实训基地'
    p1=deep/'阶段1'/'模块A'/'单元1'/'实验1'/'src'
    p1_inc=deep/'阶段1'/'模块A'/'单元1'/'实验1'/'inc'
    p2=deep/'阶段1'/'模块A'/'单元1'/'实验2'/'src'
    p3=deep/'阶段2'/'模块B'/'单元2'/'实验3'/'src'
    for folder_dir in (p1,p1_inc,p2,p3): folder_dir.mkdir(parents=True)
    (p1_inc/'cfg.h').write_text('#define PIN_A 6\n',encoding='utf8')
    (p1/'main.c').write_text('#include <reg52.h>\n#include "../inc/cfg.h"\nsbit LED=P2^PIN_A;\nvoid main(void){LED=0;while(1){}}\n',encoding='utf8')
    (p2/'main.c').write_text(src(7),encoding='utf8')
    (p3/'main.c').write_text(src(0),encoding='utf8')
    p.set_input_files('#workspacePicker',str(deep))
    wait("document.querySelector('[data-path=\"实训基地/\"]') !== null")
    # Lazy tree: 阶段2 is folded initially, so its children are NOT in DOM until expanded.
    assert p.locator('.fileName[title^="实训基地/阶段2/"]').count()==0
    assert p.locator('.rootTitle.projectScope').count()==1
    assert '实验1' in p.locator('.rootTitle.projectScope').inner_text()
    # Expand 阶段2 lazily level by level (6 levels total) and verify child DOM appears on demand.
    for path_key in [
        '实训基地/阶段2',
        '实训基地/阶段2/模块B',
        '实训基地/阶段2/模块B/单元2',
        '实训基地/阶段2/模块B/单元2/实验3',
        '实训基地/阶段2/模块B/单元2/实验3/src',
    ]:
        p.click(f'.rootTitle[data-path="{path_key}"] .branch')
    assert p.locator('.fileName[title="实训基地/阶段2/模块B/单元2/实验3/src/main.c"]').count()==1
    # Collapsing 阶段2 clears its lazy child DOM nodes again.
    p.click('.rootTitle[data-path="实训基地/阶段2"] .branch')
    assert p.locator('.fileName[title^="实训基地/阶段2/"]').count()==0
    # Per-project parameter isolation (encoding & syntax) while keeping global ISP prefs.
    if not p.is_visible('#encoding'):p.click('#config summary')
    p.select_option('#encoding','1')
    p.select_option('#chip',str(0xf104))
    p.select_option('#rate','57600')
    build()
    assert 'C2A680FE' in download('#flash','deep_p1.hex').read_text()
    # Expand 实验2 and click its main.c -> auto-detected scope switches to 实验2, invalidates 实验1 HEX, isolates encoding!
    p.click('.rootTitle[data-path="实训基地/阶段1/模块A/单元1/实验2"] .branch')
    p.click('.rootTitle[data-path="实训基地/阶段1/模块A/单元1/实验2/src"] .branch')
    p.click('.fileName[title="实训基地/阶段1/模块A/单元1/实验2/src/main.c"]')
    assert '实验2' in p.locator('.rootTitle.projectScope').inner_text()
    assert p.is_disabled('#exportHex') and p.input_value('#encoding')=='0'
    assert p.input_value('#chip')==str(0xf104) and p.input_value('#rate')=='57600'
    build()
    assert 'C2A780FE' in download('#flash','deep_p2.hex').read_text()
    # Manual project pin back to 实验1 while viewing 实验2/main.c: scope highlights 实验1, HEX invalidated, compiles 实验1!
    p.click('#wsMore');p.click('#scopeBtn');p.get_by_role('option',name='实训基地/阶段1/模块A/单元1/实验1',exact=True).click()
    assert '锁定' in p.inner_text('#scopeLink')
    assert p.is_disabled('#exportHex')
    assert '实验1' in p.locator('.rootTitle.projectScope').inner_text()
    assert p.input_value('#encoding')=='1'
    build()
    assert 'C2A680FE' in download('#flash','deep_manual_p1.hex').read_text()
    # Restore auto mode -> switches scope back to 实验2 and clears stale 实验1 HEX!
    p.click('#scopeLink');p.click('#optionMenu button:has-text("自动识别")')
    assert '自动' in p.inner_text('#scopeLink')
    assert p.is_disabled('#exportHex') and '实验2' in p.locator('.rootTitle.projectScope').inner_text()
    # Async compile race: start compile on 实验2, immediately switch to 实验1 -> stale async result discarded!
    p.click('#build')
    p.click('.fileName[title="实训基地/阶段1/模块A/单元1/实验1/src/main.c"]')
    p.wait_for_timeout(400)
    assert p.is_disabled('#exportHex')
    print('PASS 6-level training workspace, lazy tree, auto/manual project scope, param/HEX/async isolation')
    # File & directory CRUD (create, rename, move, copy, delete) + workspace filename/content search across lazy branches.
    p.click('.rootTitle[data-path="实训基地/阶段1/模块A/单元1/实验1"] .moreAction')
    p.click('#treeMenu button:has-text("新建子目录")')
    p.fill('#answer','阶段1/模块A/单元1/实验1/drivers/sub')
    p.click('#choices .primary')
    assert p.locator('.rootTitle[data-path="实训基地/阶段1/模块A/单元1/实验1/drivers/sub"]').count()==1
    p.click('.rootTitle[data-path="实训基地/阶段1/模块A/单元1/实验1/drivers/sub"] .moreAction')
    p.click('#treeMenu button:has-text("新建文件")')
    p.fill('#answer','阶段1/模块A/单元1/实验1/drivers/sub/drv.h')
    p.click('#choices .primary')
    edit('#define SEARCH_TOKEN_DEV3 42\n')
    # Copy file inside tree
    p.click('.file.active .moreAction')
    p.click('#treeMenu button:has-text("复制文件")')
    p.fill('#answer','阶段1/模块A/单元1/实验1/drivers/sub/drv_copy.h')
    p.click('#choices .primary')
    assert 'SEARCH_TOKEN_DEV3' in editor()
    # Move copied file to another directory
    p.click('.file.active .moreAction')
    p.click('#treeMenu button:has-text("移动文件")')
    p.fill('#answer','阶段1/模块A/单元1/实验1/inc/drv_moved.h')
    p.click('#choices .primary')
    assert p.locator('.fileName[title="实训基地/阶段1/模块A/单元1/实验1/inc/drv_moved.h"]').count()==1
    assert p.locator('.fileName[title="实训基地/阶段1/模块A/单元1/实验1/drivers/sub/drv_copy.h"]').count()==0
    # Copy directory, move/rename directory, then delete copied directory
    p.click('.rootTitle[data-path="实训基地/阶段1/模块A/单元1/实验1/drivers"] .moreAction')
    p.click('#treeMenu button:has-text("复制目录")')
    p.fill('#answer','阶段1/模块A/单元1/实验1/drivers_dup')
    p.click('#choices .primary')
    assert p.locator('.rootTitle[data-path="实训基地/阶段1/模块A/单元1/实验1/drivers_dup"]').count()==1
    p.click('.rootTitle[data-path="实训基地/阶段1/模块A/单元1/实验1/drivers_dup"] .moreAction')
    p.click('#treeMenu button:has-text("重命名 / 移动目录")')
    p.fill('#answer','阶段1/模块A/单元1/实验1/drivers_moved')
    p.click('#choices .primary')
    assert p.locator('.rootTitle[data-path="实训基地/阶段1/模块A/单元1/实验1/drivers_moved"]').count()==1
    assert p.locator('.rootTitle[data-path="实训基地/阶段1/模块A/单元1/实验1/drivers_dup"]').count()==0
    p.click('.rootTitle[data-path="实训基地/阶段1/模块A/单元1/实验1/drivers_moved"] .moreAction')
    p.click('#treeMenu button:has-text("删除目录")')
    p.click('#choices .primary')
    assert p.locator('.rootTitle[data-path="实训基地/阶段1/模块A/单元1/实验1/drivers_moved"]').count()==0
    # Workspace search by content & filename (even inside collapsed lazy branch 阶段2!)
    p.click('#wsFind')
    p.select_option('#wsMode','content')
    p.fill('#wsQuery','SEARCH_TOKEN_DEV3')
    assert p.locator('.searchHit').count()>=2
    p.locator('.searchHit').first.click()
    assert 'SEARCH_TOKEN_DEV3' in editor()
    p.select_option('#wsMode','name')
    p.fill('#wsQuery','实验3/src/main.c')
    assert p.locator('.searchHit').count()==1
    p.locator('.searchHit').first.click()
    assert 'P2^0' in editor()
    p.fill('#wsQuery','')
    assert p.is_visible('#files') and p.locator('.fileName[title="实训基地/阶段2/模块B/单元2/实验3/src/main.c"]').count()==1
    print('PASS file & directory create/rename/move/copy/delete and workspace name/content search')
    # Dirty (*) indicator, close/exit protection, save clears (*), recent workspaces restore + ISP prefs preserved.
    edit(src(5))
    assert p.locator('.tab.current.dirty .dirtyMark').count()==1
    assert p.locator('.file.active.dirty .dirtyMark').count()==1
    # Exit reminder (beforeunload) fires when unsaved edits exist.
    assert p.evaluate("(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()") is True
    # Closing a dirty tab shows reminder toast, retains (*) in tree, and preserves edit on reopen.
    p.click('.tab.current .closeTab')
    assert '未保存' in p.inner_text('#toast')
    assert p.locator('.file.dirty[data-key="实训基地/阶段2/模块B/单元2/实验3/src/main.c"] .dirtyMark').count()==1
    p.click('.fileName[title="实训基地/阶段2/模块B/单元2/实验3/src/main.c"]')
    assert 'P2^5' in editor() and p.locator('.tab.current.dirty .dirtyMark').count()==1
    # Recent workspaces menu lists prior workspace; switching while dirty prompts confirmation!
    p.click('#wsMore');p.click('#recentBtn')
    assert p.is_visible('#recentMenu') and p.locator('#recentMenu .recentItem:enabled').count()>=1
    p.locator('#recentMenu .recentItem:enabled').first.click()
    assert p.is_visible('#veil') and '未保存' in p.inner_text('#explain')
    p.click('#choices .subtle:has-text("取消")')
    assert '实训基地' in p.inner_text('#files')
    # Save clears (*) and disables beforeunload block, then switch to recent workspace & reload!
    p.click('#save')
    assert p.locator('.dirtyMark').count()==0
    assert p.evaluate("(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()") is False
    p.click('#wsMore');p.click('#recentBtn')
    p.locator('#recentMenu .recentItem:enabled').first.click()
    assert p.is_disabled('#exportHex')
    assert p.input_value('#chip')==str(0xf104) and p.input_value('#rate')=='57600'
    # Switch back to the training workspace from recent and verify state + recent persist across reload.
    p.click('#wsMore');p.click('#recentBtn')
    p.locator('#recentMenu .recentItem[data-recent-id*="实训基地"]').click()
    assert p.locator('[data-path="实训基地/"]').count()==1 and p.is_disabled('#exportHex')
    reload()
    assert p.locator('[data-path="实训基地/"]').count()==1
    draft_obj=p.evaluate("JSON.parse(localStorage.getItem('doujiang.ide.v2'))")
    assert len(draft_obj.get('recent',[]))>=2
    for rec in draft_obj['recent']:
        assert 'firmware' not in rec and 'confirm' not in rec and 'installed' not in rec
    print('PASS dirty (*) indicator, close/exit guard, recent workspace switch/restore and draft safety')
    p.close()
    browser.close()
    assert not errors,errors
