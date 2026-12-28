#!/usr/bin/env node
/**
 * Stage a built quizmill app for the iOS shell.
 *
 *   node ios/prepare.mjs <built-app-dir>
 *
 * `<built-app-dir>` is a static export — `out/` from `npm run build`, or
 * `<pack-id>-app/` from `quizmill build`. This writes ios/Generated/:
 *
 *   web/                the app, served to the web view at app://localhost/,
 *                       with ota.json — the manifest of this web build
 *   Assets.xcassets/    AppIcon (1024px, from the app's own icon), Splash
 *                       (the rounded icon, shown centred at launch) and the
 *                       LaunchBackground colour behind it (the theme colour)
 *
 * and prints `IOS_APP_NAME=…` / `IOS_BUNDLE_ID=…` lines (defaults derived
 * from the manifest, for the workflow to append to $GITHUB_ENV).
 *
 * The icon is rasterised here rather than committed so the home-screen
 * icon is always the pack's: iOS wants one opaque 1024 × 1024 PNG with NO
 * alpha channel (App Store Connect rejects the upload otherwise), so the
 * full-bleed maskable SVG is drawn over the theme colour and encoded as
 * plain RGB.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import { ensureManifest } from './manifest.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ICON_SIZE = 1024;

const appDir = process.argv[2] && path.resolve(process.argv[2]);
if (!appDir || !fs.existsSync(path.join(appDir, 'index.html'))) {
  console.error('usage: node ios/prepare.mjs <built-app-dir>   (a static export with index.html)');
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(path.join(appDir, 'manifest.webmanifest'), 'utf8'));
const generated = path.join(here, 'Generated');
fs.rmSync(generated, { recursive: true, force: true });

// --- the web app -----------------------------------------------------
// The over-the-air manifest travels inside the app, so the shell knows
// exactly which web build it was born with (see manifest.mjs).
const ota = ensureManifest(appDir);
const web = path.join(generated, 'web');
fs.cpSync(appDir, web, { recursive: true });
// No service worker in the shell: the files are already on the device, and
// a web view on a custom scheme cannot register one anyway.
fs.rmSync(path.join(web, 'sw.js'), { force: true });

// --- colours ---------------------------------------------------------
function rgb(hex, fallback) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex ?? '').trim());
  if (!m) return fallback;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}
const theme = rgb(manifest.theme_color, [59, 120, 224]);

// --- icon ------------------------------------------------------------
/** CRC-32 of a PNG chunk (type + data). */
function crc32(buf) {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}
/** RGBA pixels flattened over `over` and encoded as an 8-bit RGB PNG. */
function opaquePng(rgba, size, over) {
  const row = size * 3 + 1;
  const raw = Buffer.alloc(row * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const s = (y * size + x) * 4;
      const d = y * row + 1 + x * 3;
      const a = rgba[s + 3] / 255;
      for (let c = 0; c < 3; c++) raw[d + c] = Math.round(rgba[s + c] * a + over[c] * (1 - a));
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit, colour type 2 (RGB), no interlace
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Full-bleed artwork first: iOS cuts its own rounded square, so the
// rounded `any` icon would show its corners.
const iconFile = ['icon-maskable.svg', 'icon.svg']
  .map((name) => path.join(appDir, name))
  .find((file) => fs.existsSync(file));
if (!iconFile) {
  console.error(`✗ no icon.svg in ${appDir}`);
  process.exit(1);
}
const rendered = new Resvg(fs.readFileSync(iconFile), {
  fitTo: { mode: 'width', value: ICON_SIZE },
  // The generated initials icon asks for system-ui, which only a browser
  // resolves; fall back to the platform's own sans.
  font: { loadSystemFonts: true, defaultFontFamily: 'Helvetica Neue', sansSerifFamily: 'Helvetica Neue' },
}).render();
if (rendered.width !== ICON_SIZE || rendered.height !== ICON_SIZE) {
  console.error(`✗ ${path.basename(iconFile)} is not square (${rendered.width} × ${rendered.height})`);
  process.exit(1);
}

const assets = path.join(generated, 'Assets.xcassets');
const info = { author: 'xcode', version: 1 };
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
};
writeJson(path.join(assets, 'Contents.json'), { info });
writeJson(path.join(assets, 'AppIcon.appiconset', 'Contents.json'), {
  images: [{ filename: 'icon-1024.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }],
  info,
});
fs.writeFileSync(
  path.join(assets, 'AppIcon.appiconset', 'icon-1024.png'),
  opaquePng(rendered.pixels, ICON_SIZE, theme),
);
// The launch picture: the rounded `any` icon (its own corners, on
// transparency) at 132pt, drawn at 3× and scaled down by the system.
const SPLASH_PT = 132;
const splashFile = [path.join(appDir, 'icon.svg'), iconFile].find((file) => fs.existsSync(file));
const splash = new Resvg(fs.readFileSync(splashFile), {
  fitTo: { mode: 'width', value: SPLASH_PT * 3 },
  font: { loadSystemFonts: true, defaultFontFamily: 'Helvetica Neue', sansSerifFamily: 'Helvetica Neue' },
}).render();
writeJson(path.join(assets, 'Splash.imageset', 'Contents.json'), {
  images: [{ filename: 'splash@3x.png', idiom: 'universal', scale: '3x' }],
  info,
});
fs.writeFileSync(path.join(assets, 'Splash.imageset', 'splash@3x.png'), splash.asPng());

const background = theme;
writeJson(path.join(assets, 'LaunchBackground.colorset', 'Contents.json'), {
  colors: [
    {
      idiom: 'universal',
      color: {
        'color-space': 'srgb',
        components: Object.fromEntries(
          ['red', 'green', 'blue'].map((k, i) => [k, (background[i] / 255).toFixed(3)]).concat([['alpha', '1.000']]),
        ),
      },
    },
  ],
  info,
});

// --- identity defaults -----------------------------------------------
const name = String(manifest.short_name || manifest.name || 'quizmill');
const slug = String(manifest.name || name)
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '');
console.log(`IOS_WEB_BUILD=${ota.build}`);
console.log(`IOS_APP_NAME=${name}`);
console.log(`IOS_BUNDLE_ID=dev.quizmill.${slug || 'app'}`);
