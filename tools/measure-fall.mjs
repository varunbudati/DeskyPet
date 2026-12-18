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
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rotation, pairedDeltas, summarize, verdict } from './fallstats.mjs';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const rounds = +arg('rounds', '5'), seconds = arg('seconds', '45'), gpu = arg('gpu', 'auto'), port = arg('port', '8765'), size = arg('size', 'M');
const limit = +arg('limit', '0.10'), looks = arg('looks', 'pixel,photo').split(',');
const script = join(dirname(fileURLToPath(import.meta.url)), 'measure-cpu.mjs');
const BASE = 'date=2026-12-24&only=mc&seed=7';

function measure(look, fall) {
  const r = spawnSync(process.execPath, [script, '--look', look, '--size', size, '--runs', '1', '--seconds', seconds, '--gpu', gpu, '--port', port, '--extra', `${BASE}&fall=${fall}`], { encoding: 'utf8' });
  const last = (r.stdout || '').trim().split(/\r?\n/).pop();
  try { const m = JSON.parse(last); if (m && Number.isFinite(m.totalCpuS)) return m; } catch { /* fall through */ }
  throw new Error(`no result for ${look} fall=${fall} (exit ${r.status}): ${r.error ? r.error.message + ' ' : ''}${r.stdout || ''}${r.stderr || ''}`.trim());
}

const data = Object.fromEntries(looks.map(l => [l, { total: [], renderer: [], gl: '' }]));
try {
for (let r = 0; r < rounds; r++) {
  const order = rotation(r);
  for (const look of looks) {
    const tot = {}, ren = {};
    for (const fall of order) { const m = measure(look, fall); tot[fall] = m.totalCpuS; ren[fall] = m.rendererCpuS; data[look].gl = m.renderer; }
    data[look].total.push(tot); data[look].renderer.push(ren);
    console.log(`round ${r + 1}/${rounds} ${look.padEnd(5)} order=${order.join(',')}  off=${tot.off.toFixed(2)}s all=${tot.all.toFixed(2)}s heavy=${tot.heavy.toFixed(2)}s`);
  }
}
} catch (e) {
  console.log(`UNRELIABLE: a measurement failed, so there is no verdict: ${e.message}`);
  process.exit(2);
}

const pc = x => `${(x * 100).toFixed(1)}%`;
let anyOver = false, anyUnreliable = false;
for (const look of looks) {
  const v = verdict(data[look].total, limit);
  if (v.status === 'UNRELIABLE' && !v.all.n) { console.log(`${look.padEnd(5)} verdict: UNRELIABLE - ${v.reasons.join('; ')}`); anyUnreliable = true; continue; }
  const ren = data[look].renderer.every(r => [r.off, r.all, r.heavy].every(Number.isFinite) && r.off > 0) ? pairedDeltas(data[look].renderer) : null;
  for (const [name, key] of [['light (all winter)', 'all'], ['heavy (let it snow)', 'heavy']]) {
    const s = v[key];
    console.log(`${look.padEnd(5)} ${name.padEnd(20)} median ${pc(s.median)}  min ${pc(s.min)}  max ${pc(s.max)}  over the limit in ${s.over}/${s.n} rounds` +
      (ren ? `  | renderer alone median ${pc(summarize(ren[key], limit).median)}` : '') + `  (${seconds} s, ${data[look].gl})`);
  }
  console.log(`${look.padEnd(5)} sanity: ${v.unreliable ? 'UNRELIABLE - ' + v.reasons.join('; ') : 'ok'} (off baseline spread ${(v.spread * 100).toFixed(0)}%)`);
  console.log(`${look.padEnd(5)} verdict: ${v.status}`);
  if (v.status === 'OVER') anyOver = true;
  if (v.unreliable) anyUnreliable = true;
}
const L = `${(limit * 100).toFixed(0)}%`;
if (anyUnreliable) { console.log(`UNRELIABLE: no reliable verdict on the ${L} limit (too few rounds, bad data or a noisy PC); rerun with 3 or more rounds on a quieter PC`); process.exit(2); }
console.log(anyOver ? `OVER the ${L} limit: tune (FALL_FPS, flake counts, outline) or default Showers` : `within the ${L} limit`);
process.exit(anyOver ? 1 : 0);
