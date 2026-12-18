import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rotation, pairedDeltas, median, summarize, verdict } from '../tools/fallstats.mjs';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('rotation: each round starts one condition later', () => {
  assert.deepEqual(rotation(0), ['off', 'all', 'heavy']);
  assert.deepEqual(rotation(1), ['all', 'heavy', 'off']);
  assert.deepEqual(rotation(2), ['heavy', 'off', 'all']);
  assert.deepEqual(rotation(3), ['off', 'all', 'heavy']);
});

test('median: odd, even, unsorted', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
});

test('pairedDeltas: (x - off) / off within each round', () => {
  const rounds = [{ off: 10, all: 11, heavy: 12 }, { off: 20, all: 20, heavy: 30 }];
  const d = pairedDeltas(rounds);
  near(d.all[0], 0.1); near(d.all[1], 0); near(d.heavy[0], 0.2); near(d.heavy[1], 0.5);
});

test('summarize: median, min, max, rounds over limit', () => {
  const s = summarize([0.05, 0.2, 0.12], 0.1);
  near(s.median, 0.12); near(s.min, 0.05); near(s.max, 0.2); assert.equal(s.over, 2);
});

const rounds = (o, a, h) => o.map((off, i) => ({ off, all: a[i], heavy: h[i] }));

test('verdict OK when median at or under the limit', () => {
  const v = verdict(rounds([10, 10, 10], [10.5, 10.8, 11.5], [10.9, 10.7, 11.9]), 0.1);
  assert.equal(v.status, 'OK'); assert.equal(v.unreliable, false);
});

test('verdict OVER when median over the limit and run is sane', () => {
  const v = verdict(rounds([10, 10, 10], [11.5, 11.6, 11.4], [12.5, 12.6, 12.4]), 0.1);
  assert.equal(v.status, 'OVER');
});

test('verdict UNRELIABLE when light costs more than heavy by more than 5 points', () => {
  const v = verdict(rounds([10, 10, 10], [13, 13, 13], [11, 11, 11]), 0.1);
  assert.equal(v.status, 'UNRELIABLE'); assert.match(v.reasons.join(' '), /light/);
});

test('verdict UNRELIABLE when the off baseline varies by more than 25%', () => {
  const v = verdict(rounds([10, 14, 10], [10, 14, 10], [10, 14, 10]), 0.1);
  assert.equal(v.status, 'UNRELIABLE'); assert.match(v.reasons.join(' '), /baseline/);
});

test('verdict: an unreliable run is never OK even under the limit', () => {
  const v = verdict(rounds([10, 14, 10], [10, 14, 10], [10, 14, 10]), 0.5);
  assert.equal(v.status, 'UNRELIABLE');
});

const good = () => rounds([10, 10, 10], [10.5, 10.8, 11.5], [10.9, 10.7, 11.9]);
for (const [name, bad] of [['missing', undefined], ['NaN', NaN], ['Infinity', Infinity], ['zero', 0], ['negative', -3], ['string', '10']]) {
  test(`verdict UNRELIABLE for a ${name} baseline`, () => {
    const r = good(); if (bad === undefined) delete r[1].off; else r[1].off = bad;
    const v = verdict(r, 0.1);
    assert.equal(v.status, 'UNRELIABLE'); assert.ok(v.unreliable); assert.ok(v.reasons.length > 0);
  });
}

test('verdict UNRELIABLE for a missing or non-finite light or heavy value', () => {
  for (const key of ['all', 'heavy']) for (const bad of [undefined, NaN, Infinity]) {
    const r = good(); r[2][key] = bad;
    assert.equal(verdict(r, 0.1).status, 'UNRELIABLE', `${key}=${bad}`);
  }
});

test('verdict UNRELIABLE for empty or non-array rounds, and a hole in the rounds', () => {
  assert.equal(verdict([], 0.1).status, 'UNRELIABLE');
  assert.equal(verdict(undefined, 0.1).status, 'UNRELIABLE');
  const r = good(); r[1] = null;
  assert.equal(verdict(r, 0.1).status, 'UNRELIABLE');
});

test('verdict UNRELIABLE for a non-finite limit', () => {
  for (const l of [NaN, undefined, Infinity]) assert.equal(verdict(good(), l).status, 'UNRELIABLE');
});

test('verdict: fewer than 3 rounds is UNRELIABLE and says so, even when clearly OK or OVER', () => {
  for (const r of [rounds([10, 10], [10, 10], [10, 10]), rounds([10, 10], [20, 20], [20, 20]), rounds([10], [10], [10])]) {
    const v = verdict(r, 0.1);
    assert.equal(v.status, 'UNRELIABLE');
    assert.ok(v.reasons.some(s => /at least 3 rounds/.test(s)), v.reasons.join(';'));
  }
});

test('verdict: exactly 3 good rounds can still be OK or OVER', () => {
  assert.equal(verdict(good(), 0.1).status, 'OK');
  assert.equal(verdict(rounds([10, 10, 10], [12, 12, 12], [12, 12, 12]), 0.1).status, 'OVER');
});
