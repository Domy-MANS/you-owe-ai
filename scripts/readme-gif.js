#!/usr/bin/env node
"use strict";
// Records the README demo GIFs (docs/img/demo-{en,zh}.gif) from the built page in real Chrome:
// the home page, the invoice printing, AI court overruling an excuse, the plea, a charge, and the IOU.
// Run: npm run gif   (needs Chrome and python3 with Pillow, which stitches the frames into a GIF)
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const puppeteer = require("puppeteer-core");

const CHROME = process.env.CHROME_PATH || {
  darwin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  linux: "/usr/bin/google-chrome",
  win32: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
}[process.platform];
const ROOT = path.join(__dirname, "..");
const PAGE = "file://" + path.join(ROOT, "docs", "index.html");
const W = 360, H = 740;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// stitched with Pillow: each frame keeps the time it was on screen; the last one lingers
const STITCH = `
import sys, json
from PIL import Image
d = sys.argv[1]; out = sys.argv[2]; frames = json.load(open(d + "/frames.json"))
ims = [Image.open(d + "/" + f["file"]).convert("RGB").resize((${W}, ${H}), Image.LANCZOS) for f in frames]
# one palette for every frame, so what doesn't move stays byte-identical and Pillow only stores what changed:
# most of it from the paper and ink, and 40 colors kept for the small bright things (the parrot, the emoji, the stamps)
step = max(1, len(ims) // 12); sample = ims[::step] + [ims[-1]]
sheet = Image.new("RGB", (${W}, ${H} * len(sample)))
for i, im in enumerate(sample): sheet.paste(im, (0, ${H} * i))
base = sheet.quantize(colors=215, method=Image.Quantize.MEDIANCUT).getpalette()[:215 * 3]
hsv = sheet.convert("HSV"); vivid = [p for p, (h, s, v) in zip(sheet.getdata(), hsv.getdata()) if s > 110 and v > 60]
extra = []
if vivid:
    vi = Image.new("RGB", (len(vivid), 1)); vi.putdata(vivid)
    extra = vi.quantize(colors=40, method=Image.Quantize.MEDIANCUT).getpalette()[:40 * 3]
palette = Image.new("P", (1, 1)); palette.putpalette(base + extra + [0] * (768 - len(base) - len(extra)))
pal = [im.quantize(palette=palette, dither=Image.Dither.NONE) for im in ims]
pal[0].save(out, save_all=True, append_images=pal[1:], duration=[f["ms"] for f in frames], loop=0, optimize=True, disposal=1)
`;

function setup() {
  window.__clockFake = function () { return { n: 1024, sum: 253100, guilty: 440, refuse: 584, order: 1024, pct: 87 }; };
  try { localStorage.clear(); } catch (e) {}
  // the incoming call has its own screenshot (call-*.png); here it would sit on top of everything
  document.addEventListener("DOMContentLoaded", function () {
    var s = document.createElement("style"); s.textContent = ".call-bar, .call-missed { display: none !important; }"; document.head.appendChild(s);
  });
}

(async () => {
  execFileSync(process.execPath, [path.join(ROOT, "scripts", "build-web.js")]);
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new" });

  for (const lang of ["en", "zh"]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yoa-gif-"));
    const pg = await browser.newPage();
    await pg.setViewport({ width: W, height: H, deviceScaleFactor: 2 });
    await pg.evaluateOnNewDocument(setup);
    await pg.goto(`${PAGE}?lang=${lang}`);
    await sleep(600);

    // a frame every ~130 ms, for as long as the script below runs
    const frames = []; let rec = true;
    const recorder = (async () => {
      while (rec) {
        const t = Date.now(), file = `f${String(frames.length).padStart(4, "0")}.png`;
        await pg.screenshot({ path: path.join(dir, file) });
        frames.push({ file, t });
        const left = 130 - (Date.now() - t); if (left > 0) await sleep(left);
      }
    })();
    const until = async (sel, ms = 20000) => pg.waitForSelector(sel, { timeout: ms });
    const turnTo = async (sel) => {
      for (let i = 0; i < 14 && !(await pg.$(".slide.on " + sel)); i++) { await pg.keyboard.press("ArrowRight"); await sleep(350); }
    };

    await sleep(1200); // the home page
    await pg.evaluate(() => { const me = JSON.parse(JSON.stringify(window.VW_DEMO)); me.demo = false; window.__vw.show(me, true); });
    await until(".slide.on .ct-def"); await sleep(1800); // the invoice prints, autoplay goes to court
    // taps go through the page itself: a mouse click can get lost while a screenshot is being taken
    const tap = (sel) => pg.$eval(sel, (el) => el.click());
    await tap('.slide.on .ct-def[data-d="thanks"]'); await sleep(2600); // overruled
    await until('.plea-btn[data-p="refuse"]'); await tap('.plea-btn[data-p="refuse"]'); await sleep(2600); // the gavel
    await turnTo(".rc-item.big"); await sleep(2200); // a charge: noise pollution
    await turnTo("#card"); await sleep(1800); // the IOU
    rec = false; await recorder;

    // a frame lasts until the next one; the IOU stays up a while before the loop starts over
    const list = frames.map((f, i) => ({ file: f.file, ms: i + 1 < frames.length ? frames[i + 1].t - f.t : 3500 }));
    fs.writeFileSync(path.join(dir, "frames.json"), JSON.stringify(list));
    const out = path.join(ROOT, "docs", "img", `demo-${lang}.gif`);
    execFileSync("python3", ["-I", "-c", STITCH, dir, out]);
    fs.rmSync(dir, { recursive: true, force: true });
    await pg.close();
    console.log(`docs/img/demo-${lang}.gif (${frames.length} frames, ${(fs.statSync(out).size / 1e6).toFixed(1)} MB)`);
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
