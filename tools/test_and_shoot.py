# /// script
# dependencies = ["playwright", "pillow"]
# ///
"""Load the unpacked extension in Chromium, test it, and take store screenshots."""
import json
import os
import tempfile
from datetime import date, timedelta
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright

root = Path(__file__).parent.parent
ext, shots = root / "extension", root / "store" / "screenshots"
errors = []

with sync_playwright() as pw, tempfile.TemporaryDirectory() as profile:
    ctx = pw.chromium.launch_persistent_context(
        profile, executable_path=os.environ.get("CHROMIUM") or None, channel="chromium", headless=True, viewport={"width": 1280, "height": 800},
        args=[f"--disable-extensions-except={ext}", f"--load-extension={ext}"])
    sw = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
    url = f"chrome-extension://{sw.url.split('/')[2]}/app.html"
    page = ctx.new_page()
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(url)
    page.wait_for_selector(".card")

    js = page.evaluate

    def until(expr):  # wait_for_function needs eval, which the extension CSP blocks
        for _ in range(50):
            if js(expr):
                return
            page.wait_for_timeout(100)
        raise AssertionError(expr)
    # play, then reload: progress must survive
    page.click("[data-go=levels]")
    page.click("[data-open='41']")
    cell = js("game.given.indexOf(0)")
    good = js(f"game.sol[{cell}]")
    page.click(f"[data-cell='{cell}']")
    page.keyboard.press(str(good))
    page.keyboard.press("z")
    assert js(f"game.v[{cell}]") == 0, "undo failed"
    page.keyboard.press("y")
    assert js(f"game.v[{cell}]") == good, "redo failed"
    page.keyboard.press("h")
    filled = js("game.v.filter(Boolean).length")
    page.reload()
    page.wait_for_selector("text=Resume")
    page.click("text=Resume")
    assert js("game.v.filter(Boolean).length") == filled, "resume failed"
    assert js("game.hints") == 1
    print("resume ok")

    # double-tap on a given cell must lock the digit and leave earlier moves alone
    before = js("game.v.join()")
    page.click(f"[data-cell='{js('game.given.findIndex(x=>x)')}']")
    page.dblclick("[data-num='5']")
    assert js("game.lock") == 5 and js("game.v.join()") == before, "double-tap"
    page.click("[data-num='5']")
    print("double-tap ok")

    # solve a whole puzzle: result, streak, badge
    page.click("[data-go=levels]")
    page.click("[data-open='1']")
    for i in range(81):
        if js(f"!game.given[{i}]"):
            page.click(f"[data-cell='{i}']")
            page.keyboard.press(str(js(f"game.sol[{i}]")))
    page.wait_for_selector("dialog[open]")
    assert js("streaks().cur") == 1 and js("meta.results['1'].stars") == 3
    page.screenshot(path=shots / "5-solved.png")
    print("solve + streak ok")

    page.click("dialog >> text=Home")
    # an Evil level can be finished with hints only
    page.click("[data-go=levels]")
    page.click("[data-open='100']")
    for _ in range(90):
        if page.locator("dialog[open]").count():
            break
        page.click("[data-act=hint]")
    assert js("meta.results['100'].stars") == 1, "hint solve"
    page.click("dialog >> text=Home")
    print("hint solve ok")

    # daily puzzle opens; pause blocks input
    page.click("text=Play today")
    assert js("game.id.startsWith('d:')")
    page.click("[data-act=pause]")
    before = js("game.v.join()")
    page.keyboard.press("5")
    assert js("game.v.join()") == before, "pause"
    page.click("[data-act=pause]")
    print("daily + pause ok")

    # export, erase, import brings everything back
    page.click("[data-go=settings]")
    with page.expect_download() as dl:
        page.click("[data-act=export]")
    backup = dl.value.path()
    page.click("[data-act=reset]")
    page.click("dialog button:text-is('Erase')")
    until("Object.keys(meta.results).length === 0")
    page.click("[data-go=settings]")
    with page.expect_file_chooser() as fc:
        page.click("[data-act=import]")
    fc.value.set_files(backup)
    until("meta.results['100'] !== undefined")
    print("backup ok")

    # toolbar click: opens one tab, a second click reuses it
    count = lambda: sum(p.url == url for p in ctx.pages)
    page.close()
    for _ in range(2):
        sw.evaluate("chrome.action.onClicked.dispatch({})")
        ctx.pages[0].wait_for_timeout(1200)
    assert count() == 1, f"toolbar click opened {count()} tabs"
    page = next(p for p in ctx.pages if p.url == url)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_viewport_size({"width": 1280, "height": 800})
    js = page.evaluate
    page.wait_for_selector(".card")
    print("toolbar click ok")

    # seed a lived-in profile for screenshots (sample data, same shape the app writes)
    today = date.today()
    days = {(today - timedelta(n)).isoformat(): 1 + n % 3 for n in range(120) if n < 12 or (n > 12 and n % 5 in (0, 2))}
    results = {str(i): {"time": 150 + i * 17, "stars": 3 if i % 4 else 2, "tier": (i - 1) // 20} for i in range(1, 34)}
    badges = {n: today.isoformat() for n in ["First solve", "Ten down", "Spotless", "Quick hands", "Week streak"]}
    js(f"chrome.storage.local.set({{meta:{json.dumps({'results': results, 'days': days, 'last': '41', 'badges': badges})}}})")
    js("chrome.storage.local.get('game:41').then(o => chrome.storage.local.set({'game:41': {...o['game:41'], t: 312}}))")
    page.reload()
    page.wait_for_selector(".card")
    assert js("streaks().cur") == 12, "streak maths"
    page.screenshot(path=shots / "1-home.png")

    page.click("text=Resume")
    for i in [i for i in range(81) if js(f"!game.v[{i}]")][:14]:
        page.click(f"[data-cell='{i}']")
        page.keyboard.press(str(js(f"game.sol[{i}]")))
    page.click("[data-act=fill]")
    page.click(f"[data-cell='{js('game.v.findIndex((v,i)=>v&&!game.given[i])')}']")
    page.wait_for_timeout(3500)
    page.screenshot(path=shots / "2-play.png")
    page.click("[data-go=levels]")
    page.screenshot(path=shots / "3-levels.png")
    page.click("[data-go=stats]")
    page.screenshot(path=shots / "4-stats.png")

    page.click("[data-go=settings]")
    page.select_option("[data-set=theme]", "sunset")
    page.click("[data-go=home]")
    page.click("text=Resume")
    page.screenshot(path=shots / "5-theme.png")
    (shots / "5-solved.png").rename(root / "store" / "extra-solved.png")

    # narrow window must not scroll sideways
    page.set_viewport_size({"width": 390, "height": 800})
    for view in ("home", "levels", "stats", "settings"):
        page.click(f"[data-go={view}]")
        assert js("document.documentElement.scrollWidth <= innerWidth"), f"overflow on {view}"
    ctx.close()

assert not errors, errors
print("no console errors")

# screenshots: 24-bit, no alpha, as the store asks
for f in shots.glob("*.png"):
    Image.open(f).convert("RGB").save(f)

icon = Image.open(ext / "icons" / "128.png").convert("RGBA")
play = Image.open(shots / "2-play.png")


def font(size, bold=True):
    return ImageFont.truetype(f"/usr/share/fonts/truetype/dejavu/DejaVuSans{'-Bold' if bold else ''}.ttf", size)


for name, (w, h) in {"promo-small-440x280": (440, 280), "promo-marquee-1400x560": (1400, 560)}.items():
    im = Image.new("RGB", (w, h), "#24489a")
    d = ImageDraw.Draw(im)
    if w < 1000:
        im.paste(icon.resize((128, 128)), (156, 24), icon.resize((128, 128)))
        d.text((220, 190), "Ninefold Sudoku", font=font(34), fill="white", anchor="mm")
        d.text((220, 235), "100 levels · daily streak", font=font(20, False), fill="#ffd166", anchor="mm")
    else:
        im.paste(icon, (80, 80), icon)
        d.text((88, 270), "Ninefold Sudoku", font=font(64), fill="white", anchor="lm")
        d.text((90, 350), "100 levels · daily streak", font=font(32, False), fill="#ffd166", anchor="lm")
        d.text((90, 405), "Stop anytime. Resume anytime.", font=font(28, False), fill="white", anchor="lm")
        crop = play.crop((150, 60, 1130, 800))
        crop.thumbnail((640, 500))
        im.paste(crop, (w - crop.width - 50, (h - crop.height) // 2))
    im.save(root / "store" / f"{name}.png")
