import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const booth = () => require('../src/main/booth.js');

// A real PNG of w x h (a solid colour), built by hand.
const crc = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return b => { let c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }; })();
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
function png(w, h, { data = true } = {}) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const rows = data ? zlib.deflateSync(Buffer.alloc(Math.min(h, 4) * (1 + Math.min(w, 4) * 4))) : Buffer.alloc(0);
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', rows), chunk('IEND', Buffer.alloc(0))]));
}

function harness({ dialogResult = { canceled: true }, imageSize = { width: 10, height: 10 }, empty = false, frame, state } = {}) {
  const appSender = { id: 'app' }, other = { id: 'overlay' };
  const handlers = new Map(), calls = [], written = [], clip = [], decoded = [];
  const ipcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
  const dialog = { showSaveDialog: async (_w, o) => { calls.push('save'); h.saveOptions = o; return dialogResult; } };
  const clipboard = { writeImage: i => { calls.push('clip'); clip.push(i); } };
  const nativeImage = { createFromBuffer: b => { calls.push('decode'); decoded.push(b); return { isEmpty: () => empty, getSize: () => imageSize }; } };
  const fsApi = { promises: { writeFile: async (f, b) => { calls.push('write'); written.push([f, b]); } } };
  const app = { getPath: () => 'C:\\Pictures' };
  const reg = booth().registerBooth({
    ipcMain, fromApp: e => e.sender === appSender, dialog, clipboard, nativeImage, app, fsApi,
    getFrame: () => frame === undefined ? { cats: [{ id: 'molly', gone: false }], cushion: null, placing: false, pairPicks: {} } : frame,
    getState: () => state || { cats: [{ id: 'molly' }], pairs: {}, settings: { paused: false, cats: {} } },
    parentWindow: () => undefined,
  });
  const h = { handlers, calls, written, clip, decoded, appSender, other, reg };
  h.call = (ch, ...a) => handlers.get(ch)({ sender: appSender }, ...a);
  h.callFrom = (s, ch, ...a) => handlers.get(ch)({ sender: s }, ...a);
  return h;
}

test('boothmain: every photo:* handler refuses a foreign sender', async () => {
  const h = harness({ dialogResult: { canceled: false, filePath: 'C:\\x.png' } });
  for (const ch of booth().CHANNELS) {
    h.calls.length = 0;
    const r = await h.callFrom(h.other, ch, png(10, 10));
    assert.ok(r === null || (r && (r.status === 'canceled' || r.status === 'error')), `${ch}: ${JSON.stringify(r)}`);
    assert.deepEqual(h.calls, [], `${ch} touched something`);
  }
  assert.deepEqual(booth().CHANNELS.slice().sort(), ['app:getOpen', 'photo:copy', 'photo:save', 'photo:state']);
});

test('boothmain: rejects non-PNG, > 40 MB, declared 100000x100000 PNG (header only, no decode), accepts a real PNG', () => {
  const { pngBytes } = booth();
  assert.throws(() => pngBytes(new Uint8Array(500)), /not a PNG/);
  assert.throws(() => pngBytes('hello'), /not a PNG/);
  assert.throws(() => pngBytes(null), /not a PNG/);
  const big = new Uint8Array(40 * 1024 * 1024 + 1); big.set(png(10, 10));
  assert.throws(() => pngBytes(big), /not a PNG|too big/);
  assert.throws(() => pngBytes(png(100000, 100000)), /too large|dimensions/);
  assert.throws(() => pngBytes(png(4097, 10)), /too large|dimensions/);
  assert.throws(() => pngBytes(png(4096, 4096)), /too large|dimensions/);   // the product is capped as well
  assert.throws(() => pngBytes(png(0, 10)), /too large|dimensions/);
  assert.ok(pngBytes(png(1200, 630)).length > 50);
  assert.ok(pngBytes(png(1080, 1080)).length > 50);
  const h = harness();
  return Promise.all([h.call('photo:copy', png(100000, 100000)), h.call('photo:save', png(100000, 100000))]).then(([a, b]) => {
    assert.equal(a.status, 'error'); assert.equal(b.status, 'error');
    assert.ok(!h.calls.includes('decode'), 'a huge declared size must never reach nativeImage');
  });
});

