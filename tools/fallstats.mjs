// Pure statistics for tools/measure-fall.mjs (no I/O, unit-tested in test/measurefall.test.mjs).
export const CONDITIONS = ['off', 'all', 'heavy'];
export const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// Round r runs the three conditions back to back, starting one condition later each round.
export const rotation = r => CONDITIONS.map((_, i) => CONDITIONS[(i + r) % 3]);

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
