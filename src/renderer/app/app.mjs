// The DesktopPet app window: a top bar, and the page the hash names
// (#/cats, #/cat/<id>, #/add, #/settings). A page is a module with
// mount(root, app, route) returning { update?(what), unmount?() };
// `what` is 'settings', 'cats', 'status' or 'displays'.
import * as catsPage from './pages/cats.mjs';
import * as catPage from './pages/cat.mjs';
import * as addPage from './pages/add.mjs';
import * as settingsPage from './pages/settings.mjs';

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
  // take whatever main saved.
  async setSettings(patch) {
    const s = state.settings;
    state.settings = { ...s, ...patch, cats: { ...s.cats, ...(patch.cats || {}) } };
    refresh('settings');
    try { state.settings = await api.setSettings(patch); }
    catch (err) { console.error(err); state.settings = s; app.say("Couldn't save that change."); }
    refresh('settings');
  },
  // Read the cat folders again. Resolves true when that worked.
  async reloadCats() {
    try { setCats(await api.reloadCats()); return true; }
    catch (err) { console.error(err); app.say("Couldn't reload the cats."); return false; }
  },
  // Take a cat list main just returned (after saving or removing a cat).
  setCats(list) { setCats(list); },
  // A short message at the bottom of the window.
  say(text) {
    toast.textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.textContent = ''; }, 4000);
  },
};

function setCats(list) {
  state.cats = list?.cats || [];
  state.problems = list?.problems || [];
  refresh('cats');
}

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
  { path: /^\/settings$/, page: settingsPage, nav: 'settings' },
];

let current = null, shownHash = '';
function refresh(what) { if (state.settings) current?.update?.(what); }

function route() {
  const [path, query = ''] = location.hash.slice(1).split('?');
  const r = ROUTES.find(x => x.path.test(path));
  if (!r) { location.replace('#/cats'); return; }
  if (location.hash === shownHash) return;
  const first = !shownHash;
  shownHash = location.hash;
  current?.unmount?.();
  root.replaceChildren();
  root.scrollTop = 0;
  current = r.page.mount(root, app, { args: path.match(r.path).slice(1), query: new URLSearchParams(query) }) || {};
  for (const a of document.querySelectorAll('[data-nav]')) {
    if (a.dataset.nav === r.nav) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  if (!first) root.focus({ preventScroll: true });
}

/* ---------- start ---------- */

api.onChange(s => { state.settings = s; refresh('settings'); });
api.onCats(setCats);
api.onStatus(s => {
  state.status = s || {};
  if (Object.values(state.status).some(x => x.screen > state.displays.length)) refreshDisplays();
  refresh('status');
});
addEventListener('focus', refreshDisplays);

const [settings, list, displays] = await Promise.all([api.getSettings(), api.getCats(), api.displays()]);
state.settings = settings;
state.cats = list.cats;
state.problems = list.problems;
state.displays = displays;
addEventListener('hashchange', route);
route();
