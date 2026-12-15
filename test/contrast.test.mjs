// The den's text colours against the backgrounds they are drawn on (WCAG 2.x):
// 4.5:1 for text, 3:1 for the focus ring.
//
// Where the pairs come from
//  - found in app.css: every rule that sets a colour and a background, and every rule that sets only
//    one of them (the other is taken from the nearest base rule: `.tile.borrowed` -> `.tile`);
//    the hover and state colours are read from the rules themselves, never copied here;
//  - pinned by hand (PINNED below): a text colour and a background that are set by two different,
//    unrelated rules (e.g. the OFF label of a switch sits on the switch's own hovered background).
//    Each side is a token name or a rule(selector, property) lookup, so a changed hover colour is
//    followed, not stale.
// Colours must be #rrggbb: a token written as rgb() or #abc would silently drop out of the checks, so a
// test fails on it instead. Windows high-contrast themes (forced-colors) replace all of this and are
// not part of the ratios.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/renderer/app/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

// :root tokens
const rootBody = css.match(/:root\s*\{([^}]*)\}/)[1];
const tokenDecls = [...rootBody.matchAll(/--([a-z-]+)\s*:\s*([^;]+);/gi)].map(m => [m[1], m[2].trim()]);
const token = Object.fromEntries(tokenDecls);

