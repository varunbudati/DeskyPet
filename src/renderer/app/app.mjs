// The DesktopPet app window: a top bar, and the page the hash names
// (#/cats, #/cat/<id>, #/add, #/photo, #/cutout?cat=<id>, #/settings). A page is a module with
// mount(root, app, route) returning { update?(what), unmount?() };
// `what` is 'settings', 'cats', 'status' or 'displays'.
import * as catsPage from './pages/cats.mjs';
import * as catPage from './pages/cat.mjs';
import * as welcomePage from './pages/welcome.mjs';
import * as addPage from './pages/add.mjs';
import * as settingsPage from './pages/settings.mjs';
import * as photoPage from './pages/photo.mjs';
import * as cutoutPage from './pages/cutout.mjs';
import { settingsSync } from './sync.mjs';
import { errorText } from './catinfo.mjs';
import { h } from './ui.mjs';
import { importFile, isPackFile } from './importpack.mjs';

const api = window.petApp;
const root = document.getElementById('page');
const toast = document.getElementById('toast');

const state = { settings: null, cats: [], problems: [], status: {}, displays: [] };

/* ---------- animation: 4 (or 8) frames a second, only while someone is looking ---------- */

const anims = new Map();   // fn -> frames a second it asked for
let ticker = 0, tickMs = 0;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const now = () => performance.now() / 1000;
function tick() { const t = now(); for (const f of anims.keys()) f(t); }
function syncTicker() {
  const run = anims.size > 0 && document.visibilityState === 'visible' && document.hasFocus() && !calm.matches;
  const ms = run ? Math.round(1000 / Math.max(...anims.values())) : 0;
  if (ms === tickMs) return;
  clearInterval(ticker);
  ticker = ms ? setInterval(tick, ms) : 0;
  tickMs = ms;
  if (ms) tick();
}
for (const ev of ['focus', 'blur']) addEventListener(ev, syncTicker);
document.addEventListener('visibilitychange', syncTicker);
calm.addEventListener('change', syncTicker);

/* ---------- the context every page gets ---------- */

let toastTimer = 0;
const app = {
  api, state,
  // Draw now, then keep calling fn(t) while the window is visible and focused,
  // `fps` times a second (4, or 8 for a walk that should look smooth).
  animate(fn, fps = 4) {
    anims.set(fn, fps); fn(now()); syncTicker();
    return () => { anims.delete(fn); syncTicker(); };
  },
  // Apply a settings change at once (so a quick second click sees it), then
  // take what main saved (see sync.mjs). Resolves true when main took it.
  setSettings(patch) { return sync.change(patch); },
  // Read the cat folders again. Resolves true when that worked.
  async reloadCats() {
    try { setCats(await api.reloadCats()); return true; }
    catch (err) { console.error(err); app.say("Couldn't reload the cats."); return false; }
  },
  // Take a cat list main just returned (after saving or removing a cat).
  setCats(list) { setCats(list); },
  // A short message at the bottom of the window.
  say(text, ms = 4000) {
    toast.textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.textContent = ''; }, ms);
  },
};

const sync = settingsSync({
  get: () => state.settings,
  show: s => { state.settings = s; refresh('settings'); },
  save: patch => api.setSettings(patch),
  load: () => api.getSettings(),
  failed: (err, what) => { console.error(err); if (what === 'save') app.say("Couldn't save that change."); },
});

function takeCats(list) {
  state.cats = list?.cats || [];
  state.problems = list?.problems || [];
}
function setCats(list) { takeCats(list); refresh('cats'); }

// The display list only changes when screens come and go; look again when
// the window comes back, or when a cat turns up on a screen we don't know.
async function refreshDisplays() {
  try {
    const list = await api.displays();
    if (JSON.stringify(list) === JSON.stringify(state.displays)) return;
    state.displays = list;
    refresh('displays');
  } catch (err) { console.error(err); }
}

/* ---------- pages ---------- */

const ROUTES = [
  { path: /^\/cats$/, page: catsPage, nav: 'cats' },
  { path: /^\/cat\/([a-z0-9-]+)$/, page: catPage, nav: 'cats' },
  { path: /^\/add$/, page: addPage, nav: 'cats' },
  { path: /^\/photo$/, page: photoPage, nav: 'cats' },
  { path: /^\/welcome$/, page: welcomePage, nav: null },
  { path: /^\/settings$/, page: settingsPage, nav: 'settings' },
  { path: /^\/cutout$/, page: cutoutPage, nav: 'cats' },
];

let current = null, shownHash = '', started = false;
function refresh(what) { if (started) current?.update?.(what); }

