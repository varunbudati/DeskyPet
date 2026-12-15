// Accessibility audit of the app window, driven over the DevTools protocol.
// Usage: node tools/a11y-audit.mjs <cdp-port> <http-port> [out.json]
// Start Chrome yourself first:
//   chrome --headless=new --remote-debugging-port=<cdp-port> --user-data-dir=<scratch> --window-size=936,735 about:blank
// and serve the repo (python -m http.server <http-port> --bind 127.0.0.1).
// Per page it walks Tab only, then reports: focus order, whether each stop shows a focus
// indicator, unreachable controls, keyboard traps, controls with no accessible name (from
// Accessibility.getFullAXTree), images without alt, text contrast (computed from the live
// styles), and what changes under prefers-reduced-motion.
import { writeFileSync } from 'node:fs';
const [cdpPort, httpPort, outFile] = process.argv.slice(2);
if (!cdpPort || !httpPort) { console.error('usage: node tools/a11y-audit.mjs <cdp-port> <http-port> [out.json]'); process.exit(2); }

const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', m => { const d = JSON.parse(m.data); pending.get(d.id)?.(d); pending.delete(d.id); });
const send = (method, params = {}) => new Promise((res, rej) => {
  const i = ++id; pending.set(i, d => d.error ? rej(new Error(`${method}: ${d.error.message}`)) : res(d.result));
  ws.send(JSON.stringify({ id: i, method, params }));
});
const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval'); return r.result.value; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const navTo = async url => {   // a hash-only change would keep the old page, so go through about:blank; then wait for the page to be built
  await send('Page.navigate', { url: 'about:blank' }); await wait(200); await send('Page.navigate', { url });
  for (let i = 0; i < 60; i++) { await wait(100); if (await ev("document.querySelectorAll('#page *').length > 8").catch(() => false)) break; }
  await wait(400);
};
const key = (k, code, vk, mods = 0) => send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods })
  .then(() => send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods }));
const tab = () => key('Tab', 'Tab', 9);

await send('Page.enable'); await send('Runtime.enable'); await send('Accessibility.enable'); await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });   // the server's files change under the browser
await send('Emulation.setFocusEmulationEnabled', { enabled: true });   // a headless page otherwise counts as unfocused, and the animation pauses
await send('Emulation.setDeviceMetricsOverride', { width: 920, height: 640, deviceScaleFactor: 1, mobile: false });

// [name, hash, extra preview query, script to run once the page is up]. The states main added in 1.7.0 are here too:
// the away banners on the Cats page, the Help and backup box (diagnostics shown, the reset question), the
// accessory picker on a cat page (Molly is a starter cat, Pumpkin a user cat).
const click = text => `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)})?.click()`;
const PAGES = [
  ['cats', '#/cats'], ['cats (hidden for a while)', '#/cats', 'away=hidden'], ['cats (stepped out)', '#/cats', 'away=presenting'],
  ['cat (pumpkin)', '#/cat/pumpkin'], ['cat (molly, hat picker)', '#/cat/molly'],
  ['add', '#/add'], ['add (photos tab)', '#/add?photos=pumpkin'], ['add (not here)', '#/add?edit=nobody'],
  ['settings', '#/settings'], ['settings (diagnostics shown)', '#/settings', '', click('SHOW DIAGNOSTICS')], ['settings (reset question)', '#/settings', '', click('RESET SETTINGS')],
];
const base = `http://127.0.0.1:${httpPort}/tools/app-preview.html`;

// Describes the focused element, and whether anything shows that it has focus.
const DESCRIBE = `(() => {
  const e = document.activeElement; if (!e || e === document.body) return null;
  window.__seen ??= new Map(); const again = window.__seen.has(e); window.__seen.set(e, (window.__seen.get(e) || 0) + 1);
  const vis = el => { const s = getComputedStyle(el); return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none'; };
  const own = vis(e);
  // controls drawn by a sibling (radio -> chip/span), or by the card around them
  const sib = e.nextElementSibling && vis(e.nextElementSibling);
  const card = e.closest('.cat-card, .add-card') && getComputedStyle(e.closest('.cat-card, .add-card')).outlineStyle !== 'none';
  const hidden = getComputedStyle(e).opacity === '0';
  const r = e.getBoundingClientRect();
  const label = e.getAttribute('aria-label') || (e.labels && e.labels[0]?.textContent.trim()) || e.textContent.trim().slice(0, 40) || e.title || '';
  const ind = hidden ? (sib || card) : (own || sib || card);
  return { tag: e.tagName.toLowerCase() + (e.type ? '[' + e.type + ']' : ''), role: e.getAttribute('role') || '', label, cls: e.className.toString().slice(0, 30),
    again, indicator: !!ind, inView: r.width > 0 && r.bottom > 0 && r.top < innerHeight };
})()`;

