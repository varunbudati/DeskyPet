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
  assert.equal(pkg.version, '1.11.1');
  assert.equal(lock.version, pkg.version); assert.equal(lock.packages[''].version, pkg.version);
  const [maj, min] = pkg.version.split('.');
  const sec = readFileSync(new URL('../SECURITY.md', import.meta.url), 'utf8');
  assert.match(sec, new RegExp(`\\| ${maj}\\.${min}\\.x \\(latest release\\) \\| Yes \\|`));
  assert.doesNotMatch(sec, /1\.10\.x \(latest release\)/);
});
test('release: the docs name what 1.11.0 added, and no personal detail is in them', () => {
  const read = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const readme = read('README.md'), arch = read('docs/ARCHITECTURE.md'), priv = read('docs/PRIVACY.md'), kbd = read('docs/KEYBOARD.md'), sec2 = read('SECURITY.md');
  assert.match(readme, /Falling snow/); assert.match(readme, /Let it snow/); assert.match(readme, /docs\/KEYBOARD\.md/);
  assert.match(readme, /What's new in 1\.11\.0/);
  assert.match(readme, /What's new in 1\.11\.1/);
  for (const m of ['snowfall.mjs', 'snowpile', 'petinput.js', 'traytip.js', 'snowwatch', 'fallingSnow', 'bondsAt', 'bird.owner', 'adds no IPC channel']) assert.ok(arch.includes(m), `ARCHITECTURE.md names ${m}`);
  assert.match(priv, /falling snow/i); assert.match(priv, /last saved|last written/i);
  for (const [f, t] of [['README.md', readme], ['docs/ARCHITECTURE.md', arch], ['docs/PRIVACY.md', priv], ['docs/KEYBOARD.md', kbd], ['SECURITY.md', sec2]]) assert.doesNotMatch(t, /[A-Za-z]:\\Users\\|\/Users\/[a-z]|@[a-z]+\.edu|Co-Authored/i, f);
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
