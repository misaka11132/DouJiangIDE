# SPDX-License-Identifier: GPL-3.0-or-later
# beta.1 quantified cross-feature browser regression & stress suite.
import json
import os
import time
import zipfile
from io import BytesIO
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
HTML = (ROOT / 'entry/src/main/resources/rawfile/index.html').resolve().as_uri()
BROWSER = os.environ.get('TEST_BROWSER')


def make_large_chinese_zip(projects=8, files_per_proj=25):
    buf = BytesIO()
    with zipfile.ZipFile(buf, 'w', compression=zipfile.ZIP_DEFLATED) as z:
        for p in range(projects):
            pname = f'课程实验_{p+1:02d}'
            deep = f'{pname}/一层/二层/三层/四层/五层'
            z.writestr(
                f'{pname}/main.c',
                f'#include <reg52.h>\n#include "一层/二层/三层/四层/五层/参数_{p}.h"\nsbit LED = P2^{p%8};\nvoid main(void) {{ LED = CFG_{p}; while(1){{}} }}\n'.encode('utf-8'),
            )
            z.writestr(f'{deep}/参数_{p}.h', f'#define CFG_{p} {p%2}\n'.encode('utf-8'))
            for m in range(files_per_proj - 2):
                ext = 'c' if m < 10 else ('h' if m < 18 else 'md')
                body = (
                    f'// 中文说明 {p}-{m}\nunsigned char func_{p}_{m}(void) {{ return {m}; }}\n'
                    if ext == 'c'
                    else (f'#define M_{p}_{m} {m}\n' if ext == 'h' else f'# 实验文档 {p}-{m}\n')
                )
                z.writestr(f'{pname}/模块{m}/子目录/文件_{m}.{ext}', body.encode('utf-8'))
    return buf.getvalue()


