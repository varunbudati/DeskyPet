// Records a page in headless Chrome to a GIF: DevTools screenshots with real timestamps, then this file's own GIF encoder
// (PNG decoding with node:zlib, a median-cut palette, ordered dithering, frame differences, LZW). No ffmpeg, no packages.
// It serves nothing itself: start a server first (python tools/serve.py 8765 from the repo root).
//
//   node tools/record-gif.mjs --url "http://127.0.0.1:8765/tools/sim.html?look=3d&size=L&stage=clean&show=hero&seasonal=0&snow=off&date=2026-06-15" \
//        --seconds 20 --size 1000x560 --gif-width 900 --out hero.gif \
//        --ready "window.__showcase.ready()" --prepare "window.__showcase.prepare()" --go "window.__showcase.start()" --until "window.__showcase.done" \
//        [--fps 12] [--colors 255] [--dither 10] [--crop x:y:w:h] [--from 2.0 --to 6.5] [--keep-frames dir] [--chrome path] [--software] [--tmp dir]
//   node tools/record-gif.mjs --scan docs/images/*.gif       lists each GIF's size, frames and blocks; fails on any comment or application block but NETSCAPE2.0
//
//   --size      the browser viewport (WxH, CSS px); the page lays itself out for it
//   --seconds   the longest a recording may take (a scene that ends sooner stops it with --until)
//   --loaded    JavaScript condition to wait for after the page opens (up to 30 s, then the recording fails, with the page's error if it threw), e.g. "!!window.__showcase"
//   --ready / --prepare / --go   JavaScript run in the page, in that order, before and at the start of recording (promises are awaited);
//               the clock starts right after --go
//   --until     JavaScript; recording stops as soon as it is true
//   --capture   screencast (default: the browser pushes a frame whenever the page changes) or screenshot (one request per frame, slower)
//   --after     JavaScript run when recording ends; its JSON result is returned and saved in frames.json
//   --crop / --from / --to       cut a region and a time range (seconds into the recording) out of the frames; --gif-width scales the result
//   --keep-frames  keep the numbered frames and frames.json (so more clips can be cut with encodeGif without recording again)
//   --tmp       where the browser's throw-away profile and the frames go (default: the system temp folder). The profile is always a fresh
//               folder, never the owner's; Chrome is stopped by its own process id (and its children) when recording ends, also on a failure.
// Chrome is found at its usual install path, or set CHROME. The real GPU is used (ANGLE/D3D11 on Windows, the default elsewhere) so the 3D
// look is drawn as it is in the app; --software falls back to SwiftShader.
// Use it as a module too: import { recordFrames, encodeGif, scanGif }.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const sleep = ms => new Promise(r => setTimeout(r, ms));

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const c = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'];
  return c.find(existsSync) || 'chrome';
}

