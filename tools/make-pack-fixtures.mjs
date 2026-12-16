// Makes the demo cat file and a few hostile ones in test/fixtures/packs, and records what the REAL reader says about
// each in results.json (the app preview's stub plays these answers back, since a web page cannot run main's code).
//   node tools/make-pack-fixtures.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildPack, readPack } from '../src/main/catpack.mjs';
import { pack, png, catObject } from '../test/helpers/packkit.mjs';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures', 'packs');
fs.mkdirSync(out, { recursive: true });

// A small orange cat-ish picture (RGBA), drawn in code: no photo of anyone's cat.
function catPng(w, h, tint) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const dx = (x - w / 2) / (w * 0.4), dy = (y - h * 0.62) / (h * 0.32);
      const body = dx * dx + dy * dy < 1;
      const hx = (x - w * 0.72) / (w * 0.17), hy = (y - h * 0.4) / (h * 0.17);
      const head = hx * hx + hy * hy < 1;
      const ear = (Math.abs(x - w * 0.8) < h * 0.08 && y < h * 0.3 && y > h * 0.14) || (Math.abs(x - w * 0.66) < h * 0.07 && y < h * 0.3 && y > h * 0.16);
      const o = y * (w * 4 + 1) + 1 + x * 4;
      if (body || head || ear) { raw[o] = tint[0]; raw[o + 1] = tint[1]; raw[o + 2] = tint[2]; raw[o + 3] = 255; }
    }
  }
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const text = chunk('tEXt', Buffer.from('Comment\0made by a test script (stripped on export)'));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), text, chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// The demo cat, in a throw-away user folder, exported the way the app does it.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'packfx-'));
const dir = path.join(tmp, 'pumpkin');
fs.mkdirSync(path.join(dir, 'photos'), { recursive: true });
fs.writeFileSync(path.join(dir, 'photos', 'sit.png'), catPng(96, 96, [217, 137, 58]));
fs.writeFileSync(path.join(dir, 'photos', 'loaf.png'), catPng(96, 72, [201, 124, 48]));
fs.writeFileSync(path.join(dir, 'cat.json'), JSON.stringify({
  schemaVersion: 1, name: 'Pumpkin', pixel: { pattern: 'tabby', coat: '#d9893a', stripe: '#9a5420', light: '#f1cf98', white: 'chest', eyes: '#9fbf4a', collar: '#2f7de1' },
  photos: { poses: { sit: { file: 'photos/sit.png', h: 96, facing: 1 }, loaf: { file: 'photos/loaf.png', h: 72, facing: 1 } }, states: { sit: 'sit', loaf: 'loaf' } },
}, null, 2));
const demo = buildPack({ userRoot: tmp, id: 'pumpkin', appVersion: '1.10.0' });

const one = { poses: { sit: { file: 'photos/sit.png', h: 50, facing: 1 } }, states: { sit: 'sit' } };
const sneaky = catObject({ name: 'Sneaky', photos: one });
const packs = {
  'demo-pumpkin.deskycat': demo,
  'evil-path.deskycat': pack({ cat: sneaky, files: { 'photos/sit.png': png(), '../../Startup/run.png': png() } }),
  'evil-program.deskycat': pack({ cat: sneaky, files: { 'photos/sit.png': png(), 'photos/helper.exe': Buffer.from('MZ') } }),
  'evil-not-a-cat.deskycat': pack({ top: { format: 'desktoppet-backup' } }),
  'evil-fake-picture.deskycat': pack({ cat: sneaky, files: { 'photos/sit.png': Buffer.from('MZ this is a program, not a picture') } }),
};

const results = {};
for (const [name, buf] of Object.entries(packs)) {
  fs.writeFileSync(path.join(out, name), buf);
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  const r = readPack(buf);
  results[sha] = r.ok ? { file: name, ok: true, name: r.cat.name, pixel: r.cat.pixel, traits: r.cat.traits } : { file: name, ok: false, why: r.why };
  console.log(name, buf.length, 'bytes ->', JSON.stringify(results[sha]).slice(0, 120));
}
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2) + '\n');
fs.rmSync(tmp, { recursive: true, force: true });
