// The README-media GIF encoder (tools/record-gif.mjs): decoded again by an independent reader here, so a wrong LZW code size or
// frame offset shows up, and the byte scan the release relies on (only NETSCAPE2.0) is pinned.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { encodeGif, decodePng, lzw, scanGif, stray } from '../tools/record-gif.mjs';

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
function png(w, h, rgb, filter = 0) {                                    // 8-bit RGB; filter 0 (none) or 1 (sub) to exercise the unfilter
  const rows = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 3); row[0] = filter;
    for (let i = 0; i < w * 3; i++) { const v = rgb[y * w * 3 + i], left = filter && i >= 3 ? rgb[y * w * 3 + i - 3] : 0; row[1 + i] = (v - left) & 255; }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

// An independent GIF reader: global palette, graphic control (delay, transparency), LZW, frames drawn on a canvas that is kept (disposal 1).
function readGif(buf) {
  const W = buf.readUInt16LE(6), H = buf.readUInt16LE(8);
  let p = 13; const pal = []; for (let i = 0; i < 1 << ((buf[10] & 7) + 1); i++) pal.push([buf[p++], buf[p++], buf[p++]]);
  const canvas = new Array(W * H).fill(null), shots = []; let gce = null;
  while (buf[p] !== 0x3b) {
    if (buf[p] === 0x21) { const label = buf[p + 1]; p += 2; if (label === 0xf9) gce = { delay: buf.readUInt16LE(p + 2), transparent: buf[p + 1] & 1 ? buf[p + 4] : -1 }; while (buf[p]) p += buf[p] + 1; p++; }
    else {
      const x0 = buf.readUInt16LE(p + 1), y0 = buf.readUInt16LE(p + 3), w = buf.readUInt16LE(p + 5), h = buf.readUInt16LE(p + 7); p += 10;
      const min = buf[p++], data = []; while (buf[p]) { for (let i = 1; i <= buf[p]; i++) data.push(buf[p + i]); p += buf[p] + 1; } p++;
      const clear = 1 << min, eoi = clear + 1, idx = []; let size = min + 1, dict = [], prev = null, acc = 0, bits = 0, di = 0;
      const reset = () => { dict = []; for (let i = 0; i < clear; i++) dict[i] = [i]; dict[clear] = dict[eoi] = []; size = min + 1; prev = null; };
      reset();
      for (;;) {
        while (bits < size && di < data.length) { acc |= data[di++] << bits; bits += 8; }
        const code = acc & ((1 << size) - 1); acc >>>= size; bits -= size;
        if (code === clear) { reset(); continue; }
        if (code === eoi) break;
        let entry;
        if (code < dict.length) entry = dict[code]; else entry = [...prev, prev[0]];
        idx.push(...entry);
        if (prev) dict.push([...prev, entry[0]]);
        prev = entry;
        if (dict.length === (1 << size) && size < 12) size++;
      }
      assert.equal(idx.length, w * h, 'a frame decodes to exactly its pixels');
      for (let i = 0; i < idx.length; i++) if (idx[i] !== gce.transparent) canvas[(y0 + Math.floor(i / w)) * W + x0 + (i % w)] = pal[idx[i]];
      shots.push({ delay: gce.delay, pixels: canvas.map(c => c && [...c]) });
    }
  }
  return { W, H, shots };
}

test('lzw: the code size grows and the table resets without losing a pixel', () => {
  const idx = new Uint8Array(30000); let s = 1;
  for (let i = 0; i < idx.length; i++) { s = (s * 1103515245 + 12345) >>> 0; idx[i] = (s >>> 16) % (i % 7 ? 9 : 200); }
  const bytes = lzw(idx), data = Buffer.from(bytes);
  const pal = Array.from({ length: 256 }, (_, i) => [i, i, i]), head = Buffer.from('GIF89a');
  const sub = []; for (let i = 0; i < data.length; i += 255) { const part = [...data.subarray(i, i + 255)]; sub.push(part.length, ...part); } sub.push(0);
  const file = Buffer.from([...head, 200, 0, 150, 0, 0xf7, 0, 0, ...pal.flat(), 0x21, 0xf9, 4, 0, 1, 0, 0, 0, 0x2c, 0, 0, 0, 0, 200, 0, 150, 0, 0, 8, ...sub, 0x3b]);
  const got = readGif(file).shots[0].pixels.map(c => c[0]);
  assert.deepEqual(got, [...idx]);
});