def main():
    metrics = {}
    errors = []
    with sync_playwright() as w:
        opt = {'headless': True}
        if BROWSER:
            opt['executable_path'] = BROWSER
        b = w.chromium.launch(**opt)
        ctx = b.new_context(viewport={'width': 1366, 'height': 900}, offline=True)
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(f'pageerror: {e}'))
        page.on('console', lambda m: m.type == 'error' and errors.append(f'console: {m.text}'))
        page.add_init_script('''
        window.__savedDrafts = [];
        window.djDevice = {
          post(raw) {
            const msg = JSON.parse(raw);
            if (msg.op === 'ready') setTimeout(() => window.djReceive('draft', ''), 5);
            else if (msg.op === 'draft') {
              window.__savedDrafts.push(msg.body);
              setTimeout(() => window.djReceive('saved'), 5);
            } else if (msg.op === 'connect') setTimeout(() => window.djReceive('connected'), 5);
            else if (msg.op === 'close') setTimeout(() => window.djReceive('closed'), 5);
            else if (msg.op === 'send') setTimeout(() => window.djReceive('tx', msg.body), 5);
          }
        };
        ''')
        t0 = time.perf_counter()
        page.goto(HTML)
        page.wait_for_selector('#editor .cm-content')
        page.wait_for_function("() => document.querySelector('#state').textContent.length > 0")
        metrics['boot_ms'] = round((time.perf_counter() - t0) * 1000, 1)

        # 1. 200-file 6-level Chinese ZIP preview, lazy tree & search
        raw_zip = make_large_chinese_zip(8, 25)
        tmp_zip = Path('/tmp/dj_beta1_zh.zip')
        tmp_zip.write_bytes(raw_zip)
        t1 = time.perf_counter()
        page.set_input_files('#picker', str(tmp_zip))
        page.wait_for_selector('#zipPreview:not([hidden])')
        metrics['zip_preview_ms'] = round((time.perf_counter() - t1) * 1000, 1)
        assert '200 个文件' in page.text_content('#zipPreview')
        t2 = time.perf_counter()
        page.click('#choices button:has-text("导入工作区")')
        page.wait_for_function("() => document.querySelectorAll('#files .folderRoot').length >= 8")
        metrics['zip_import_render_ms'] = round((time.perf_counter() - t2) * 1000, 1)
        tmp_zip.unlink(missing_ok=True)
        metrics['lazy_tree_dom_files'] = page.locator('#files .file').count()
        assert metrics['lazy_tree_dom_files'] < 50
        t3 = time.perf_counter()
        page.click('#wsFind')
        page.fill('#wsQuery', '中文说明')
        page.wait_for_selector('#wsResults:not([hidden])')
        metrics['ws_search_200_ms'] = round((time.perf_counter() - t3) * 1000, 1)
        assert '找到' in page.text_content('#wsResults')
        page.fill('#wsQuery', '')

        # 2. First compile, 20 rapid edits invalidation & multi-main.c switch
        t4 = time.perf_counter()
        page.keyboard.press('F7')
        page.wait_for_function("() => document.querySelector('#state').textContent === '构建成功'", timeout=30000)
        metrics['first_compile_ms'] = round((time.perf_counter() - t4) * 1000, 1)
        assert page.locator('#exportHex').is_enabled()
        page.click('#editor .cm-content')
        page.keyboard.press('End')
        for _ in range(20):
            page.keyboard.type(' ')
        assert page.locator('#exportHex').is_disabled()
        page.locator('#files .folderRoot').nth(1).locator('.branch').click()
        page.wait_for_selector('#files .file[data-key="课程实验_02/main.c"] .fileName')
        page.click('#files .file[data-key="课程实验_02/main.c"] .fileName')
        assert page.locator('#exportHex').is_disabled()

        # 3. Serial 520-frame paused burst, live counter, 480-frame cap, ISP mutex & disconnect stop
        page.click('#serialTab')
        page.click('#connect')
        page.wait_for_function("() => document.querySelector('#connect').textContent.includes('关闭')")
        assert page.locator('#detect').is_disabled() and page.locator('#burn').is_disabled() and page.locator('#flash').is_disabled()
        page.check('#pauseDisplay')
        t5 = time.perf_counter()
        page.evaluate("() => { for (let i = 0; i < 520; i++) window.djReceive('rx', 'AAU='); }")
        metrics['serial_520_burst_paused_ms'] = round((time.perf_counter() - t5) * 1000, 1)
        assert 'RX 1040' in page.text_content('#counter')
        assert '缓冲 520 帧' in page.text_content('#pauseHint')
        page.uncheck('#pauseDisplay')
        assert page.locator('#serialLog > div').count() == 480
        page.fill('#sendText', '00 01')
        page.fill('#interval', '120')
        page.check('#cycle')
        page.wait_for_timeout(160)
        page.evaluate("() => window.djReceive('usb', '等待 CH340')")
        page.wait_for_timeout(180)
        assert not page.is_checked('#cycle')

        # 4. Exact detail===0 selection on LED
        page.click('#outputTab')
        page.click('#tabs .tab[data-key="课程实验_01/main.c"] .tabName')
        sel_text = page.evaluate('''() => {
          const target = [...document.querySelectorAll('#editor .cm-line')].find((l) => l.textContent.includes('LED'));
          const w = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
          let node, idx = -1;
          while ((node = w.nextNode())) { idx = node.nodeValue.indexOf('LED'); if (idx >= 0) break; }
          const r = document.createRange();
          r.setStart(node, idx); r.setEnd(node, idx); const a = r.getBoundingClientRect();
          r.setStart(node, idx + 3); r.setEnd(node, idx + 3); const b = r.getBoundingClientRect();
          target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, detail: 0, clientX: a.left + 1, clientY: a.top + a.height / 2 }));
          document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, buttons: 1, clientX: b.left + 1, clientY: b.top + b.height / 2 }));
          document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, clientX: b.left + 1, clientY: b.top + b.height / 2 }));
          return window.getSelection().toString();
        }''')
        assert sel_text == 'LED', sel_text

        # 5. Regression: stale buildDiags cleared immediately (<50ms) upon edit
        page.keyboard.press('Control+a')
        page.keyboard.type('#include <reg52.h>\nvoid main(void) { bad_sym = 1; while(1){} }\n')
        page.keyboard.press('F7')
        page.wait_for_function("() => document.querySelector('#state').textContent === '构建失败'", timeout=25000)
        page.click('#editor .cm-content')
        page.keyboard.press('End')
        page.keyboard.type(' ')
        page.wait_for_timeout(30)
        page.click('#problemsTab')
        prob_now = page.text_content('#probList')
        assert '编译' not in prob_now, f'stale build diag remained immediately after edit: {prob_now!r}'

        # 6. Regression: semicolon quick fix preserves leading block comment
        page.click('#editor .cm-content')
        page.keyboard.press('Control+a')
        page.keyboard.type('#include <reg52.h>\nvoid main(void) {\n  /* note */ unsigned char x = 1\n  while (1) {}\n}\n')
        page.wait_for_timeout(550)
        page.click('#problemsTab')
        fix_btn = page.locator('.probFixBtn:has-text("分号")').first
        assert fix_btn.count() > 0, f'expected semicolon quick fix button, got: {page.text_content("#probList")!r}'
        fix_btn.click()
        page.wait_for_timeout(120)
        src = page.evaluate("() => [...document.querySelectorAll('#editor .cm-line')].map(l => l.textContent).join('\\n')")
        assert '/* note */ unsigned char x = 1;' in src, src
        assert '/* not;e' not in src, src
        metrics['semi_fix_leading_comment'] = 'ok'

        # 7. Regression: moveDir & copyDir preserve per-file encodings metadata
        gbk_zip = BytesIO()
        uvproj = (
            '<?xml version="1.0" encoding="UTF-8"?><Project><Targets><Target>'
            '<TargetOption><TargetCommonOption><Device>STC89C52RC</Device></TargetCommonOption></TargetOption>'
            '<Groups><Group><Files><File><FileName>main.c</FileName><FilePath>.\\子包\\main.c</FilePath></File></Files></Group></Groups>'
            '</Target></Targets></Project>'
        )
        with zipfile.ZipFile(gbk_zip, 'w', compression=zipfile.ZIP_DEFLATED) as z:
            z.writestr('编码测试/编码测试.uvproj', uvproj.encode('utf-8'))
            z.writestr('编码测试/子包/main.c', '#include <reg52.h>\n// 中文测试\nvoid main(void){while(1){}}\n'.encode('gbk'))
            z.writestr('编码测试/README.md', '# 测试\n'.encode('utf-8'))
        tmp_gbk = Path('/tmp/dj_beta1_gbk.zip')
        tmp_gbk.write_bytes(gbk_zip.getvalue())
        page.set_input_files('#picker', str(tmp_gbk))
        page.wait_for_selector('#zipPreview:not([hidden])')
        page.click('#choices button:has-text("导入工作区")')
        page.wait_for_selector('#files .rootTitle[data-path$="/子包"]')
        tmp_gbk.unlink(missing_ok=True)
        sub_path = page.locator('#files .rootTitle[data-path$="/子包"]').first.get_attribute('data-path')
        root_name = sub_path.split('/', 1)[0]
        # Copy subdir <root>/子包 -> <root>/副本子包
        page.click(f'#files .rootTitle[data-path="{sub_path}"] .moreAction')
        page.click('#treeMenu button:has-text("复制目录")')
        page.fill('#answer', '副本子包')
        page.click('#choices button:has-text("复制")')
        page.wait_for_selector(f'#files .rootTitle[data-path="{root_name}/副本子包"]')
        # Move subdir <root>/子包 -> <root>/新子包
        page.click(f'#files .rootTitle[data-path="{sub_path}"] .moreAction')
        page.click('#treeMenu button:has-text("重命名 / 移动目录")')
        page.fill('#answer', '新子包')
        page.click('#choices button:has-text("确定")')
        page.wait_for_selector(f'#files .rootTitle[data-path="{root_name}/新子包"]')
        page.wait_for_timeout(700)
        last_draft = page.evaluate("() => window.__savedDrafts.at(-1)")
        parsed = json.loads(last_draft)
        enc_folder = next(f for f in parsed['folders'] if f['name'] == root_name)
        assert enc_folder.get('encodings', {}).get('副本子包/main.c') == 'gbk', enc_folder.get('encodings')
        assert enc_folder.get('encodings', {}).get('新子包/main.c') == 'gbk', enc_folder.get('encodings')
        metrics['copydir_movedir_preserve_encoding'] = 'ok'

        b.close()
    assert not errors, errors
    print('PASS beta.1 browser stress & regressions ::', json.dumps(metrics, ensure_ascii=False))


if __name__ == '__main__':
    main()