// Stops the browser we started (by its own process id; on Windows with its children, which are ours too).
function stopBrowser(proc) {
  if (!proc?.pid || proc.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
  else proc.kill();
}

// Opens the page in headless Chrome, runs the hooks, grabs frames for `seconds`. Resolves { dir, frames: [{ file, t }], size, result }.
export async function recordFrames({ url, seconds = 10, size = '1000x560', loaded, ready, prepare, go, after, until, dir, chrome = findChrome(), software = false, tmp = tmpdir(), capture = 'screencast' }) {
  const [vw, vh] = size.split('x').map(Number);
  mkdirSync(tmp, { recursive: true });
  const profile = mkdtempSync(join(tmp, 'recgif-'));          // a fresh profile every time, deleted afterwards
  const madeDir = !dir;                                       // a folder made here is removed again if the recording fails
  dir ||= mkdtempSync(join(tmp, 'recgif-frames-'));
  mkdirSync(dir, { recursive: true });
  let recorded = false;
  const gpu = software ? ['--disable-gpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader']
    : ['--enable-gpu', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : []), '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'];
  const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars',
    '--force-device-scale-factor=1', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--autoplay-policy=user-gesture-required',
    `--window-size=${vw},${vh + 200}`, ...gpu, 'about:blank'], { stdio: 'ignore' });
  let startError = null;
  proc.on('error', e => { startError = e; });                 // a missing Chrome: reported below, so the cleanup in `finally` still runs
  try {
    // Port 0 lets Chrome pick a free one and write it to <profile>/DevToolsActivePort, so we only ever talk to the Chrome we started.
    let ws;
    for (let i = 0; i < 60 && !ws && !startError; i++) {
      await sleep(400);
      try {
        const port = Number(readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
        if (port > 0) ws = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page')?.webSocketDebuggerUrl;
      } catch {}
    }
    if (startError) throw new Error(`Chrome could not be started (${startError.code || startError.message}); set CHROME=<path>`);
    if (!ws) throw new Error('Chrome did not start (set CHROME=<path>)');
    const sock = new WebSocket(ws);
    await new Promise((r, j) => { sock.onopen = r; sock.onerror = () => j(new Error('DevTools connection failed')); });
    let id = 0; const wait = new Map();
    let onEvent = () => {};
    sock.onmessage = e => { const m = JSON.parse(e.data); if (m.id === undefined) return onEvent(m); wait.get(m.id)?.(m); wait.delete(m.id); };
    const send = (method, params = {}) => new Promise((r, j) => { const i = ++id; wait.set(i, m => m.error ? j(new Error(method + ': ' + m.error.message)) : r(m.result)); sock.send(JSON.stringify({ id: i, method, params })); });
    const run = async expr => {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error('page script failed: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      return r.result.value;
    };
    await send('Page.enable');
    await send('Runtime.enable');
    let pageError = null;                                     // the first uncaught error the page threw while loading
    onEvent = m => { if (m.method === 'Runtime.exceptionThrown') pageError ||= m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text; };
    await send('Emulation.setDeviceMetricsOverride', { width: vw, height: vh, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url });
    await sleep(1500);
    // `loaded`: a JavaScript condition the page must meet before the hooks run (a slow machine can take longer than the fixed pause above).
    // A page that throws (or a condition that does) never becomes ready: say so, with the error, instead of recording a blank page.
    if (loaded) {
      let lastError = null, isReady = false;
      for (const t = performance.now(); !isReady && performance.now() - t < 30000; ) {
        try { isReady = !!(await run(loaded)); lastError = null; } catch (e) { lastError = e.message; }
        if (!isReady) await sleep(200);
      }
      if (!isReady) throw new Error(`the page was not ready after 30 s (--loaded ${loaded})${lastError || pageError ? ': ' + (lastError || pageError) : ''}`);
    }
    onEvent = () => {};
    if (ready) await run(ready);
    if (prepare) await run(prepare);
    if (go) await run(go);
    const frames = [];
    const t0 = performance.now();
    let n = 0;
    const save = (data, t) => { const file = `f${String(++n).padStart(5, '0')}.png`; writeFileSync(join(dir, file), Buffer.from(data, 'base64')); frames.push({ file, t }); };
    if (capture === 'screencast') {
      // The browser pushes a frame whenever the page changes (far more often than asking for screenshots one by one); a still page sends none.
      onEvent = m => {
        if (m.method !== 'Page.screencastFrame') return;
        save(m.params.data, (performance.now() - t0) / 1000);
        send('Page.screencastFrameAck', { sessionId: m.params.sessionId }).catch(() => {});
      };
      await send('Page.startScreencast', { format: 'png', everyNthFrame: 1, maxWidth: vw, maxHeight: vh });
      while ((performance.now() - t0) / 1000 < seconds && !(until && (await run(until)))) await sleep(40);
      await send('Page.stopScreencast').catch(() => {});
      onEvent = () => {};
      if (frames.length && frames[0].t > 0.25) frames.unshift({ ...frames[0], t: 0 });   // the picture before the first change
    } else {
      while ((performance.now() - t0) / 1000 < seconds && !(until && (await run(until)))) {
        const t = (performance.now() - t0) / 1000;
        const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: vw, height: vh, scale: 1 }, optimizeForSpeed: true });
        save(shot.data, t);
      }
    }
    if (!frames.length) throw new Error('no frames were captured');
    frames.push({ file: frames.at(-1).file, t: (performance.now() - t0) / 1000 });   // closing timestamp for the last frame's duration
    const result = after ? await run(after) : null;      // e.g. the scene's beat times, to cut clips from the recording
    writeFileSync(join(dir, 'frames.json'), JSON.stringify({ size: [vw, vh], frames, result }));
    recorded = true;
    return { dir, frames, size: [vw, vh], result };
  } finally {
    stopBrowser(proc);
    await sleep(500);
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
    if (madeDir && !recorded) try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// PNG decoding (8-bit greyscale, RGB, RGBA, palette; not interlaced: what Chrome's screenshots are) -> { w, h, rgba }
export function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let p = 8, w = 0, h = 0, depth = 0, ctype = 0, interlace = 0, plte = null, trns = null;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('latin1', p + 4, p + 8), body = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = body.readUInt32BE(0); h = body.readUInt32BE(4); depth = body[8]; ctype = body[9]; interlace = body[12]; }
    else if (type === 'PLTE') plte = body;
    else if (type === 'tRNS') trns = body;
    else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (depth !== 8 || interlace) throw new Error('unsupported PNG (need 8-bit, not interlaced)');
  const bpp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ctype];
  if (!bpp) throw new Error('unsupported PNG colour type ' + ctype);
  const raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, cur = new Uint8Array(stride), prev = new Uint8Array(stride), rgba = new Uint8Array(w * h * 4);
  for (let y = 0, q = 0; y < h; y++) {
    const f = raw[q++];
    for (let i = 0; i < stride; i++) {
      const x = raw[q++], a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let v;
      if (f === 0) v = x;
      else if (f === 1) v = x + a;
      else if (f === 2) v = x + b;
      else if (f === 3) v = x + ((a + b) >> 1);
      else { const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); }
      cur[i] = v & 255;
    }
    for (let x = 0, o = y * w * 4; x < w; x++, o += 4) {
      const i = x * bpp;
      if (ctype === 6) { rgba[o] = cur[i]; rgba[o + 1] = cur[i + 1]; rgba[o + 2] = cur[i + 2]; rgba[o + 3] = cur[i + 3]; }
      else if (ctype === 2) { rgba[o] = cur[i]; rgba[o + 1] = cur[i + 1]; rgba[o + 2] = cur[i + 2]; rgba[o + 3] = 255; }
      else if (ctype === 0) { rgba[o] = rgba[o + 1] = rgba[o + 2] = cur[i]; rgba[o + 3] = 255; }
      else if (ctype === 4) { rgba[o] = rgba[o + 1] = rgba[o + 2] = cur[i]; rgba[o + 3] = cur[i + 1]; }
      else { const k = cur[i]; rgba[o] = plte[k * 3]; rgba[o + 1] = plte[k * 3 + 1]; rgba[o + 2] = plte[k * 3 + 2]; rgba[o + 3] = trns && k < trns.length ? trns[k] : 255; }
    }
    prev.set(cur);
  }
  return { w, h, rgba };
}

