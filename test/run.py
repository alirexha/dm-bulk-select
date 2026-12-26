#!/usr/bin/env python3
"""Checks the extension on a local model of an Instagram chat. No account and no network:
every request to www.instagram.com is answered from test/fixture/, and anything else is blocked.

Setup:   pip install -r test/requirements.txt && playwright install chromium
Run:     python test/run.py
         python test/run.py --packed dist/dm-bulk-select-1.0.0.zip   (test a packed file)
         python test/run.py --picture docs/screenshot.png      (make the README picture)
"""
import argparse
import pathlib
import sys
import tempfile
import zipfile
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
ORIGIN = "https://www.instagram.com"
fails = 0


def check(name, ok, detail=""):
    global fails
    fails += not ok
    print(f"{'PASS' if ok else 'FAIL'} {name}{f'  [{detail}]' if detail else ''}")


def open_browser(p, ext, profile, **options):
    # Extensions need the full Chromium, so channel="chromium" and not the small headless shell.
    return p.chromium.launch_persistent_context(
        profile, channel="chromium", headless=True,
        args=[f"--disable-extensions-except={ext}", f"--load-extension={ext}"], **options)


class Fake:
    """Stands in for www.instagram.com and keeps a log of every request."""

    def __init__(self):
        self.requests = []

    def __call__(self, route):
        req = route.request
        url = urlsplit(req.url)
        self.requests.append(f"{req.method} {url.scheme}://{url.netloc}{url.path}")
        if f"{url.scheme}://{url.netloc}" != ORIGIN:
            route.abort()
        elif url.path.startswith("/direct/t/"):
            route.fulfill(path=ROOT / "test/fixture/index.html", content_type="text/html; charset=utf-8")
        elif url.path.startswith("/art/"):
            route.fulfill(path=ROOT / "docs" / url.path[1:], content_type="image/svg+xml")
        else:
            route.abort()


STATE = """() => ({
  boxes: document.querySelectorAll('.dmbs-check').length,
  ticked: document.querySelectorAll('.dmbs-check[aria-checked="true"]').length,
  bar: document.querySelector('.dmbs-bar').classList.contains('dmbs-show'),
  scanning: document.querySelector('.dmbs-bar').classList.contains('dmbs-scanning'),
  count: document.querySelector('.dmbs-count').textContent,
  toast: document.querySelector('.dmbs-toast').textContent,
  opened: window.__opened || 0,
  pageSaw: window.__pageSaw || 0,
})"""


def picture(p, ext, profile, out):
    ctx = open_browser(p, ext, profile, viewport={"width": 860, "height": 820}, device_scale_factor=2)
    ctx.route("**/*", Fake())
    page = ctx.new_page()
    page.goto(f"{ORIGIN}/direct/t/100/")
    page.wait_for_selector(".dmbs-check", state="attached")
    page.evaluate("document.getElementById('scroller').scrollTop = 0")
    page.wait_for_timeout(400)
    boxes = page.locator(".dmbs-check")
    seen = sorted((b for b in boxes.all() if 60 < b.bounding_box()["y"] < 700), key=lambda b: b.bounding_box()["y"])
    seen[0].click()
    seen[-1].click(modifiers=["Shift"])
    page.mouse.move(990, 10)
    page.wait_for_timeout(500)
    page.screenshot(path=out)
    ctx.close()
    print("wrote", out)


