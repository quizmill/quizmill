#!/usr/bin/env node
/**
 * Preview the iOS shell without a Mac or a simulator.
 *
 *   node ios/preview.mjs <built-app-dir> [out-dir]     (default out-dir: ios/preview)
 *
 * The native shell is a web view plus two injected files (App/Web/boot.js
 * and boot.css) and a message handler. This runs the built app in a
 * headless browser at iPhone size with those same two files injected and
 * a fake message handler that records what the native side would be told
 * — so everything on the web side of the bridge (motion, what counts as a
 * moment, the status-bar colour) can be seen and checked on Linux. Each
 * screenshot is framed with the status-bar strip in the colour the shell
 * would paint it.
 *
 * What it cannot show is the native half: the haptics, the chimes, the
 * confetti layer, the launch animation. Those run in the real simulator
 * in CI (.github/workflows/ios-shell.yml).
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(process.argv[2] ?? path.join(here, '..', 'out'));
const outDir = path.resolve(process.argv[3] ?? path.join(here, 'preview'));
fs.mkdirSync(outDir, { recursive: true });

// iPhone 15: 393 × 852pt, 59pt of status bar above the web view.
const DEVICE = { width: 393, height: 852, statusBar: 59, scale: 3 };
// PREVIEW_SCHEME=dark for the dark theme; PREVIEW_LOOK=poster|classic to
// pin the look instead of taking the pack's default.
const scheme = process.env.PREVIEW_SCHEME === 'dark' ? 'dark' : 'light';
const look = process.env.PREVIEW_LOOK ?? '';

// The same path rules as App/AssetSchemeHandler.swift.
const TYPES = {
  html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', json: 'application/json',
  txt: 'text/plain; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg',
  webp: 'image/webp', woff2: 'font/woff2', webmanifest: 'application/manifest+json',
};
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const tries = p.endsWith('/') ? [p + 'index.html'] : path.extname(p) ? [p] : [p + '/index.html', p + '.html'];
  const file = tries.map((t) => path.join(root, t)).find((f) => f.startsWith(root) && fs.existsSync(f) && fs.statSync(f).isFile());
  if (!file) return res.writeHead(404).end('Not found');
  res.writeHead(200, { 'content-type': TYPES[path.extname(file).slice(1)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: DEVICE.width, height: DEVICE.height - DEVICE.statusBar },
  deviceScaleFactor: DEVICE.scale,
  isMobile: true,
  hasTouch: true,
  colorScheme: scheme,
  // PREVIEW_VIDEO=1 also records the walk (video/*.webm in the out dir).
  ...(process.env.PREVIEW_VIDEO
    ? { recordVideo: { dir: path.join(outDir, 'video'), size: { width: DEVICE.width, height: DEVICE.height - DEVICE.statusBar } } }
    : {}),
});
const log = [];
await context.exposeBinding('__nativePost', (_source, message) => { log.push(message); });
await context.addInitScript(() => {
  window.webkit = { messageHandlers: { quizmill: { postMessage: (m) => window.__nativePost(m) } } };
});
if (look) await context.addInitScript((value) => localStorage.setItem('quizmill.look.v1', value), look);
// Exactly what the shell injects: boot.css handed over as a string, then boot.js.
await context.addInitScript(
  `window.__QUIZMILL_NATIVE_CSS__ = ${JSON.stringify(fs.readFileSync(path.join(here, 'App/Web/boot.css'), 'utf8'))};\n` +
    fs.readFileSync(path.join(here, 'App/Web/boot.js'), 'utf8'),
);

const page = await context.newPage();
const frame = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));

let shots = 0;
/** Screenshot the web view and frame it the way the shell shows it. */
async function shot(name) {
  const png = await page.screenshot();
  const colour = [...log].reverse().find((m) => m.type === 'chrome')?.colour ?? '#888';
  const [r, g, b] = (colour.match(/[\d.]+/g) ?? [0, 0, 0]).map(Number);
  const ink = 0.299 * r + 0.587 * g + 0.114 * b < 128 ? '#fff' : '#000';
  await frame.setViewportSize({ width: DEVICE.width, height: DEVICE.height });
  await frame.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1">
    <body style="margin:0;background:${colour}">
    <div style="height:${DEVICE.statusBar}px;display:flex;align-items:flex-end;justify-content:space-between;
      padding:0 34px 12px;box-sizing:border-box;font:600 17px -apple-system,Helvetica,Arial,sans-serif;color:${ink}">
      <span>9:41</span><span style="width:120px;height:35px;background:#000;border-radius:20px;margin-bottom:-4px"></span><span style="letter-spacing:2px">●●●</span></div>
    <img style="display:block;width:${DEVICE.width}px" src="data:image/png;base64,${png.toString('base64')}"></body>`);
  const file = path.join(outDir, `${String(++shots).padStart(2, '0')}-${name}.png`);
  await frame.screenshot({ path: file });
  return file;
}
const moments = () => log.filter((m) => m.type === 'moment').map((m) => m.kind);

// --- the walk -----------------------------------------------------------
await page.goto(origin + '/');
await page.waitForTimeout(150);
await shot('home-arriving'); // mid-entrance: blocks still rising
await page.waitForTimeout(900);
await shot('home');

// Into a round, and answer until one verdict of each kind has been seen.
const category = page.locator('main a[href*="/practice/"]').nth(1);
await category.tap();
await page.waitForSelector('text=Check answer');
await page.waitForTimeout(700);
await shot('question');
for (let i = 0; i < 12 && !(moments().includes('correct') && moments().includes('wrong')); i++) {
  const options = page.locator('main button:has(span)').filter({ hasNotText: /Check answer|Scratchpad|Next|Home/ });
  await options.nth(i % 2).tap();
  await page.getByRole('button', { name: 'Check answer' }).tap();
  await page.waitForSelector('[data-verdict]');
  const kind = await page.locator('[data-verdict]').getAttribute('data-verdict');
  await page.waitForTimeout(120);
  if (moments().filter((k) => k === kind).length === 1) await shot(`verdict-${kind}-landing`);
  await page.waitForTimeout(600);
  if (moments().filter((k) => k === kind).length === 1) await shot(`verdict-${kind}`);
  const next = page.getByRole('button', { name: /Next|Finish|See/ }).last();
  if (!(await next.count())) break;
  await next.tap();
  await page.waitForTimeout(400);
}
await page.goto(origin + '/progress/');
await page.waitForTimeout(900);
await shot('progress');
await page.goto(origin + '/settings/');
await page.waitForTimeout(900);
await shot('settings');

const summary = {
  scheme,
  screenshots: shots,
  taps: log.filter((m) => m.type === 'tap').length,
  moments: moments(),
  chrome: [...new Set(log.filter((m) => m.type === 'chrome').map((m) => m.colour))],
  errors,
};
console.log(JSON.stringify(summary, null, 2));
await context.close();
await browser.close();
server.close();
if (errors.length || !summary.moments.includes('correct') || !summary.chrome.length) process.exit(1);
