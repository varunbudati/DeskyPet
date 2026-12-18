// The tray tooltip (1.11.0): "DesktopPet: Molly napping, Ciggy playing", the focus text winning, and the Windows 127-unit limit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { trayTooltip, stateWord, TIP_MAX } = require('../src/main/traytip.js');
const facade = await import('../src/main/traytip.mjs');

const HALF = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

test('traytip: the text names each cat and what she is doing', () => {
  assert.equal(trayTooltip({ cats: [{ name: 'Molly', state: 'sleep' }, { name: 'Ciggy', state: 'bat' }] }), 'DesktopPet: Molly napping, Ciggy playing');
  assert.equal(trayTooltip({ cats: [] }), 'DesktopPet');
  assert.equal(trayTooltip({}), 'DesktopPet');
  assert.equal(trayTooltip(), 'DesktopPet');
});

test('traytip: a running focus session keeps its own text', () => {
  assert.equal(trayTooltip({ focus: { state: 'focus', minutesLeft: 12 }, cats: [{ name: 'Molly', state: 'sit' }] }), 'Focus: 12 min left');
  assert.equal(trayTooltip({ focus: { state: 'break', minutesLeft: 3 }, cats: [{ name: 'Molly', state: 'sit' }] }), 'DesktopPet: Molly resting', 'only a running session wins');
});

test('traytip: the word table (the Cats page\'s own words where it has them)', () => {
  const want = {
    sleep: 'napping', loaf: 'napping', cuddle: 'cuddling', walk: 'wandering', climb: 'climbing', jump: 'climbing', fall: 'climbing',
    held: 'being held', pet: 'purring', bat: 'playing', bellyroll: 'playing', stretch: 'stretching', sniff: 'sniffing',
    sit: 'resting', stand: 'resting', somethingnew: 'resting', '': 'resting', [undefined]: 'resting',
  };
  for (const [state, word] of Object.entries(want)) assert.equal(stateWord(state), word, state);
  assert.equal(stateWord(undefined), 'resting');
  assert.equal(stateWord(null), 'resting');
});

test('traytip: six cats with 30-character names fit, whole cats dropped into " +N more"', () => {
  const cats = Array.from({ length: 6 }, (_, i) => ({ name: String(i).repeat(30), state: 'sleep' }));
  const tip = trayTooltip({ cats });
  assert.ok(tip.length <= TIP_MAX, `${tip.length}: ${tip}`);
  const m = /\+(\d+) more$/.exec(tip);
  assert.ok(m, tip);
  const shown = tip.slice('DesktopPet: '.length, tip.length - m[0].length).trim().split(', ').filter(Boolean);
  assert.equal(shown.length + Number(m[1]), 6, 'N is the number dropped');
  for (const s of shown) assert.equal(s.length, 30 + ' napping'.length, 'no name is cut');
  assert.equal(TIP_MAX, 127);
});

test('traytip: a cat that fits is never dropped; the limit is exact', () => {
  const name = 'x'.repeat(TIP_MAX - 'DesktopPet: '.length - ' napping'.length);
  const tip = trayTooltip({ cats: [{ name, state: 'sleep' }] });
  assert.equal(tip.length, TIP_MAX);
  assert.ok(!/more$/.test(tip));
  const over = trayTooltip({ cats: [{ name: name + 'x', state: 'sleep' }] });
  assert.equal(over, 'DesktopPet: +1 more', 'one more unit and she is dropped whole');
});

test('traytip: [RF-4] emoji names are counted in UTF-16 units and never cut in half; & stays single; an empty name falls back to the id', () => {
  const cat = { name: '\u{1F431}'.repeat(20), state: 'sleep' };
  const tip = trayTooltip({ cats: [cat, { ...cat }, { ...cat }] });
  assert.ok(tip.length <= TIP_MAX, `${tip.length} units`);
  assert.equal(HALF.test(tip), false, 'no half emoji');
  assert.ok(/more$/.test(tip), 'some were dropped whole');
  assert.equal(trayTooltip({ cats: [{ name: 'A & B', state: 'sit' }] }), 'DesktopPet: A & B resting');
  assert.equal(trayTooltip({ cats: [{ name: '', id: 'molly', state: 'sit' }] }), 'DesktopPet: molly resting');
  assert.equal(trayTooltip({ cats: [{ name: 'Mol\nly', state: 'sit' }] }), 'DesktopPet: Mol ly resting', 'a line break in a name is a space');
  for (const t of [tip, trayTooltip({ cats: [cat] })]) assert.equal(HALF.test(t), false);
});

test('traytip: the ES facade is the same function', () => {
  assert.equal(facade.trayTooltip, trayTooltip);
  assert.equal(facade.TIP_MAX, TIP_MAX);
  assert.equal(facade.stateWord, stateWord);
});