const UNREACHED = `(() => [...document.querySelectorAll('a[href], button, input, select, textarea, [tabindex]')].filter(e => !e.disabled && !e.closest('[hidden]') && e.tabIndex >= 0 && e.getClientRects().length)
  .filter(e => !window.__seen?.has(e))
  // a radio group is one tab stop; the others are reached with the arrow keys
  .filter(e => !(e.type === 'radio' && [...document.getElementsByName(e.name)].some(r => window.__seen?.has(r))))
  .map(e => e.tagName.toLowerCase() + (e.type ? '[' + e.type + ']' : '') + ':' + (e.getAttribute('aria-label') || e.textContent.trim().slice(0, 30) || e.className)))()`;
const INTERACTIVE_UNUSED = `[...document.querySelectorAll('a[href], button, input, select, textarea, [tabindex]')].filter(e => !e.disabled && !e.closest('[hidden]') && e.tabIndex >= 0 && e.getClientRects().length).map(e => e.tagName.toLowerCase() + (e.type ? '[' + e.type + ']' : '') + ':' + (e.getAttribute('aria-label') || e.textContent.trim().slice(0, 30) || e.className))`;

// WCAG contrast of every visible text node against the first opaque background behind it.
const CONTRAST = `(() => {
  const parse = c => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const lin = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
  const L = c => .2126 * lin(c.r) + .7152 * lin(c.g) + .0722 * lin(c.b);
  const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
  const bgOf = el => { const stack = []; for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0) { stack.push(c); if (c.a === 1) break; } } let b = { r: 31, g: 29, b: 51, a: 1 }; for (const c of stack.reverse()) b = over(c, b); return b; };
  const out = [], seen = new Set();
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) {
    const t = n.textContent.trim(); const el = n.parentElement;
    if (!t || !el.getClientRects().length || el.closest('[hidden], .sr, [aria-hidden=true], script, style')) continue;
    const s = getComputedStyle(el); if (s.visibility === 'hidden' || s.display === 'none') continue;
    let fg = parse(s.color); const bg = bgOf(el); if (!fg) continue; if (fg.a < 1) fg = over(fg, bg);
    const op = parseFloat(s.opacity) || 1;
    const l1 = L(fg), l2 = L(bg), ratio = (Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05);
    const px = parseFloat(s.fontSize), bold = parseInt(s.fontWeight) >= 700, large = px >= 24 || (px >= 18.66 && bold);
    const k = el.className + '|' + s.color + '|' + JSON.stringify(bg) ;
    if (seen.has(k)) continue; seen.add(k);
    out.push({ text: t.slice(0, 34), cls: el.className.toString().slice(0, 28) || el.tagName.toLowerCase(), fg: s.color, bg: 'rgb(' + [bg.r, bg.g, bg.b].map(Math.round) + ')', ratio: +ratio.toFixed(2), px, large, need: large ? 3 : 4.5, pass: ratio >= (large ? 3 : 4.5), parentOpacity: op });
  }
  return out;
})()`;

const report = { pages: {}, reducedMotion: {} };
// h1 count and the page area's name, per page (filled in the loop)

async function axUnnamed() {
  const { nodes } = await send('Accessibility.getFullAXTree');
  const roles = new Set(['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab', 'combobox', 'slider', 'img', 'spinbutton']);
  return nodes.filter(n => !n.ignored && roles.has(n.role?.value) && !(n.name?.value || '').trim())
    .map(n => ({ role: n.role.value, backendDOMNodeId: n.backendDOMNodeId }));
}

