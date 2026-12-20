// The falling-snow CPU gate (1.11.0): the flakes may add at most 10% to the cats' own CPU, in Pixel and in Photo, light and heavy.
// It runs ROUNDS. In each round, per look, one measurement of each condition back to back (tools/measure-cpu.mjs, same winter date,
// the two cats, a fixed walk): fall=off (baseline), fall=all (light snow), fall=heavy (Let it snow). The order rotates per round
// (off,all,heavy / all,heavy,off / heavy,off,all ...) so slow drift on a busy PC (the owner's Chrome, audio, the GPU shared with the
// test Chrome) hits every condition alike. Each round gives paired deltas (all-off)/off and (heavy-off)/off on `totalCpuS`
// (every Chrome process, GPU included); the renderer process alone is recorded too. Pure statistics: tools/fallstats.mjs.
//   OK          median paired delta at or under the limit
//   OVER        median over the limit and the run is reliable            (exit 1)
//   UNRELIABLE  fewer than 3 rounds, a missing/invalid baseline or limit, a failed measurement, light costs >5 points more than heavy,
//               or the off baseline varies >25% between rounds   (exit 2)
// It starts only its own headless Chrome with a throwaway profile (measure-cpu.mjs), never Electron, never DesktopPet.exe.
//   node tools/measure-fall.mjs [--rounds 5] [--seconds 45] [--looks pixel,photo] [--gpu auto|on|off] [--port 8765] [--limit 0.10] [--size M]
//                               [--graphics light,balanced,smooth] [--width 1600] [--height 900]
// --graphics (Graphics option, 2.0.0): measure these levels. The conditions per round become off plus all:<level> and heavy:<level> per
// level (one shared `off`, so the design stays paired), rotated per round. The last lines print each level's verdict per look, the heavy
// medians marked "(reported, not gated)", and `default: <level> (<reason>)` from pickDefault (gate: LIGHT snow only, every look).
// Without --graphics (Light only) the run and its verdicts are exactly the 1.11.0 gate. --width/--height set the Chrome window (default
// 1600x900); a non-default size is a look of its own in the verdicts (`pixel@3840x1080`), so one run on a wide screen is one more look.
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rotation, pairedDeltas, summarize, verdict, runOutcome, pickDefault } from './fallstats.mjs';
import { GRAPHICS } from '../src/renderer/logic/graphics.mjs';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const rounds = +arg('rounds', '5'), seconds = arg('seconds', '45'), gpu = arg('gpu', 'auto'), port = arg('port', '8765'), size = arg('size', 'M');
const limit = +arg('limit', '0.10'), looks = arg('looks', 'pixel,photo').split(',');
const levelArg = arg('graphics', ''), levels = levelArg ? levelArg.split(',') : ['light'], multi = !!levelArg;
const badLevel = levels.find(l => !GRAPHICS.includes(l));
if (badLevel) { console.error(`--graphics: unknown level "${badLevel}" (use ${GRAPHICS.join(', ')})`); process.exit(2); }
const width = arg('width', '1600'), height = arg('height', '900'), wide = width !== '1600' || height !== '900';
const tag = look => (wide ? `${look}@${width}x${height}` : look);
const script = join(dirname(fileURLToPath(import.meta.url)), 'measure-cpu.mjs');
const BASE = 'date=2026-12-24&only=mc&seed=7';

// cond: off | all | heavy | all:<level> | heavy:<level>. surprises=off keeps a plough or a sleigh out of the measurement.
function measure(look, cond) {
  const [fall, level] = cond.split(':');
  const r = spawnSync(process.execPath, [script, '--look', look, '--size', size, '--runs', '1', '--seconds', seconds, '--gpu', gpu, '--port', port, '--width', width, '--height', height, '--extra', `${BASE}&fall=${fall}&surprises=off${level ? `&graphics=${level}` : ''}`], { encoding: 'utf8', timeout: (+seconds + 120) * 1000 });   // a hung run is killed and named
  const o = runOutcome(r);
  if (!o.ok) throw new Error(`${look} ${cond}: ${o.why} ${r.stderr || ''}`.trim());
  const last = (r.stdout || '').trim().split(/\r?\n/).pop();
  try { const m = JSON.parse(last); if (m && Number.isFinite(m.totalCpuS)) return m; } catch { /* fall through */ }
  throw new Error(`no result for ${look} ${cond} (exit ${r.status}): ${r.error ? r.error.message + ' ' : ''}${r.stdout || ''}${r.stderr || ''}`.trim());
}

