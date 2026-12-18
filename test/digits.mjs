// Every screen is read as text and checked for Arabic-Indic digits.
//
// The reason is not style. The Arabic-Indic zero is a dot and «٥» is a small
// ring, so «١٠٠» and «١٠» collapse into the same shape at small sizes; a health
// bar at full size read as ten percent. Latin 0-9 everywhere, on every screen,
// including the settings screen a screenshot walk never opens.
//
// Usage: node test/digits.mjs [path-to-index.html]   (default: dist/index.html)
// Exit code 0 = clean, 1 = a screen printed an Arabic-Indic digit.
import puppeteer from 'puppeteer-core';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { readFileSync } from 'node:fs';

const here = dirname(fileURLToPath(import.meta.url));
const target = resolve(process.argv[2] || resolve(here, '..', 'dist', 'index.html'));
const CHROME = process.env.CHROME || '/opt/google/chrome/chrome';
const BAD = /[\u0660-\u0669\u06F0-\u06F9]/;   // Arabic-Indic and Extended Arabic-Indic

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];

async function scan(page, screen) {
  const text = await page.evaluate(() => document.body.innerText || '');
  const found = [...new Set((text.match(BAD) || []))];
  const where = found.length
    ? text.split('\n').filter((l) => BAD.test(l)).slice(0, 4)
    : [];
  results.push({ screen, ok: found.length === 0, found, where });
}

async function click(page, selector) {
  const el = await page.$(selector);
  if (!el) throw new Error('missing element ' + selector);
  const box = await el.boundingBox();
  if (!box) throw new Error('element not visible ' + selector);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

async function open(browser, { noWebGL = false } = {}) {
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await page.evaluateOnNewDocument((flag) => {
    try { localStorage.removeItem('racer3d_progress_v1'); } catch (e) {}
    if (!flag) return;
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      if (/webgl/i.test(String(type))) return null;
      return orig.call(this, type, ...rest);
    };
  }, noWebGL);
  await page.goto('file://' + target, { waitUntil: 'load', timeout: 45000 });
  return page;
}

// A screen walk cannot see a hardcoded default that the script overwrites a
// moment after load, and that is exactly where three of these were hiding. So
// the files themselves are read as text first: in the shipped, minified files
// every Arabic-Indic digit is a string the app can print.
const staticHits = [];
for (const name of ['index.html', 'bundle.js', 'fallback.js']) {
  let text = '';
  try {
    text = readFileSync(join(dirname(target), name), 'utf8');
  } catch (e) {
    continue;
  }
  const found = [...new Set(text.match(BAD) || [])];
  if (found.length) staticHits.push({ file: name, found });
}
results.push({
  screen: 'shipped files read as text (' + ['index.html', 'bundle.js', 'fallback.js'].join(', ') + ')',
  ok: staticHits.length === 0,
  found: staticHits.flatMap((h) => h.found),
  where: staticHits.map((h) => h.file + ': ' + h.found.join(' ')),
});

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'],
});

try {
  // ---- 3D mode: menu, settings, race, pause
  let page = await open(browser);
  await page.waitForFunction(() => window.__racer3dOK === true, { timeout: 40000 });
  await sleep(1500);
  await scan(page, '3D level select');

  await click(page, '#btnSettings');
  await sleep(700);
  await scan(page, '3D settings');
  await click(page, '#btnCloseSettings');
  await sleep(500);

  await click(page, '#levelGrid .lv:not(.locked)');
  await sleep(150);
  await scan(page, '3D countdown');
  await sleep(2400);
  await scan(page, '3D race');

  await click(page, '#btnPause');
  await sleep(700);
  await scan(page, '3D pause');
  await click(page, '#btnResume');
  await sleep(500);
  await scan(page, '3D race after resume');
  await page.close();

  // ---- error card, then the simplified mode's own screens
  page = await open(browser, { noWebGL: true });
  await sleep(2000);
  await scan(page, 'graphics error card');

  await click(page, '#btnSoftMode');
  await sleep(2500);
  await scan(page, '2D level select');

  await click(page, '#levelGrid .lv:not(.locked)');
  await sleep(150);
  await scan(page, '2D countdown');
  await sleep(2400);
  await scan(page, '2D race');

  await click(page, '#btnPause');
  await sleep(700);
  await scan(page, '2D pause');
  await page.close();
} finally {
  await browser.close();
}

let failed = 0;
for (const r of results) {
  if (r.ok) {
    console.log('PASS  ' + r.screen);
  } else {
    failed++;
    console.log('FAIL  ' + r.screen + '  -> ' + r.found.map((c) => c + ' (U+' + c.codePointAt(0).toString(16).toUpperCase() + ')').join(', '));
    for (const line of r.where) console.log('        ' + line.trim().slice(0, 90));
  }
}
console.log('\n' + (results.length - failed) + '/' + results.length + ' screens clean');
process.exit(failed ? 1 : 0);