test('decodePng reads sub-filtered and unfiltered rows', () => {
  const w = 5, h = 3, rgb = Uint8Array.from({ length: w * h * 3 }, (_, i) => (i * 37) & 255);
  for (const f of [0, 1]) {
    const { rgba } = decodePng(png(w, h, rgb, f));
    for (let i = 0; i < w * h; i++) assert.deepEqual([...rgba.subarray(i * 4, i * 4 + 4)], [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2], 255]);
  }
});

test('encodeGif: a moving square on a gradient round-trips, scales, loops once declared and carries no stray block', () => {
  const dir = mkdtempSync(join(tmpdir(), 'recgif-test-'));
  try {
    const w = 80, h = 48, frames = [];
    for (let n = 0; n < 12; n++) {
      const rgb = new Uint8Array(w * h * 3);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const sq = x >= 10 + n * 4 && x < 26 + n * 4 && y >= 16 && y < 32, o = (y * w + x) * 3;
        [rgb[o], rgb[o + 1], rgb[o + 2]] = sq ? [220, 40, 40] : [200 - y, 210, 230 - x];
      }
      writeFileSync(join(dir, `f${n}.png`), png(w, h, rgb));
      frames.push({ file: `f${n}.png`, t: n / 12 });
    }
    frames.push({ file: 'f11.png', t: 1 });
    const out = join(dir, 'o.gif');
    encodeGif({ dir, frames, out, fps: 12, gifWidth: 40, dither: 0 });
    const buf = readFileSync(out), info = scanGif(buf);
    assert.equal(info.width, 40); assert.equal(info.height, 24);
    assert.equal(info.frames, 12);
    assert.deepEqual(stray(info), []);
    assert.equal(info.extensions.filter(e => e.kind === 'application').length, 1);
    assert.ok(buf.includes(Buffer.from('NETSCAPE2.0')));
    const g = readGif(buf);
    assert.equal(g.shots.length, 12);
    assert.ok(g.shots.every(s => s.delay >= 2 && s.delay <= 9));
    const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 24);
    for (const n of [0, 5, 11]) {                       // the square is red where it should be, the background is the gradient
      const px = g.shots[n].pixels, sqx = Math.round((18 + n * 4) / 2);
      assert.ok(near(px[12 * 40 + sqx], [220, 40, 40]), `frame ${n}: square`);
      assert.ok(near(px[2 * 40 + 38], [198, 210, 230 - 76]) || near(px[2 * 40 + 38], [198, 210, 156]), `frame ${n}: background`);
    }
    // a still picture costs one frame, however long it lasts
    const still = join(dir, 's.gif');
    encodeGif({ dir, frames: [{ file: 'f0.png', t: 0 }, { file: 'f0.png', t: 2 }], out: still, fps: 12 });
    const si = scanGif(readFileSync(still));
    assert.equal(si.frames, 1); assert.ok(Math.abs(si.seconds - 2) < 0.05);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('scanGif reports a comment block and an application block that is not NETSCAPE2.0', () => {
  const dir = mkdtempSync(join(tmpdir(), 'recgif-test-'));
  try {
    const rgb = new Uint8Array(8 * 8 * 3).fill(120);
    writeFileSync(join(dir, 'a.png'), png(8, 8, rgb));
    const out = join(dir, 'a.gif');
    encodeGif({ dir, frames: [{ file: 'a.png', t: 0 }, { file: 'a.png', t: 1 }], out, fps: 10 });
    const clean = readFileSync(out), at = clean.indexOf(Buffer.from([0x21, 0xf9]));
    const comment = Buffer.concat([clean.subarray(0, at), Buffer.from([0x21, 0xfe, 3, 0x61, 0x62, 0x63, 0]), clean.subarray(at)]);
    const app = Buffer.concat([clean.subarray(0, at), Buffer.from([0x21, 0xff, 11, ...Buffer.from('XMP DataXMP'), 1, 0x61, 0]), clean.subarray(at)]);
    assert.deepEqual(stray(scanGif(comment)).map(e => e.kind), ['comment']);
    assert.deepEqual(stray(scanGif(app)).map(e => e.id), ['XMP DataXMP']);
    assert.deepEqual(stray(scanGif(clean)), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