// the forced-colors block uses system colours; take it out before reading rules
const plain = css.replace(/@media\s*\(forced-colors:\s*active\)\s*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');

// every innermost `selectors { declarations }`, keyed by selector (one entry per selector in a list)
const rules = new Map();
for (const m of plain.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
  const decls = {};
  for (const d of m[2].split(';')) {
    const i = d.indexOf(':');
    if (i > 0) decls[d.slice(0, i).trim()] = d.slice(i + 1).trim();
  }
  for (const sel of m[1].split(',').map(s => s.trim().replace(/\s+/g, ' ')).filter(Boolean)) {
    if (sel === ':root') continue;
    rules.set(sel, { ...(rules.get(sel) || {}), ...decls });
  }
}

const HEX = /#[0-9a-f]{6}\b/gi;
// the colours named by a value: tokens and literals, in order (a gradient has several)
function colours(value) {
  if (!value) return [];
  const out = [];
  for (const m of value.matchAll(/var\(--([a-z-]+)\)|#[0-9a-f]{6}\b/gi)) out.push(m[1] ? token[m[1]] : m[0].toLowerCase());
  return out.filter(Boolean);
}
const fgOf = r => (/^(var\(--[a-z-]+\)|#[0-9a-f]{6})$/i.test(r.color || '') ? colours(r.color) : []);
const bgOfRule = r => (/-gradient/.test(r.background || '') && /conic/.test(r.background) ? [] : colours(r.background || r['background-color']));

// the nearest rule that sets a background, found by peeling simple selectors off the end
const PEEL = /(::?[\w-]+(?:\([^)]*\))?|\.[\w-]+|#[\w-]+|\[[^\]]+\]|\s*[>+~]\s*|\s+|[a-z][a-z0-9]*)$/;
// rules whose background comes from another class they are always combined with
const COMBINED_WITH = { '.btn.warn-text': '.btn.ghost' };
function baseBackground(sel) {
  for (let s = sel; s; s = s.replace(PEEL, '').trimEnd()) {
    s = COMBINED_WITH[s] ?? s;
    const bgs = bgOfRule(rules.get(s) || {});
    if (bgs.length) return bgs;
    if (!PEEL.test(s)) break;
  }
  return colours(token.bg);   // the page itself
}
const baseColour = (sel, prop = 'color') => {
  for (let s = sel; s; s = s.replace(PEEL, '').trimEnd()) {
    const c = rules.get(s)?.[prop];
    if (c && fgOf({ color: c }).length) return fgOf({ color: c });
    if (!PEEL.test(s)) break;
  }
  return [];
};

const rule = (selector, prop = 'background') => {
  const r = rules.get(selector);
  const found = r && colours(prop === 'color' ? r.color : r[prop] ?? r['background-color']);
  assert.ok(found?.length, `no ${prop} on "${selector}" in app.css`);
  return found[0];
};
const channel = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

// Found in app.css: [text, background, where]
const found = [];
for (const [sel, r] of rules) {
  let fgs = fgOf(r), bgs = bgOfRule(r);
  if (!fgs.length && !bgs.length) continue;
  if (!fgs.length) fgs = baseColour(sel);
  if (!bgs.length) bgs = baseBackground(sel);
  // a rule that only sets a background (a hover) is checked against the text of the rule it modifies
  for (const fg of fgs) for (const bg of bgs) found.push([fg, bg, sel]);
}

// Pinned by hand: text and background come from different rules.
const PINNED = [
  [token.dim, rule('.switch:hover:not(:checked)'), 'OFF label on a hovered switch'],
  [token.text, rule('.stage::before'), 'anything over the floor strip of a card'],
  [token.text, rule('.card'), 'card text'],
  [token.muted, rule('.tab:hover'), 'tab subtitle on hover'],
  [token.muted, rule('.btn.ghost:hover'), 'muted text on a hovered ghost button'],
  [token.soft, rule('.seg label:hover input:not(:checked) + span'), 'option label on hover'],
  [token.bg, rule('.btn:hover'), 'primary button on hover'],
  [token.bg, rule('.btn.danger:hover'), 'danger button on hover'],
  [token.gold, rule('.add-card:hover'), 'add card on hover'],
  [token.muted, rule('.add-card:hover'), 'add card text on hover'],
  [token.warn, rule('.btn.ghost'), 'REMOVE (warn text on a ghost button)'],
  [rule('.btn.warn-text:hover', 'color'), rule('.btn.ghost:hover'), 'REMOVE on hover'],
  [rule('.tab[aria-selected="true"] small', 'color'), rule('.tab[aria-selected="true"]'), 'selected tab subtitle'],
  [token.text, token.panel, 'cards'], [token.soft, token.panel, 'sub-headings'], [token.muted, token.panel, 'notes, status'],
  [token.muted, token.well, 'hints'], [token.soft, token.well, 'paths, prompts'], [token.dim, token.well, 'placeholders'],
  [token.gold, token.bg, 'labels'], [token.gold, token.panel, 'labels'], [token.gold, token.well, 'banners'],
  [token.warn, token.bg, 'errors'], [token.warn, token.panel, 'errors'], [token.warn, token.well, 'errors'],
  [token.muted, token.bg, 'notes'], [token.dim, token.bg, 'dim text'], [token.dim, token.panel, 'pose buttons, status of a hidden cat'],
  [token.muted, token.ghost, 'tab subtitles'], [token.soft, token.ghost, 'tiles'], [token.text, token.ghost, 'ghost buttons'],
  [token.text, token['ghost-hi'], 'ghost button hover'],
];
PINNED.forEach(p => { if (p[0] === undefined || p[1] === undefined) throw new Error(`a pinned colour is missing: ${p[2]}`); });

test('contrast: every pair >= 4.5, focus ring >= 3', () => {
  assert.ok(found.length > 40, `only ${found.length} pairs were found in app.css; the reader is broken`);
  const bad = [];
  for (const [fg, bg, where] of [...found, ...PINNED]) {
    const r = contrast(fg, bg);
    if (r < 4.5) bad.push(`${where}: ${fg} on ${bg} is ${r.toFixed(2)}:1`);
  }
  assert.deepEqual(bad, []);
  // the focus ring is drawn on the page, a card, an input and a ghost button
  for (const bgName of ['bg', 'panel', 'well', 'ghost', 'ghost-hi']) {
    const r = contrast(token.focus, token[bgName]);
    assert.ok(r >= 3, `the focus ring on ${bgName} is ${r.toFixed(2)}:1`);
  }
});

test('contrast: dim text is never set on the ghost greys (3.6:1 and 2.8:1)', () => {
  // --dim is for the page, panel and well. A rule that puts it on --ghost or --ghost-hi would fail the
  // test above; this names the reason, and checks the ghost pairs really are below the bar.
  for (const g of ['ghost', 'ghost-hi']) assert.ok(contrast(token.dim, token[g]) < 4.5, `--dim on --${g} now passes: lift this exception`);
  const onGhost = found.filter(([fg, bg]) => fg === token.dim && (bg === token.ghost || bg === token['ghost-hi']));
  assert.deepEqual(onGhost, []);
});

test('contrast: new tokens in app.css are hex (rgb()/3-digit fails loudly)', () => {
  const colourTokens = tokenDecls.filter(([name]) => name !== 'color-scheme');
  assert.ok(colourTokens.length >= 12, 'the :root block was not read');
  for (const [name, value] of colourTokens) assert.match(value, /^#[0-9a-f]{6}$/i, `--${name}: "${value}" is not #rrggbb, so the contrast checks cannot read it`);
  // a colour written as rgb()/hsl() on a text or background property is invisible to the pair finder
  for (const [sel, r] of rules) {
    for (const p of ['color', 'background', 'background-color']) {
      const v = r[p];
      if (!v || v === 'none' || v === 'transparent' || v === 'inherit' || v === 'currentcolor') continue;
      assert.ok(!/\b(rgb|rgba|hsl|hsla)\(/i.test(v) && !/#[0-9a-f]{3}\b|#[0-9a-f]{4}\b|#[0-9a-f]{8}\b/i.test(v.replace(/#[0-9a-f]{6}/gi, '')),
        `"${sel}" ${p}: ${v} is not a token or #rrggbb`);
    }
  }
});

// Literal colours on a text/background property (hover states, floors) are the ones that got lost when
// the pairs were typed by hand. Each one must be part of some checked pair.
test('contrast: literals used for hover states are covered', () => {
  const checked = new Set([...found, ...PINNED].flatMap(([fg, bg]) => [fg, bg]));
  // colours with no text on them: the stage gradient and the colour-wheel swatch
  const DECORATIVE = new Set(['#34306a', '#e94f4f', '#ecc94a', '#2f7de1', '#3f9e4d']);
  const literals = new Set();
  for (const [, r] of rules) for (const p of ['color', 'background', 'background-color']) for (const m of (r[p] || '').matchAll(HEX)) literals.add(m[0].toLowerCase());
  assert.ok(literals.has('#1b1834') && literals.has('#24213d') && literals.has('#ffdc85'), 'the reader missed known literals');
  const missing = [...literals].filter(l => !checked.has(l) && !DECORATIVE.has(l));
  assert.deepEqual(missing, []);
});

test('contrast: the colour helper matches the published WCAG examples', () => {
  assert.equal(contrast('#000000', '#ffffff').toFixed(2), '21.00');
  assert.equal(contrast('#767676', '#ffffff').toFixed(2), '4.54');
});