for (const [name, hash, extra = '', setup = ''] of PAGES) {
  await navTo(`${base}?clean${extra ? '&' + extra : ''}${hash}`);
  await wait(1500);
  if (setup) { await ev(setup); await wait(300); }
  await ev('document.activeElement?.blur(); getSelection().collapse(document.body, 0); window.scrollTo(0, 0)');   // the walk starts at the top of the document
  await ev('window.__seen = new Map()');
  const order = [];
  let trapped = false;
  // headless Chrome does not start Tab at the top of the document, so the walk starts on the first stop (the brand link) and goes on with Tab alone
  await ev("document.querySelector('.brand').focus()");
  const first = await ev(DESCRIBE);
  if (first) order.push(first);
  for (let i = 0; i < 90; i++) {
    await tab(); await wait(30);
    const d = await ev(DESCRIBE);
    if (!d) break;                              // left the document (back to the browser chrome / body)
    if (d.again) break;                          // came round to a stop already visited
    order.push(d);
    if (i === 89) trapped = true;   // never came round in 90 presses
  }
  const unreached = await ev(UNREACHED);
  const unnamed = await axUnnamed();
  const imgs = await ev(`[...document.querySelectorAll('img')].filter(i => !i.hasAttribute('alt')).length + ' without alt of ' + document.images.length`);
  const active = await ev('document.activeElement.id || document.activeElement.tagName');
  const contrast = await ev(CONTRAST);
  report.pages[name] = { stops: order.length, order, noIndicator: order.filter((o, i) => i && !o.indicator)   /* the first stop was focused by script, which shows no ring */, unreached, trapped, unnamedCount: unnamed.length, unnamed, imgs, contrast: contrast.filter(c => !c.pass), contrastAll: contrast.length, active,
    h1s: await ev("document.querySelectorAll('#page h1').length"), pageName: await ev("(document.getElementById(document.getElementById('page').getAttribute('aria-labelledby') || '')?.textContent || '').trim()"),
    liveRegionsNotRendered: await ev("[...document.querySelectorAll('[role=status], [role=alert], [aria-live]')].filter(e => !e.closest('[hidden]') && !e.hidden && !e.getClientRects().length).map(e => e.className || e.id)") };
}

// Focus after a page change (clicking the nav link) and the live toast region.
await navTo(`${base}?clean#/cats`); await wait(1500);
await ev(`location.hash = '#/settings'`); await wait(200);
report.focusAfterRoute = await ev(`(() => { const a = document.activeElement; return { tag: a.tagName, id: a.id, label: a.getAttribute('aria-label'), labelledby: a.getAttribute('aria-labelledby'), name: (document.getElementById(a.getAttribute('aria-labelledby') || '')?.textContent || '').trim(), h1s: document.querySelectorAll('#page h1').length, title: document.title } })()`);
report.toast = await ev(`(() => { const t = document.getElementById('toast'); return { role: t.getAttribute('role'), live: t.getAttribute('aria-live'), displayWhenEmpty: getComputedStyle(t).display } })()`);

// prefers-reduced-motion: ask the page's own matchMedia and list running animations/transitions.
for (const mode of ['no-preference', 'reduce']) {
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: mode }] });
  await navTo(`${base}?clean#/cats`); await wait(1500);
  report.reducedMotion[mode] = await ev(`(() => ({ matches: matchMedia('(prefers-reduced-motion: reduce)').matches,
    transitions: [...document.querySelectorAll('*')].filter(e => { const s = getComputedStyle(e); return s.transitionDuration !== '0s' || s.animationName !== 'none'; }).map(e => e.className.toString().slice(0, 24)).slice(0, 8) }))()`);
  // does the canvas still change over time?
  const snap = () => ev(`document.querySelector('.avatar').toDataURL().length + ':' + document.querySelector('.avatar').toDataURL().slice(-60)`);
  const a = await snap(); await wait(1200); const b = await snap();
  report.reducedMotion[mode].avatarAnimates = a !== b;
}
await send('Emulation.setEmulatedMedia', { features: [] });

if (outFile) writeFileSync(outFile, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, (k, v) => (k === 'order' || k === 'contrastAll') ? undefined : v, 1).slice(0, 14000));
ws.close();