// Crops (x, y, cw, ch) and scales to outW x outH by averaging the source area under each output pixel (a box filter: clean when shrinking).
export function cropScale({ w, rgba }, [x0, y0, cw, ch], outW, outH) {
  const out = new Uint8Array(outW * outH * 4);
  if (outW === cw && outH === ch) {
    for (let y = 0; y < ch; y++) out.set(rgba.subarray(((y0 + y) * w + x0) * 4, ((y0 + y) * w + x0 + cw) * 4), y * cw * 4);
    return out;
  }
  const axis = (n, outN, off) => {                       // per output index: the first source index, and the weight of each source index it covers
    const sc = n / outN, list = [];
    for (let o = 0; o < outN; o++) {
      const a = o * sc, b = (o + 1) * sc, i0 = Math.floor(a), i1 = Math.min(n, Math.ceil(b)), ws = [];
      let sum = 0;
      for (let i = i0; i < i1; i++) { const wt = Math.min(b, i + 1) - Math.max(a, i); ws.push(wt); sum += wt; }
      list.push({ i0: i0 + off, ws: ws.map(v => v / sum) });
    }
    return list;
  };
  const xs = axis(cw, outW, x0), ys = axis(ch, outH, y0);
  const mid = new Float32Array(outW * ch * 3);             // horizontal pass over the cropped rows
  for (let y = 0; y < ch; y++) {
    const row = (y0 + y) * w * 4;
    for (let ox = 0; ox < outW; ox++) {
      const { i0, ws } = xs[ox];
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < ws.length; k++) { const s = row + (i0 + k) * 4; r += rgba[s] * ws[k]; g += rgba[s + 1] * ws[k]; b += rgba[s + 2] * ws[k]; }
      const m = (y * outW + ox) * 3; mid[m] = r; mid[m + 1] = g; mid[m + 2] = b;
    }
  }
  for (let oy = 0; oy < outH; oy++) {
    const { i0, ws } = ys[oy];
    for (let ox = 0; ox < outW; ox++) {
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < ws.length; k++) { const m = ((i0 - y0 + k) * outW + ox) * 3; r += mid[m] * ws[k]; g += mid[m + 1] * ws[k]; b += mid[m + 2] * ws[k]; }
      const o = (oy * outW + ox) * 4; out[o] = r + .5; out[o + 1] = g + .5; out[o + 2] = b + .5; out[o + 3] = 255;
    }
  }
  return out;
}

