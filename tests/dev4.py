"""Offline dev.4 regressions: multi-format, Markdown safety/preview, ZIP preview/security, UTF-8/GBK, HarmonyOS external open/share."""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright
import base64, json, os, zipfile

app = (Path(__file__).resolve().parents[1] / "entry/src/main/resources/rawfile/index.html").as_uri()
PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)
errors = []

def wait(p, expr, timeout=8000):
    p.wait_for_function("() => " + expr, timeout=timeout)

def edit(p, text):
    p.click(".cm-content")
    p.keyboard.press("Control+a")
    p.keyboard.insert_text(text)

def editor(p):
    return p.inner_text(".cm-content").replace("\xa0", " ")

with sync_playwright() as w, TemporaryDirectory() as tmp:
    d = Path(tmp)
    opts = {"headless": True, "args": ["--no-sandbox"]}
    if os.getenv("TEST_BROWSER"):
        opts["executable_path"] = os.environ["TEST_BROWSER"]
    browser = w.chromium.launch(**opts)
    ctx = browser.new_context(offline=True, viewport={"width": 1280, "height": 800})
    p = ctx.new_page()
    p.set_default_timeout(6000)
    p.on("pageerror", lambda e: errors.append(str(e)[:240]))
    p.on("request", lambda r: errors.append("NET:" + r.url[:120]) if r.url.startswith(("http:", "https:")) else None)
    p.add_init_script("""
      window.sentOps = [];
      window.nativeShareStub = false;
    """)
    p.goto(app)
    p.wait_for_selector(".cm-content")

    # 1. Create TXT / JSON / ASM / MD with Chinese filename & edit/undo/compile isolation
    for fname, body in [
        ("笔记.txt", "实验记录 1\n第二行\n"),
        ("配置.json", '{\n  "baud": 2400,\n  "enabled": true\n}\n'),
        ("boot.asm", "ORG 0000H\n; 启动代码\nSJMP $\nEND\n"),
        ("说明(1).md", "# 实验标题\n\n| 左 | 中 | 右 |\n| --- | :---: | ---: |\n| a | b | c |\n\n```c\n// comment\nvoid main(void) { return; }\n```\n"),
    ]:
        p.click('#wsMore');p.click("#add")
        p.fill("#answer", fname)
        p.click("#choices .primary")
        edit(p, body)
        assert fname.split(".")[0] in p.inner_text("#tabs") or fname in p.inner_text("#tabs")
    # Undo/redo works on ASM
    p.click('.tabName[title="C51_Project/boot.asm"]')
    edit(p, "ORG 0000H\nNOP\nEND\n")
    p.click("#undo")
    assert "SJMP" in editor(p)
    p.click("#redo")
    assert "NOP" in editor(p)
    # Build main.c cleanly even with TXT/JSON/ASM/MD in the same folder
    p.click("#build")
    wait(p, "document.querySelector('#output').textContent.includes('构建成功')")
    print("PASS TXT/JSON/ASM/MD editing, Chinese names, undo/redo and compile isolation")

    # 2. Markdown preview: table alignment, syntax highlight, copy button, dark theme & XSS/bridge guard
    md_zip = d / "文档包.zip"
    md_body = "\n".join([
        "# 安全测试",
        "",
        "| 名称 | 居中 | 数值 |",
        "| --- | :---: | ---: |",
        "| LED | **亮** | 42 |",
        "",
        "![合法图片](img/示例图.png)",
        "![越界图片](../secret.png)",
        "![外链图片](https://evil.example/a.png)",
        "![伪协议](javascript:window.xss=9)",
        "![SVG](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)",
        "",
        "<script>window.xss=1</script>",
        "<img src=x onerror=window.xss=2>",
        "[危险链接](javascript:window.xss=3)",
        '<a onclick="window.djDevice&&window.djDevice.post(\'evil\')">桥</a>',
        "",
        "```c",
        "// 注释",
        "unsigned char x = 0xFE;",
        "```",
    ])
    with zipfile.ZipFile(md_zip, "w") as z:
        z.writestr("文档包/main.c", ('#include <reg52.h>\n// 中文GBK\nvoid main(void){while(1){}}\n').encode("gbk"))
        z.writestr("文档包/README.md", md_body.encode("utf-8"))
        z.writestr("文档包/img/示例图.png", PNG_1X1)
        z.writestr("文档包/old.hex", ":00000001FF\n")
        z.writestr("文档包/ignore.exe", b"MZ")

    # First cancel preview -> workspace must remain unchanged
    before_folders = p.locator(".folderRoot").count()
    p.set_input_files("#picker", str(md_zip))
    p.wait_for_selector("#zipPreview:not([hidden])")
    preview_txt = p.inner_text("#zipPreview")
    assert "文档包/README.md" in preview_txt and "GBK" in preview_txt and "UTF-8" in preview_txt
    assert "文档包/old.hex" in preview_txt and "HEX" in preview_txt
    p.click('#choices .subtle:has-text("取消")')
    assert p.locator(".folderRoot").count() == before_folders

    # Now confirm import
    p.set_input_files("#picker", str(md_zip))
    p.wait_for_selector("#zipPreview:not([hidden])")
    p.click("#choices .primary")
    wait(p, "document.querySelectorAll('.folderRoot').length === 2")
    p.click('.fileName[title="文档包/README.md"]')
    p.click('#mdModes button[data-md="preview"]')
    p.wait_for_selector("#mdPreview:not([hidden])")

    # Table alignment
    ths = p.locator("#mdPreview th")
    assert ths.count() == 3
    assert "center" in ths.nth(1).get_attribute("style")
    assert "right" in ths.nth(2).get_attribute("style")

    # Relative safe raster image loaded via data URL; blocked images rendered as placeholders
    imgs = p.locator("#mdPreview img")
    assert imgs.count() == 1
    assert imgs.first.get_attribute("src").startswith("data:image/png;base64,")
    assert imgs.first.evaluate("el => el.complete && el.naturalWidth === 1")
    assert p.locator("#mdPreview .mdImgMiss").count() == 4
    prev_text = p.inner_text("#mdPreview")
    assert "<script>window.xss=1</script>" in prev_text
    assert p.evaluate("window.xss") is None
    assert p.locator("#mdPreview a[href^='javascript:']").count() == 0

    # Code highlighting & copy button
    assert p.locator("#mdPreview .tok-kw").count() >= 1
    assert p.locator("#mdPreview .tok-com").count() >= 1
    p.click("#mdPreview .mdCopy")
    wait(p, "document.querySelector('#mdPreview .mdCopy').textContent.includes('已复制')")

    # Dark mode switches Markdown preview background cleanly
    p.click("#theme")
    p.click('[data-theme="light"]')
    light_bg = p.eval_on_selector("#mdPreview", "e => getComputedStyle(e).backgroundColor")
    p.click('[data-theme="dark"]')
    p.keyboard.press('Escape')
    dark_bg = p.eval_on_selector("#mdPreview", "e => getComputedStyle(e).backgroundColor")
    assert light_bg != dark_bg
    p.click('#mdModes button[data-md="split"]')
    assert p.is_visible("#editor") and p.is_visible("#mdPreview")
    print("PASS Markdown table, relative PNG, code highlight/copy, dark mode and XSS/bridge safety")

    # 3. Collision-safe re-import & mixed-encoding ZIP export round-trip
    export_zip = d / "mixed_out.zip"
    p.click("#export")
    with p.expect_download() as ev:
        p.click("#saveZip")
    ev.value.save_as(export_zip)
    with zipfile.ZipFile(export_zip) as z:
        assert "中文GBK" in z.read("main.c").decode("gbk")
        assert "安全测试" in z.read("README.md").decode("utf-8")
        assert z.read("img/示例图.png") == PNG_1X1
    # Re-import same ZIP -> auto-renamed without overwriting 文档包
    p.set_input_files("#picker", str(md_zip))
    p.wait_for_selector("#zipPreview:not([hidden])")
    p.click("#choices .primary")
    wait(p, "document.querySelectorAll('.folderRoot').length === 3")
    assert p.locator('[data-path="文档包/"]').count() == 1
    assert p.locator('[data-path="文档包_2/"]').count() == 1

    # Malicious traversal ZIP rejected without changing workspace
    evil_zip = d / "evil.zip"
    with zipfile.ZipFile(evil_zip, "w") as z:
        z.writestr("../escape.c", "bad")
    p.set_input_files("#picker", str(evil_zip))
    wait(p, "document.querySelector('#toast').textContent.includes('路径穿越')")
    assert p.locator(".folderRoot").count() == 3
    print("PASS ZIP preview cancel/confirm, collision-safe re-import, mixed encoding round-trip and traversal reject")

    # 4. Simulated HarmonyOS external open protecting unsaved edits & share bridge
    p.close()
    p2 = ctx.new_page()
    p2.set_default_timeout(6000)
    p2.on("pageerror", lambda e: errors.append(str(e)[:240]))
    p2.add_init_script("""
      window.sent = [];
      window.djDevice = { post(s) {
        const req = JSON.parse(s);
        window.sent.push(req);
        if (req.op === 'ready') setTimeout(() => djReceive('draft'), 5);
        if (req.op === 'share') setTimeout(() => djReceive('shared', 'saved', req.name), 5);
      }};
    """)
    p2.goto(app)
    p2.wait_for_selector(".cm-content")
    edit(p2, "#include <reg52.h>\n// UNSAVED_LOCAL_EDIT\nvoid main(void){while(1){}}\n")
    assert p2.locator(".tab.current.dirty").count() == 1
    b64_ext = base64.b64encode(b"#include <reg52.h>\n// EXTERNAL_FILE\nvoid main(void){while(1){}}\n").decode()
    p2.evaluate(f"() => {{ djReceive('part', '{b64_ext}'); djReceive('file', 'share_demo.c'); djReceive('opened', 'external'); }}")
    p2.wait_for_selector("#veil:not([hidden])")
    assert "未保存" in p2.inner_text("#explain") and "share_demo" in p2.inner_text("#question")
    p2.click("#choices .primary")
    wait(p2, "document.querySelectorAll('.folderRoot').length === 2")
    assert "EXTERNAL_FILE" in editor(p2)
    p2.click('.fileName[title="C51_Project/main.c"]')
    assert "UNSAVED_LOCAL_EDIT" in editor(p2)
    p2.click("#export")
    p2.click("#shareSource")
    wait(p2, "document.querySelector('#toast').textContent.includes('不支持系统分享')")
    assert p2.evaluate("window.sent.some(x => x.op === 'share' && x.name === 'main.c')")
    print("PASS simulated HarmonyOS external open protects unsaved draft & isolates project, share fallback toast")

    p2.click('#wsMore');p2.click('#openSide')
    assert p2.evaluate("sent.some(x => x.op === 'open' && x.zipOnly === true)")
    p2.evaluate("""data => {
        djReceive('part',data);djReceive('file','示例.ZIP');djReceive('opened','open')
    }""", base64.b64encode(md_zip.read_bytes()).decode())
    p2.wait_for_selector('#zipPreview:not([hidden])')
    p2.click('#choices .primary')
    p2.wait_for_selector('.fileName[title="示例/main.c"]')
    p2.click('.fileName[title="C51_Project/main.c"]')
    assert "UNSAVED_LOCAL_EDIT" in editor(p2)
    print("PASS native ZIP bridge, preview and draft isolation")
    p2.close()
    browser.close()
    assert not errors, errors
