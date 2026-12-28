#!/usr/bin/env node
/**
 * The over-the-air manifest of a built app: every file and its SHA-256.
 *
 *   node ios/manifest.mjs <built-app-dir>                 write <dir>/ota.json
 *   node ios/manifest.mjs <built-app-dir> --verify <url>  check a deployed copy against it
 *
 * The iOS shell ships with the manifest of the web build inside it, and
 * asks a server for the manifest of the newest one (App/Updater.swift).
 * Where the two differ it downloads just the files whose hash changed —
 * so a content push reaches an installed app without a new app build.
 *
 *   { "format": 1, "build": "<hash of the file list>", "builtAt": <unix s>,
 *     "files": { "index.html": "<sha256>", … } }
 *
 * `build` is derived from the contents alone: the same files always give
 * the same build, so redeploying unchanged content is not an update.
 * `sw.js` is left out (the shell runs no service worker), as is the
 * manifest itself.
 *
 * --verify fetches every file from the deployed URL and compares hashes,
 * so a host that rewrites what it serves is caught here and not on a
 * phone, where one mismatch rejects the whole update.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MANIFEST = 'ota.json';
const SKIP = new Set([MANIFEST, 'sw.js']);

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

/** Build the manifest for `dir` (does not write it). */
export function buildManifest(dir) {
  const files = {};
  const walk = (rel) => {
    for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(relPath);
      else if (!SKIP.has(relPath)) files[relPath] = sha256(fs.readFileSync(path.join(dir, relPath)));
    }
  };
  walk('');
  const sorted = Object.fromEntries(Object.keys(files).sort().map((k) => [k, files[k]]));
  const build = sha256(JSON.stringify(sorted)).slice(0, 16);
  return { format: 1, build, builtAt: Math.floor(Date.now() / 1000), files: sorted };
}

/** The manifest already in `dir`, or a fresh one written there. */
export function ensureManifest(dir) {
  const file = path.join(dir, MANIFEST);
  const fresh = buildManifest(dir);
  if (fs.existsSync(file)) {
    const existing = JSON.parse(fs.readFileSync(file, 'utf8'));
    // Same contents: keep the existing one (and its builtAt), so the app
    // and the server agree on which build this is.
    if (existing.build === fresh.build) return existing;
  }
  fs.writeFileSync(file, JSON.stringify(fresh) + '\n');
  return fresh;
}

/** Percent-encode a manifest path for a URL, segment by segment. */
export const urlPath = (rel) => rel.split('/').map(encodeURIComponent).join('/');

async function verify(dir, base) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8'));
  const root = base.endsWith('/') ? base : `${base}/`;
  const remote = await (await fetch(`${root}${MANIFEST}?t=${Date.now()}`)).json();
  if (remote.build !== manifest.build) {
    console.error(`✗ ${root}${MANIFEST} is build ${remote.build}, expected ${manifest.build}`);
    return false;
  }
  const names = Object.keys(manifest.files);
  const bad = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: 12 }, async () => {
      while (next < names.length) {
        const name = names[next++];
        try {
          const res = await fetch(root + urlPath(name));
          const body = Buffer.from(await res.arrayBuffer());
          if (!res.ok || sha256(body) !== manifest.files[name]) bad.push(`${name} (${res.status})`);
        } catch (error) {
          bad.push(`${name} (${error.message})`);
        }
      }
    }),
  );
  if (bad.length) {
    console.error(`✗ ${bad.length} of ${names.length} files differ at ${root}:\n  ${bad.slice(0, 20).join('\n  ')}`);
    return false;
  }
  console.log(`✓ ${names.length} files at ${root} match build ${manifest.build}`);
  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] && path.resolve(process.argv[2]);
  if (!dir || !fs.existsSync(path.join(dir, 'index.html'))) {
    console.error('usage: node ios/manifest.mjs <built-app-dir> [--verify <url>]');
    process.exit(1);
  }
  if (process.argv[3] === '--verify') {
    process.exit((await verify(dir, process.argv[4])) ? 0 : 1);
  }
  const manifest = ensureManifest(dir);
  console.log(`✓ ${MANIFEST}: build ${manifest.build}, ${Object.keys(manifest.files).length} files`);
}