// Median-cut palette from a histogram of 6-bit-per-channel colours ({ r, g, b, n } entries). Square-root weights keep small, bright details
// (eyes, a collar) from being swallowed by the wallpaper. Returns up to `max` [r, g, b].
export function medianCut(hist, max) {
  const boxes = [{ items: hist, range: -1 }];
  const measure = box => {
    const lo = [255, 255, 255], hi = [0, 0, 0];
    let wsum = 0;
    for (const e of box.items) { for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], e.c[c]); hi[c] = Math.max(hi[c], e.c[c]); } wsum += Math.sqrt(e.n); }
    const r = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
    box.axis = r[0] >= r[1] && r[0] >= r[2] ? 0 : r[1] >= r[2] ? 1 : 2;
    box.range = r[box.axis]; box.score = box.range * Math.sqrt(wsum); box.wsum = wsum;
  };
  measure(boxes[0]);
  while (boxes.length < max) {
    let best = -1;
    for (let i = 0; i < boxes.length; i++) if (boxes[i].items.length > 1 && boxes[i].range > 0 && (best < 0 || boxes[i].score > boxes[best].score)) best = i;
    if (best < 0) break;
    const box = boxes[best], a = box.axis;
    box.items.sort((p, q) => p.c[a] - q.c[a]);
    let acc = 0, cut = 1;
    for (let i = 0; i < box.items.length - 1; i++) { acc += Math.sqrt(box.items[i].n); cut = i + 1; if (acc >= box.wsum / 2) break; }
    const left = { items: box.items.slice(0, cut) }, right = { items: box.items.slice(cut) };
    measure(left); measure(right);
    boxes.splice(best, 1, left, right);
  }
  return boxes.map(box => {
    let n = 0, r = 0, g = 0, b = 0;
    for (const e of box.items) { n += e.n; r += e.c[0] * e.n; g += e.c[1] * e.n; b += e.c[2] * e.n; }
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
  });
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];   // 4x4 ordered dither: the same input pixel always gives the same output, so a still background costs nothing

// Maps RGBA pixels to palette indices with ordered dithering of amplitude `dither` (levels, 0 = off). `cache` is shared by a whole GIF.
function indexFrame(rgba, w, h, pal, cache, dither) {
  const idx = new Uint8Array(w * h), amp = dither / 16;
  for (let y = 0, o = 0, p = 0; y < h; y++) {
    for (let x = 0; x < w; x++, o += 4, p++) {
      const t = (BAYER[(y & 3) * 4 + (x & 3)] - 7.5) * amp;
      const r = Math.min(255, Math.max(0, rgba[o] + t)) >> 2, g = Math.min(255, Math.max(0, rgba[o + 1] + t)) >> 2, b = Math.min(255, Math.max(0, rgba[o + 2] + t)) >> 2;
      const key = (r << 12) | (g << 6) | b;
      let k = cache[key];
      if (k < 0) {
        let best = 1e9; const rr = (r << 2) + 2, gg = (g << 2) + 2, bb = (b << 2) + 2;
        for (let i = 0; i < pal.length; i++) {
          const d = (pal[i][0] - rr) ** 2 * 3 + (pal[i][1] - gg) ** 2 * 4 + (pal[i][2] - bb) ** 2 * 2;   // a little perceptual weighting
          if (d < best) { best = d; k = i; }
        }
        cache[key] = k;
      }
      idx[p] = k;
    }
  }
  return idx;
}

// GIF's LZW with 8-bit symbols. Returns the compressed bytes, not yet cut into sub-blocks.
export function lzw(indices) {
  const CLEAR = 256, EOI = 257, out = [];
  let size = 9, next = 258, acc = 0, bits = 0, table = new Map();
  const emit = code => { acc |= code << bits; bits += size; while (bits >= 8) { out.push(acc & 255); acc >>>= 8; bits -= 8; } };
  emit(CLEAR);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i], key = (prefix << 8) | k, hit = table.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    emit(prefix);
    if (next === 4096) { emit(CLEAR); next = 258; size = 9; table = new Map(); }
    else { if (next >= (1 << size)) size++; table.set(key, next++); }
    prefix = k;
  }
  emit(prefix); emit(EOI);
  if (bits) out.push(acc & 255);
  return out;
}

