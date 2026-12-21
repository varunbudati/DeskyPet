import { GRAPHICS } from '../src/renderer/logic/graphics.mjs';
// Pure statistics for tools/measure-fall.mjs (no I/O, unit-tested in test/measurefall.test.mjs).
export const CONDITIONS = ['off', 'all', 'heavy'];
export const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// Round r runs the conditions (three by default; `off` plus all/heavy per Graphics level with --graphics) back to back, starting one condition later each round.
export const rotation = (r, conditions = CONDITIONS) => conditions.map((_, i) => conditions[(i + r) % conditions.length]);

// rounds: [{off, all, heavy}] (CPU seconds). Paired within each round: (x - off) / off.
export function pairedDeltas(rounds) {
  return {
    all: rounds.map(r => (r.all - r.off) / r.off),
    heavy: rounds.map(r => (r.heavy - r.off) / r.off),
  };
}

export function summarize(deltas, limit) {
  return { median: median(deltas), min: Math.min(...deltas), max: Math.max(...deltas), over: deltas.filter(d => d > limit).length, n: deltas.length };
}

export const LIGHT_VS_HEAVY = 0.05, BASELINE_SPREAD = 0.25;

// One look. UNRELIABLE when light's median exceeds heavy's by more than 5 points (impossible: heavy draws more flakes),
// or when the off baseline varies by more than 25% between rounds. OK/OVER only on a run that is not unreliable.
export const MIN_ROUNDS = 3;
const posFinite = x => typeof x === 'number' && Number.isFinite(x) && x > 0;
const finite = x => typeof x === 'number' && Number.isFinite(x);
const EMPTY = { median: NaN, min: NaN, max: NaN, over: 0, n: 0 };

// Anything unusable (missing/NaN/non-finite/non-positive baseline, a missing light or heavy value, no rounds, a non-finite limit,
// fewer than MIN_ROUNDS rounds) is UNRELIABLE: never OK, never OVER.
export function verdict(rounds, limit) {
  const reasons = [];
  if (!Array.isArray(rounds) || rounds.length === 0) reasons.push('no rounds measured');
  else {
    if (rounds.length < MIN_ROUNDS) reasons.push(`only ${rounds.length} round(s); a verdict needs at least ${MIN_ROUNDS} rounds`);
    if (!rounds.every(r => r && posFinite(r.off))) reasons.push('a round has a missing, non-finite or non-positive off baseline');
    if (!rounds.every(r => r && finite(r.all) && finite(r.heavy))) reasons.push('a round has a missing or non-finite light or heavy value');
  }
  if (!finite(limit)) reasons.push('the limit is not a finite number');
  if (reasons.length) return { status: 'UNRELIABLE', unreliable: true, reasons, all: EMPTY, heavy: EMPTY, spread: NaN };
  const d = pairedDeltas(rounds), all = summarize(d.all, limit), heavy = summarize(d.heavy, limit);
  const offs = rounds.map(r => r.off), spread = (Math.max(...offs) - Math.min(...offs)) / median(offs);
  if (all.median - heavy.median > LIGHT_VS_HEAVY) reasons.push(`light costs more than heavy (${(all.median * 100).toFixed(1)}% vs ${(heavy.median * 100).toFixed(1)}%)`);
  if (spread > BASELINE_SPREAD) reasons.push(`off baseline varies ${(spread * 100).toFixed(0)}% between rounds`);
  const unreliable = reasons.length > 0;
  const overMedian = all.median > limit || heavy.median > limit;
  return { status: unreliable ? 'UNRELIABLE' : overMedian ? 'OVER' : 'OK', unreliable, reasons, all, heavy, spread };
}

// The outcome of one child run (spawnSync result): ok only for a clean exit 0; otherwise `why` names the timeout, the spawn error, the signal or the exit code.
export function runOutcome(r) {
  if (r.error) return { ok: false, why: r.error.code === 'ETIMEDOUT' ? 'timed out' : `could not run: ${r.error.message}` };
  if (r.signal) return { ok: false, why: `killed by ${r.signal}` };
  if (r.status !== 0) return { ok: false, why: `exit ${r.status}` };
  return { ok: true, why: 'ok' };
}

// The Graphics default (Task 7): byLevel[level][look] = a verdict() result. The highest level, in order (lowest to highest), whose
// LIGHT snow (`all`) is at or under the limit in every look that the first level measured, with no unreliable verdict. Heavy snow
// ("Let it snow", owner-triggered) is reported by the tool but does not gate a level. No data decides nothing (level null); data but
// no level that fits (or a level with a missing look or an unreliable look) stays at Light.
// Light must have been measured (else nothing is decided), and a level is chosen only when every lower measured level fits too.
// The levels are always judged in the GRAPHICS order (low to high), whatever order the caller typed them in, and a name outside GRAPHICS is ignored.
// One unreliable verdict at any measured level or look makes the whole run unreliable: it decides nothing and stays at Light.
export function pickDefault(byLevel, limit, order = GRAPHICS) {
  const levels = GRAPHICS.filter(l => order.includes(l) && byLevel && byLevel[l] && Object.keys(byLevel[l]).length);
  if (!levels.length) return { level: null, reason: 'no data: nothing decided' };
  if (!levels.includes('light')) return { level: null, reason: 'Light was not measured: nothing decided' };
  if (levels.some(l => Object.values(byLevel[l]).some(x => x && x.unreliable))) return { level: 'light', reason: 'run unreliable: staying at Light' };
  const looks = Object.keys(byLevel[levels[0]]);
  const fits = l => looks.every(k => { const x = byLevel[l][k]; return x && !x.unreliable && Number.isFinite(x.all?.median) && x.all.median <= limit; });
  for (let i = levels.length - 1; i >= 0; i--) if (levels.slice(0, i + 1).every(fits)) return { level: levels[i], reason: `light snow at or under ${(limit * 100).toFixed(0)}% in ${looks.join(', ')}` };
  return { level: 'light', reason: 'none fits every look reliably: staying at Light' };
}