test('boothmain: save cancel writes nothing; name gets .png only when missing; path never from the renderer', async () => {
  let h = harness({ dialogResult: { canceled: true } });
  assert.deepEqual(await h.call('photo:save', png(20, 20)), { status: 'canceled' });
  assert.deepEqual(h.written, []);
  assert.match(h.saveOptions.defaultPath, /desktoppet-\d{4}-\d{2}-\d{2}\.png$/);
  assert.ok(h.saveOptions.defaultPath.startsWith('C:\\Pictures'));
  h = harness({ dialogResult: { canceled: false, filePath: 'C:\\out\\cat' } });
  assert.deepEqual(await h.call('photo:save', png(20, 20)), { status: 'saved' });
  assert.equal(h.written[0][0], 'C:\\out\\cat.png');
  h = harness({ dialogResult: { canceled: false, filePath: 'C:\\out\\CAT.PNG' } });
  await h.call('photo:save', png(20, 20));
  assert.equal(h.written[0][0], 'C:\\out\\CAT.PNG');
  // extra arguments (a path, a name) from the renderer are ignored
  h = harness({ dialogResult: { canceled: false, filePath: 'C:\\out\\a.png' } });
  await h.call('photo:save', png(20, 20), 'C:\\Windows\\evil.png');
  assert.equal(h.written[0][0], 'C:\\out\\a.png');
});

test('boothmain: copy checks the decoded size again, and never throws on an empty image', async () => {
  let h = harness({ empty: true });
  const r = await h.call('photo:copy', png(20, 20));
  assert.equal(r.status, 'error'); assert.deepEqual(h.clip, []);
  h = harness({ imageSize: { width: 9000, height: 10 } });
  assert.equal((await h.call('photo:copy', png(20, 20))).status, 'error');
  assert.deepEqual(h.clip, []);
  h = harness();
  assert.deepEqual(await h.call('photo:copy', png(20, 20)), { status: 'copied' });
  assert.equal(h.clip.length, 1);
  assert.equal((await h.call('photo:copy', undefined)).status, 'error');
});

test('boothmain: photo:state is null when nobody is out, paused, or every cat is gone; hidden and gone cats are left out', async () => {
  assert.equal(await harness({ frame: null }).call('photo:state'), null);
  assert.equal(await harness({ frame: { cats: [] } }).call('photo:state'), null);
  const paused = harness({ state: { cats: [], pairs: {}, settings: { paused: true, cats: {} } } });
  assert.equal(await paused.call('photo:state'), null);
  const mixed = harness({
    frame: { cats: [{ id: 'a' }, { id: 'b', gone: true }, { id: 'c' }], cushion: null, placing: false, pairPicks: {}, secret: 1 },
    state: { cats: [{ id: 'a' }, { id: 'c' }], pairs: {}, settings: { paused: false, cats: { c: { shown: false } } } },
  });
  const s = await mixed.call('photo:state');
  assert.deepEqual(s.frame.cats.map(c => c.id), ['a']);
  assert.ok(!('secret' in s.frame));
  const none = harness({ frame: { cats: [{ id: 'b', gone: true }] } });
  assert.equal(await none.call('photo:state'), null);
});

test('booth: pending open hash replays once the renderer registers; invalid hash ignored', async () => {
  const sent = [];
  const h = harness();
  const q = h.reg.openQueue;
  const win = (loading) => ({ webContents: { isLoading: () => loading, send: (ch, hash) => sent.push([ch, hash]) } });
  assert.equal(q.request('#/photo', win(true)), true);          // window still loading: kept, not sent
  assert.deepEqual(sent, []);
  assert.equal(await h.call('app:getOpen'), '#/photo');         // the renderer pulls it on start
  assert.equal(await h.call('app:getOpen'), null);              // ... exactly once
  assert.equal(q.request('#/photo', win(false)), true);         // window ready: sent now
  assert.deepEqual(sent, [['app:open', '#/photo']]);
  for (const bad of ['#/photo/../x', 'photo', '#/Photo', '#/', '#/a b', 42, null, '#/photo?x=1', 'javascript:1']) assert.equal(q.request(bad, win(true)), false, String(bad));
  assert.equal(await h.call('app:getOpen'), null);
  assert.equal(await h.callFrom(h.other, 'app:getOpen'), null);   // a foreign sender never learns the page asked for
});

test('boothmain: the file name matches the renderer logic', async () => {
  const logic = await import('../src/renderer/logic/booth.mjs');
  for (const d of [new Date(2026, 11, 5), new Date(2027, 0, 1, 0, 0), new Date()]) assert.equal(booth().photoFileName(d), logic.photoFileName(d));
});