const u16 = n => [n & 255, (n >> 8) & 255];
const subBlocks = bytes => { const o = []; for (let i = 0; i < bytes.length; i += 255) { const part = bytes.slice(i, i + 255); o.push(part.length, ...part); } o.push(0); return o; };

// Turns frames (from recordFrames or a --keep-frames folder) into a GIF at `out` with a palette made from the frames themselves.
// Returns the file size in bytes. { frames: n, seconds } of what was written is in encodeGif.last.
export function encodeGif({ dir, frames, out, fps = 12, gifWidth, crop, from = 0, to = Infinity, colors = 255, dither = 10 }) {
  frames ||= JSON.parse(readFileSync(join(dir, 'frames.json'), 'utf8')).frames;
  const end = Math.min(to, frames.at(-1).t);
  // A steady rate: output frame k shows whichever captured frame was current at from + k / fps.
  const picks = [];
  for (let k = 0, j = 0; from + k / fps < end - 1e-9; k++) {
    const t = from + k / fps;
    while (j < frames.length - 2 && frames[j + 1].t <= t) j++;
    picks.push(frames[j].file);
  }
  if (!picks.length) throw new Error('no frames in that time range');
  const load = file => decodePng(readFileSync(join(dir, file)));
  const first = load(picks[0]);
  const [cx, cy, cw, ch] = crop ? crop.split(':').map(Number) : [0, 0, first.w, first.h];
  const W = gifWidth || cw, H = Math.round(ch * W / cw);
  const prepared = file => cropScale(file === picks[0] ? first : load(file), [cx, cy, cw, ch], W, H);

  // Palette: from a spread of the distinct frames.
  const distinct = [...new Set(picks)], sample = distinct.filter((_, i) => i % Math.max(1, Math.floor(distinct.length / 24)) === 0);
  const counts = new Map();
  for (const file of sample) {
    const px = prepared(file);
    for (let o = 0; o < px.length; o += 4) {
      const key = ((px[o] >> 2) << 12) | ((px[o + 1] >> 2) << 6) | (px[o + 2] >> 2);
      let e = counts.get(key);
      if (!e) counts.set(key, e = { c: [(px[o] >> 2 << 2) + 2, (px[o + 1] >> 2 << 2) + 2, (px[o + 2] >> 2 << 2) + 2], n: 0 });
      e.n++;
    }
  }
  const pal = medianCut([...counts.values()], Math.min(255, colors));
  const TRANSPARENT = 255, cache = new Int16Array(1 << 18).fill(-1);

  const bytes = [...Buffer.from('GIF89a'), ...u16(W), ...u16(H), 0xf7, 0, 0];
  for (let i = 0; i < 256; i++) bytes.push(...(pal[i] || [0, 0, 0]));
  bytes.push(0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0);           // loop forever: the only application block

  // Frames. Equal neighbours are merged into one longer frame; each later frame carries only the box that changed.
  let prev = null, pending = null, written = 0, tStart = 0;
  const flush = tEnd => {
    if (!pending) return;
    const cs = Math.max(2, Math.round(tEnd * 100) - Math.round(tStart * 100));         // browsers show a delay under 2 cs as 10 cs
    const { x, y, w, h, data, transparent } = pending;
    bytes.push(0x21, 0xf9, 4, (1 << 2) | (transparent ? 1 : 0), ...u16(cs), TRANSPARENT, 0);   // disposal 1: leave in place
    bytes.push(0x2c, ...u16(x), ...u16(y), ...u16(w), ...u16(h), 0, 8, ...subBlocks(lzw(data)));
    written++; tStart = tEnd; pending = null;
  };
  picks.forEach((file, i) => {
    const t = i / fps;
    const idx = indexFrame(prepared(file), W, H, pal, cache, dither);
    if (!prev) pending = { x: 0, y: 0, w: W, h: H, data: idx, transparent: false };
    else {
      let x0 = W, y0 = H, x1 = -1, y1 = -1;
      for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p++) if (idx[p] !== prev[p]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (x1 < 0) { prev = idx; return; }                                              // identical: the pending frame just lasts longer
      flush(t);
      const w = x1 - x0 + 1, h = y1 - y0 + 1, data = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const p = (y0 + y) * W + x0 + x; data[y * w + x] = idx[p] === prev[p] ? TRANSPARENT : idx[p]; }
      pending = { x: x0, y: y0, w, h, data, transparent: true };
    }
    prev = idx;
  });
  flush(picks.length / fps);
  bytes.push(0x3b);
  writeFileSync(out, Buffer.from(bytes));
  encodeGif.last = { frames: written, seconds: picks.length / fps, width: W, height: H, colors: pal.length };
  return statSync(out).size;
}

