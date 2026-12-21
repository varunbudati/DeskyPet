import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeSettings } from '../src/renderer/logic/settings.mjs';
import * as F from '../src/renderer/logic/friendship.mjs';
import { fileURLToPath } from 'node:url';
import { createBrain } from '../src/renderer/logic/brain.mjs';
import { loadCats } from '../src/main/catstore.mjs';

const STARTERS = loadCats([{ dir: fileURLToPath(new URL('../assets/cats', import.meta.url)), source: 'starter', urlBase: 'assets/cats/' }]).cats;
const A = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 48, y: 0, width: 1872, height: 1080 } };

test('release: package.json, the lock file and SECURITY.md agree on the version', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
  assert.equal(pkg.version, '2.0.1');
  assert.equal(lock.version, pkg.version); assert.equal(lock.packages[''].version, pkg.version);
  const [maj, min] = pkg.version.split('.');
  const sec = readFileSync(new URL('../SECURITY.md', import.meta.url), 'utf8');
  assert.match(sec, new RegExp(`\\| ${maj}\\.${min}\\.x \\(latest release\\) \\| Yes \\|`));
  assert.doesNotMatch(sec, /1\.11\.x \(latest release\)/);
});
test('release: the docs name what 1.11.0 added, and no personal detail is in them', () => {
  const read = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const readme = read('README.md'), arch = read('docs/ARCHITECTURE.md'), priv = read('docs/PRIVACY.md'), kbd = read('docs/KEYBOARD.md'), sec2 = read('SECURITY.md');
  assert.match(readme, /Falling snow/); assert.match(readme, /Let it snow/); assert.match(readme, /docs\/KEYBOARD\.md/);
  assert.match(readme, /What's new in 1\.11\.0/);
  assert.doesNotMatch(readme, /What's new in 1\.11\.1/);
  for (const m of ['snowfall.mjs', 'snowpile', 'petinput.js', 'traytip.js', 'snowwatch', 'fallingSnow', 'bondsAt', 'bird.owner', 'adds no IPC channel']) assert.ok(arch.includes(m), `ARCHITECTURE.md names ${m}`);
  assert.match(priv, /falling snow/i); assert.match(priv, /last saved|last written/i);
  for (const [f, t] of [['README.md', readme], ['docs/ARCHITECTURE.md', arch], ['docs/PRIVACY.md', priv], ['docs/KEYBOARD.md', kbd], ['SECURITY.md', sec2]]) assert.doesNotMatch(t, /[A-Za-z]:\\Users\\|\/Users\/[a-z]|@[a-z]+\.edu|Co-Authored/i, f);
});
test("release: the README's What's new in 2.0 bullet names what 2.0 added", () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /What's new in 2\.0/);
  const at = readme.indexOf("What's new in 2.0"), end = readme.indexOf("What's new in 1.11.0");
  assert.ok(at >= 0 && end > at, 'the 2.0 bullet sits above the 1.11.0 one');
  const bullet = readme.slice(at, end);
  for (const re of [/one click/i, /Graphics/, /Surprises/, /Santa/, /plough/i, /shooting star/i, /cat fact/i, /keyboard/i, /Window play/, /portable/i]) assert.match(bullet, re, String(re));
});
test('release (Graphics): the docs name the option, its helpers and a cost per level', () => {
  const read = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const arch = read('docs/ARCHITECTURE.md');
  for (const m of ['graphics', 'GRAPHICS_FPS', 'flakeSprite', 'pickDefault']) assert.ok(arch.includes(m), `ARCHITECTURE.md names ${m}`);
  for (const f of ['README.md', 'docs/TROUBLESHOOTING.md']) {
    const t = read(f);
    assert.match(t, /Graphics/, f);
    assert.match(t, /(Light|Balanced|Smooth)[^\n]*\d+(\.\d+)?%/, `${f} has a percentage`);
  }
  const readme = read('README.md');
  for (const level of ['Light', 'Balanced', 'Smooth']) assert.match(readme, new RegExp(`\\| ${level} \\|[^\\n]*\\d+(\\.\\d+)?%`), `README has a row for ${level} with a percentage`);
});
test('release: no PLACEHOLDER marker is left in src/', async () => {
  const { readdirSync } = await import('node:fs');
  const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(`${d}${e.name}/`) : [`${d}${e.name}`]));
  for (const f of walk(`${fileURLToPath(new URL('../src/', import.meta.url))}/`)) if (/\.(m?js|html|css|json)$/.test(f)) assert.doesNotMatch(readFileSync(f, 'utf8'), /PLACEHOLDER/, f);
});
test('release (Graphics): no placeholder text is left in the README, ARCHITECTURE or TROUBLESHOOTING', () => {
  for (const f of ['README.md', 'docs/ARCHITECTURE.md', 'docs/TROUBLESHOOTING.md']) assert.doesNotMatch(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /placeholder/i, f);
});
test('release: no doc or tool comment still says the checks use python -m http.server', () => {
  const read = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  for (const f of ['README.md', 'tools/a11y-audit.mjs', 'tools/make-showcase.mjs']) assert.doesNotMatch(read(f), /python -m http\.server/, f);
});
test('release (RF-1): a 1.10.1 settings object gets the 1.11.0 defaults, its bonds are not faded, and the first tick snows in season', () => {
  const old = { look: 'photo', snow: 'auto', activity: 'normal', bonds: { 'ciggy+molly': 40 } };   // no fallingSnow, no bondsAt
  const s = normalizeSettings(old);
  assert.equal(s.fallingSnow, 'all'); assert.equal(s.bondsAt, 0); assert.deepEqual(s.bonds, { 'ciggy+molly': 40 });
  assert.deepEqual(F.bondsFadePatch(s, 1800000000000), { bondsAt: 1800000000000 }, 'stamp only, no fade, bonds untouched');
  assert.deepEqual(normalizeSettings({ ...s, bondsAt: 1800000000000 }).bonds, { 'ciggy+molly': 40 });
  const b = createBrain({ now: () => 100, today: () => new Date(2026, 11, 24), random: () => 0.5, cats: STARTERS, partFactories: [] });
  b.setSettings(s); b.setWorld({ windows: [], displays: [A] });
  assert.equal(b.tick().snow.fall, 1, 'in season, the default All winter falls');
});
test("release: the README has a What's new in 2.0.1 bullet above the 2.0 one", () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const a = readme.indexOf("What's new in 2.0.1"), b = readme.indexOf("What's new in 2.0:");
  assert.ok(a >= 0 && b > a, '2.0.1 sits above 2.0');
  assert.match(readme.slice(a, b), /Windows only|only on Windows/i);
});