function route() {
  const [path, query = ''] = location.hash.slice(1).split('?');
  const r = ROUTES.find(x => x.path.test(path));
  if (!r) { location.replace('#/cats'); return; }
  if (location.hash === shownHash) return;
  const first = !shownHash;
  shownHash = location.hash;
  current?.unmount?.();
  announcer.textContent = '';   // a banner's sentence belongs to the page it was on
  root.replaceChildren();
  root.scrollTop = 0;
  current = r.page.mount(root, app, { args: path.match(r.path).slice(1), query: new URLSearchParams(query) }) || {};
  for (const a of document.querySelectorAll('[data-nav]')) {
    if (a.dataset.nav === r.nav) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  nameThePage();
  if (!first) root.focus({ preventScroll: true });
}

/* ---------- what a screen reader hears ---------- */

// The page area takes focus after each page change, so it is named after the page. The name points at the
// page's CURRENT h1 (not a copy of its text): a page that rebuilds itself in place (a cat that went away,
// a renamed cat) keeps the right name, because this is looked at again after every change inside the page.
function nameThePage() {
  const heading = root.querySelector('h1');
  if (!heading) { root.removeAttribute('aria-labelledby'); return; }
  heading.id ||= 'page-title';
  if (root.getAttribute('aria-labelledby') !== heading.id) root.setAttribute('aria-labelledby', heading.id);
}

// The banners on the Cats page (hidden for a while, stepped out, paused) are shown and hidden with the
// `hidden` attribute, and a live region that was not rendered when its text arrived is often not read.
// So their words are also put in a region that is always rendered, once, when a banner appears.
const announcer = h('div', { id: 'announce', class: 'sr', role: 'status', 'aria-live': 'polite' });
document.body.append(announcer);
const bannerShown = new WeakSet();
function bannerNews(records) {
  for (const rec of records) {
    const el = rec.target;
    if (rec.type !== 'attributes' || !el.matches?.('.banner')) continue;
    if (el.hidden) { if (bannerShown.delete(el)) announcer.textContent = ''; continue; }
    if (bannerShown.has(el)) continue;
    bannerShown.add(el);
    announcer.textContent = (el.firstElementChild ?? el).textContent.replace(/\s+/g, ' ').trim();
  }
}
new MutationObserver(records => { nameThePage(); bannerNews(records); })
  .observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });

/* ---------- start ---------- */

// Each answer is stored as it arrives, so news main sends after it (which
// the listeners below take) is never overwritten by an older answer.
let dropWired = false;   // the drop handler is added once, however often start() runs
async function start() {
  try {
    await Promise.all([
      api.getSettings().then(s => { state.settings = s; }),
      api.getCats().then(takeCats),
      api.displays().then(d => { state.displays = d; }),
    ]);
  } catch (err) {
    console.error(err);
    root.replaceChildren(startFailed(err));
    root.querySelector('button').focus();
    return;
  }
  started = true;
  addEventListener('hashchange', route);
  route();
  if (!dropWired) {
    dropWired = true;
    // A .deskycat dropped anywhere adds that cat. Any other file is ignored and never opened (and the window never
    // navigates to it, which is what a dropped file does by default).
    addEventListener('dragover', e => { e.preventDefault(); });
    addEventListener('drop', async e => {
      e.preventDefault();
      const file = [...(e.dataTransfer?.files || [])].find(isPackFile);
      if (!file) return;
      const r = await importFile(app, file);
      if (!r.ok) app.say(`Couldn't add that cat: ${r.message}`, 8000);
    });
  }
}

// Instead of a blank window when main doesn't answer at start.
function startFailed(err) {
  const retry = h('button', { type: 'button', class: 'btn', text: 'RETRY' });
  retry.addEventListener('click', () => { retry.disabled = true; start(); });
  return h('section', { class: 'page' },
    h('div', { class: 'box gone start-failed', role: 'alert' },
      h('h1', { class: 'lbl', text: "COULDN'T START" }),
      h('p', { text: "The window couldn't get your cats and settings from DesktopPet." }),
      h('code', { class: 'path', text: errorText(err) }),
      retry));
}

// Main asks for a page (the tray's photo item): go there, or start over when already on it. The preload
// also replays a request that arrived while this window was still loading.
api.onOpen?.(hash => {
  if (typeof hash !== 'string' || !/^#\/[a-z]+$/.test(hash)) return;
  if (location.hash === hash) current?.update?.('retake'); else location.hash = hash;
});
api.onChange(s => sync.heard(s));
api.onCats(setCats);
api.onStatus(s => {
  state.status = s || {};
  if (started && Object.values(state.status).some(x => x.screen > state.displays.length)) refreshDisplays();
  refresh('status');
});
addEventListener('focus', () => { if (started) refreshDisplays(); });

await start();