// Walks a GIF's blocks. Returns { width, height, frames, loops, extensions: [{ kind, id }], seconds } and throws on a malformed file.
// `extensions` lists every extension block: a clean file has exactly one application block (NETSCAPE2.0) and no comment, text or other block.
export function scanGif(buf) {
  if (buf.toString('latin1', 0, 6) !== 'GIF89a' && buf.toString('latin1', 0, 6) !== 'GIF87a') throw new Error('not a GIF');
  const width = buf.readUInt16LE(6), height = buf.readUInt16LE(8), packed = buf[10];
  let p = 13 + (packed & 0x80 ? 3 * (1 << ((packed & 7) + 1)) : 0), frames = 0, cs = 0;
  const extensions = [], skip = () => { while (buf[p]) p += buf[p] + 1; p++; };
  while (p < buf.length) {
    const b = buf[p++];
    if (b === 0x3b) return { width, height, frames, seconds: cs / 100, extensions, bytes: buf.length };
    if (b === 0x21) {
      const label = buf[p++];
      if (label === 0xf9) { cs += buf.readUInt16LE(p + 2); extensions.push({ kind: 'graphic-control' }); }
      else if (label === 0xff) extensions.push({ kind: 'application', id: buf.toString('latin1', p + 1, p + 12) });
      else extensions.push({ kind: label === 0xfe ? 'comment' : label === 0x01 ? 'plain-text' : 'other-0x' + label.toString(16) });
      p += buf[p] + 1; skip();
    } else if (b === 0x2c) {
      frames++;
      const lp = buf[p + 8];
      p += 9 + (lp & 0x80 ? 3 * (1 << ((lp & 7) + 1)) : 0) + 1; skip();
    } else throw new Error('bad block 0x' + b.toString(16) + ' at ' + (p - 1));
  }
  throw new Error('GIF has no trailer');
}
export const stray = info => info.extensions.filter(e => e.kind !== 'graphic-control' && !(e.kind === 'application' && e.id === 'NETSCAPE2.0'));

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
  const flag = n => process.argv.includes('--' + n);
  if (flag('scan')) {
    let bad = 0;
    for (const f of process.argv.slice(process.argv.indexOf('--scan') + 1).filter(a => !a.startsWith('--'))) {
      const info = scanGif(readFileSync(f)), extra = stray(info);
      console.log(`${f}: ${info.bytes} bytes, ${info.width}x${info.height}, ${info.frames} frames, ${info.seconds.toFixed(1)} s, ${extra.length ? 'STRAY ' + JSON.stringify(extra) : 'only NETSCAPE2.0'}`);
      if (extra.length) bad++;
    }
    process.exit(bad ? 1 : 0);
  }
  const url = arg('url'), out = arg('out');
  if (!url || !out) { console.error('usage: node tools/record-gif.mjs --url <page> --out <file.gif> [--seconds 10] [--size 1000x560] [--gif-width 800] [--fps 12] [--loaded js] [--ready js] [--prepare js] [--go js] [--until js] [--crop x:y:w:h] [--from s] [--to s] [--keep-frames dir] [--tmp dir] [--software]\n       node tools/record-gif.mjs --scan <file.gif>...'); process.exit(2); }
  const keep = arg('keep-frames');
  const rec = await recordFrames({ url, seconds: +arg('seconds', 10), size: arg('size', '1000x560'), loaded: arg('loaded'), ready: arg('ready'), prepare: arg('prepare'), go: arg('go'), after: arg('after'), until: arg('until'), dir: keep && resolve(keep), chrome: arg('chrome') || findChrome(), software: flag('software'), capture: arg('capture', 'screencast'), tmp: arg('tmp') && resolve(arg('tmp')) });
  const bytes = encodeGif({ dir: rec.dir, frames: rec.frames, out, fps: +arg('fps', 12), gifWidth: arg('gif-width') && +arg('gif-width'), crop: arg('crop'), from: +arg('from', 0), to: arg('to') ? +arg('to') : Infinity, colors: +arg('colors', 255), dither: +arg('dither', 10) });
  console.log(`${out}: ${(bytes / 1024 / 1024).toFixed(2)} MB, ${rec.frames.length - 1} frames captured, ${encodeGif.last.frames} written`);
  if (!keep) rmSync(rec.dir, { recursive: true, force: true });
}
