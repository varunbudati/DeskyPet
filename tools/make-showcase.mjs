// Re-records the README media (docs/images/hero.gif, looks-*.gif, do-*.gif) from the simulator's scripted scenes.
//   python tools/serve.py 8765                           (from the repo root, in another terminal)
//   node tools/make-showcase.mjs [--base http://127.0.0.1:8765] [--out docs/images] [--only hero|looks|clips] [--tmp dir]
// Needs Chrome (see tools/record-gif.mjs; its own encoder writes the GIFs, so no ffmpeg). The scenes are scripted (tools/showcase-director.mjs),
// so every run shows the same thing. The clips are cut from the hero recording using the scene's own beat times.
// Every page carries seasonal=0, snow=off and a June date, so no Santa hats or snow reach a README that is read all year.
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { recordFrames, encodeGif } from './record-gif.mjs';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const base = arg('base', 'http://127.0.0.1:8765'), only = arg('only');
const out = resolve(arg('out', join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'images')));
const tmp = resolve(arg('tmp', tmpdir()));
const work = join(tmp, 'make-showcase-' + process.pid);
const FIXED = 'seasonal=0&snow=off&date=2026-06-15&only=mc&seed=7';
mkdirSync(out, { recursive: true });
const hooks = { loaded: '!!window.__showcase', ready: 'window.__showcase.ready()', prepare: 'window.__showcase.prepare()', go: 'window.__showcase.start()', until: 'window.__showcase.done',
  after: '({ marks: window.__showcase.marks, done: window.__showcase.done, error: window.__showcase.error, gaps: window.__showcase.gaps })' };
const mb = n => (n / 1024 / 1024).toFixed(2) + ' MB';
// The looks scenes measure the clear space between the two cats' drawn sprites (prepare, mid-cuddle, end); under MIN_GAP px is a bad recording.
const MIN_GAP = 8;
const tooClose = gaps => (gaps || []).find(g => g != null && g < MIN_GAP);
const kb = n => Math.round(n / 1024) + ' KB';

// A scene that did not finish, or whose GIF came out nearly still (the cats never showed), is recorded again, up to three times.
// `encode(rec)` writes the GIF(s) and returns the fewest frames any of them has.
async function scene(name, query, size, seconds, encode, { checkGaps = false } = {}) {
  for (let attempt = 1; ; attempt++) {
    const rec = await recordFrames({ url: `${base}/tools/sim.html?${query}&${FIXED}`, size, seconds, dir: join(work, name), tmp, ...hooks });
    const done = rec.result?.done && !rec.result.error && rec.frames.length > 30;
    const close = checkGaps ? tooClose(rec.result?.gaps) : undefined;
    if (close !== undefined) {
      if (attempt === 3) throw new Error(`${name}: the cats' sprites came within ${close} px of each other (under ${MIN_GAP}; gaps ${JSON.stringify(rec.result.gaps)})`);
      console.log(`${name}: attempt ${attempt} had the cats ${close} px apart (gaps ${JSON.stringify(rec.result.gaps)}), recording again`);
      continue;
    }
    if (done && encode(rec) >= 12) return;
    if (attempt === 3) throw new Error(`${name}: no usable recording after 3 tries (${JSON.stringify(rec.result)}, ${rec.frames.length} frames)`);
    console.log(`${name}: attempt ${attempt} was not usable (${JSON.stringify(rec.result)}, ${rec.frames.length} frames), recording again`);
  }
}
// The README's size budgets (bytes): the hero at most 1.5 MB, every other clip at most 400 KB (4 MB for all eight, checked at the end).
const BUDGET = name => name === 'hero' ? 1.5e6 : 400e3;
let total = 0;
const report = (name, bytes) => { total += bytes; if (bytes > BUDGET(name)) throw new Error(`${name}.gif is ${bytes} bytes, over its ${BUDGET(name)} budget`); console.log(`${name}.gif  ${bytes > 1.5e6 ? mb(bytes) : kb(bytes)}  ${encodeGif.last.frames} frames  ${encodeGif.last.width}x${encodeGif.last.height}  ${encodeGif.last.seconds.toFixed(1)} s`); return encodeGif.last.frames; };

try {
  if (!only || only === 'hero' || only === 'clips') {
    await scene('hero', 'look=3d&size=L&stage=clean&show=hero', '1000x560', 20, rec => {
      let fewest = Infinity;
      if (!only || only === 'hero') fewest = Math.min(fewest, report('hero', encodeGif({ dir: rec.dir, frames: rec.frames, out: join(out, 'hero.gif'), fps: 12, gifWidth: 800, dither: 6 })));
      if (!only || only === 'clips') {
        const m = Object.fromEntries(rec.result.marks.map(x => [x.name, x.t]));
        // crops (x:y:w:h, about 4:3) of the 1000x560 stage, cut by the scene's beat times
        const clips = {
          'do-walk': { crop: '300:300:440:260', from: 0.1, to: m.climb - 0.1 },
          'do-hop': { crop: '70:100:480:420', from: m.hop - 0.2, to: m['window-walk'] + 0.2 },
          'do-climb': { crop: '440:100:480:420', from: m.climb, to: m['hop-down'] - 0.2 },
          'do-cuddle': { crop: '120:230:480:330', from: m.cuddle + 0.3, to: m.pet + 2.6 },
        };
        for (const [name, c] of Object.entries(clips)) fewest = Math.min(fewest, report(name, encodeGif({ dir: rec.dir, frames: rec.frames, out: join(out, name + '.gif'), fps: 12, gifWidth: 320, ...c, colors: 128 })));
      }
      return fewest;
    });
  }
  if (!only || only === 'looks') {
    for (const look of ['pixel', 'photo', '3d'])
      await scene('looks-' + look, `look=${look}&size=M&stage=clean&windows=0&show=looks`, '520x300', 20, rec =>
        report('looks-' + look, encodeGif({ dir: rec.dir, frames: rec.frames, out: join(out, `looks-${look}.gif`), fps: 12, gifWidth: 360, colors: 128 })) && encodeGif.last.frames, { checkGaps: true });
  }
  if (!only) { console.log(`total ${(total / 1e6).toFixed(2)} MB`); if (total > 4e6) throw new Error('the eight GIFs are over 4 MB'); }
} finally {
  rmSync(work, { recursive: true, force: true });
}