const conditions = multi ? ['off', ...levels.flatMap(l => [`all:${l}`, `heavy:${l}`])] : ['off', 'all', 'heavy'];
const data = Object.fromEntries(looks.map(l => [l, { total: [], renderer: [], gl: '' }]));
try {
for (let r = 0; r < rounds; r++) {
  const order = rotation(r, conditions);
  for (const look of looks) {
    const tot = {}, ren = {};
    for (const cond of order) { const m = measure(look, cond); tot[cond] = m.totalCpuS; ren[cond] = m.rendererCpuS; data[look].gl = m.renderer; }
    data[look].total.push(tot); data[look].renderer.push(ren);
    console.log(`round ${r + 1}/${rounds} ${tag(look).padEnd(5)} order=${order.join(',')}  ` + conditions.map(c => `${c}=${tot[c].toFixed(2)}s`).join(' '));
  }
}
} catch (e) {
  console.log(`UNRELIABLE: a measurement failed, so there is no verdict: ${e.message}`);
  process.exit(2);
}

const pc = x => `${(x * 100).toFixed(1)}%`;
let anyOver = false, anyUnreliable = false;
const byLevel = {};
// Rebuild { off, all, heavy } for one level from the shared off baseline.
const asRounds = (rows, level) => rows.map(r => (multi ? { off: r.off, all: r[`all:${level}`], heavy: r[`heavy:${level}`] } : r));
for (const level of levels) for (const look of looks) {
  const name = `${tag(look).padEnd(5)}${multi ? ` graphics=${level}` : ''}`;
  const v = verdict(asRounds(data[look].total, level), limit);
  (byLevel[level] ||= {})[tag(look)] = v;
  if (v.status === 'UNRELIABLE' && !v.all.n) { console.log(`${name} verdict: UNRELIABLE - ${v.reasons.join('; ')}`); anyUnreliable = true; continue; }
  const rr = asRounds(data[look].renderer, level);
  const ren = rr.every(r => [r.off, r.all, r.heavy].every(Number.isFinite) && r.off > 0) ? pairedDeltas(rr) : null;
  for (const [what, key] of [['light (all winter)', 'all'], ['heavy (let it snow)', 'heavy']]) {
    const s = v[key];
    console.log(`${name} ${what.padEnd(20)} median ${pc(s.median)}  min ${pc(s.min)}  max ${pc(s.max)}  over the limit in ${s.over}/${s.n} rounds` +
      (ren ? `  | renderer alone median ${pc(summarize(ren[key], limit).median)}` : '') + `  (${seconds} s, ${data[look].gl})` + (multi && key === 'heavy' ? '  (reported, not gated)' : ''));
  }
  console.log(`${name} sanity: ${v.unreliable ? 'UNRELIABLE - ' + v.reasons.join('; ') : 'ok'} (off baseline spread ${(v.spread * 100).toFixed(0)}%)`);
  console.log(`${name} verdict: ${v.status}`);
  // One level: the 1.11.0 gate (light and heavy). Several levels: only the Light level gates, and only on light snow.
  const over = multi ? (level === 'light' && v.all.median > limit) : v.status === 'OVER';
  if (over) anyOver = true;
  if (v.unreliable) anyUnreliable = true;
}
const L = `${(limit * 100).toFixed(0)}%`;
if (multi) { const d = pickDefault(byLevel, limit, GRAPHICS.filter(l => levels.includes(l))); console.log(`default: ${d.level} (${anyUnreliable && d.level ? 'run unreliable: staying at Light' : d.reason})`); }
if (anyUnreliable) { console.log(`UNRELIABLE: no reliable verdict on the ${L} limit (too few rounds, bad data or a noisy PC); rerun with 3 or more rounds on a quieter PC`); process.exit(2); }
console.log(anyOver ? `OVER the ${L} limit: tune (FALL_FPS, flake counts, outline) or default Showers` : `within the ${L} limit`);
process.exit(anyOver ? 1 : 0);