def run(p, ext, profile):
    fake = Fake()
    ctx = open_browser(p, ext, profile, viewport={"width": 1280, "height": 900})
    ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=ORIGIN)
    ctx.route("**/*", fake)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type in ("error", "warning") else None)

    def load():
        page.goto(f"{ORIGIN}/direct/t/100/")
        page.wait_for_selector(".dmbs-check", state="attached")
        page.wait_for_timeout(200)

    state = lambda: page.evaluate(STATE)
    press = lambda act: page.click(f".dmbs-bar [data-act={act}]")
    clip = lambda: page.evaluate("navigator.clipboard.readText()")
    top = lambda: page.evaluate("document.getElementById('scroller').scrollTop")
    boxes = page.locator(".dmbs-check")

    def scan_done():
        page.wait_for_function("!document.querySelector('.dmbs-bar').classList.contains('dmbs-scanning')", timeout=60000)

    def on_screen():
        return sorted((b for b in boxes.all() if 80 < b.bounding_box()["y"] < 700), key=lambda b: b.bounding_box()["y"])

    load()
    truth = page.evaluate("window.__messages.filter(m => m.kind === 'reel' || m.kind === 'p').map(({kind, code, out, ts, slot}) => ({kind, code, out, ts, slot}))")
    mine = sum(m["out"] for m in truth)
    links = []
    for m in sorted(truth, key=lambda m: m["ts"]):
        links.append(f"https://www.instagram.com/{m['kind']}/{m['code']}/")
    unique = list(dict.fromkeys(links))

    want = page.evaluate("[...document.querySelectorAll('[data-share]')].length")
    check("only shared reels and posts get a box", state()["boxes"] == want > 0, f"{want} boxes")
    check("the bar is hidden before a tick", not state()["bar"])
    on_screen()[-1].click()
    s = state()
    check("a click ticks one share", s["count"] == "1 selected" and s["bar"], s["count"])
    on_screen()[-1].dblclick()
    s = state()
    check("the page never sees a press on a box", s["opened"] == 0 and s["pageSaw"] == 0)
    page.keyboard.press("Escape")

    # All: older messages load late, and rows far from the screen leave the page.
    on_screen()[-1].click()
    y = top()
    press("all")
    check("the walk shows its progress", state()["scanning"] and "found" in state()["count"], state()["count"])
    scan_done()
    s = state()
    check("All finds every share in the chat", s["count"] == f"{len(truth)} selected", s["count"])
    check("the message says how far back it went", s["toast"].startswith("Checked back to "), s["toast"])
    check("the chat is back where it was", abs(top() - y) < 3)
    press("copy")
    page.wait_for_function("document.querySelector('.dmbs-toast').textContent.startsWith('Copied')")
    check("copied text is exact, oldest first, repeats left out", clip() == " - ".join(unique), state()["toast"])
    press("mine")
    check("Mine", state()["count"] == f"{mine} selected", state()["count"])
    press("theirs")
    check("Theirs", state()["count"] == f"{len(truth) - mine} selected", state()["count"])
    page.keyboard.press("Escape")
    s = state()
    check("Esc clears and hides the bar", s["ticked"] == 0 and not s["bar"])

    # Shift+click over rows that were never on the page.
    load()
    first = on_screen()[-1]
    a = int(first.locator("xpath=ancestor::*[@data-slot]").get_attribute("data-slot"))
    first.click()
    page.evaluate("document.getElementById('scroller').scrollTop -= 2400")
    page.wait_for_timeout(400)
    second = on_screen()[0]
    b = int(second.locator("xpath=ancestor::*[@data-slot]").get_attribute("data-slot"))
    second.click(modifiers=["Shift"])
    page.wait_for_timeout(200)
    scan_done()
    between = sum(min(a, b) <= m["slot"] <= max(a, b) for m in truth)
    check("Shift+click ticks everything between, with no holes", state()["count"] == f"{between} selected", state()["count"])

    # Another chat opens during that walk.
    load()
    on_screen()[-1].click()
    page.evaluate("document.getElementById('scroller').scrollTop -= 2400")
    page.wait_for_timeout(400)
    on_screen()[0].click(modifiers=["Shift"])
    page.wait_for_timeout(200)
    page.evaluate("window.__openInApp('200')")
    page.wait_for_timeout(2500)
    s = state()
    check("opening another chat clears the selection", s["ticked"] == 0 and not s["bar"], s["count"])

    # Esc stops the walk and keeps what it found.
    load()
    on_screen()[-1].click()
    press("all")
    page.wait_for_timeout(900)
    page.keyboard.press("Escape")
    scan_done()
    page.wait_for_timeout(100)
    kept = int(state()["count"].split()[0])
    check("Esc stops the walk and keeps what it found", 0 < kept < len(truth), state()["toast"])

    # Keyboard only.
    load()
    on_screen()[-1].focus()
    page.keyboard.press("Space")
    check("Space ticks a focused box", state()["count"] == "1 selected")
    page.keyboard.press("Escape")
    check("Esc works while a box has the focus", not state()["bar"])

    extra = {r for r in fake.requests if not r.startswith((f"GET {ORIGIN}/direct/t/", f"GET {ORIGIN}/art/")) and not r.endswith("/favicon.ico")}
    check("the extension made no request at all", not extra, ", ".join(sorted(extra)) or f"{len(fake.requests)} page requests seen")
    check("no page errors", not errors, "; ".join(errors))
    ctx.close()


def main():
    args = argparse.ArgumentParser()
    args.add_argument("--packed", help="test this .zip or .xpi instead of extension/")
    args.add_argument("--picture", help="write the README picture here and stop")
    args = args.parse_args()
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as p:
        ext = ROOT / "extension"
        if args.packed:
            ext = pathlib.Path(tmp) / "extension"
            with zipfile.ZipFile(args.packed) as z:
                z.extractall(ext)
        print("extension:", args.packed or "extension/")
        profile = str(pathlib.Path(tmp) / "profile")
        if args.picture:
            picture(p, ext, profile, args.picture)
            return
        run(p, ext, profile)
    print(f"RESULT: {fails} FAILED" if fails else "RESULT: ALL PASS")
    sys.exit(1 if fails else 0)


main()
