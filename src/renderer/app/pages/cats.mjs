// The Cats page: a card per cat (live pixel avatar, name, what she's doing,
// show/hide), an "add a cat" card, a warning card for every cat folder that
// didn't load cleanly, and the look controls, as in the Pixel den mockup.
import { renderDesignPreview } from '../../looks/pixel.mjs';
import { isShown } from '../../logic/settings.mjs';
import { MAX_SHOWN } from '../../logic/catdef.mjs';
import { statusLine, canShow, catPatch } from '../status.mjs';
import { h, toggle, fitCanvas, designOf } from '../ui.mjs';
import { lookControls } from './settings.mjs';
import { sharedAwayStore, isOut, isStepped } from '../away.mjs';

const AVATAR_SCALE = 3;     // CSS pixels per art pixel
const BLOCKED = 'Six cats is the most at once — hide one first.';   // MAX_SHOWN is 6

export function mount(root, app) {
  const { state } = app;
  const cards = new Map();   // id -> card parts

  const count = h('span', { class: 'count' });
  const reload = h('button', { type: 'button', class: 'btn ghost small', text: 'RELOAD CATS' });
  reload.addEventListener('click', async () => {
    reload.disabled = true;
    await app.reloadCats();
    reload.disabled = false;
  });
  const photo = h('a', { href: '#/photo', class: 'btn ghost small', text: 'TAKE A PHOTO' });
  const resume = h('button', { type: 'button', class: 'btn small', text: 'RESUME', onclick: () => app.setSettings({ paused: false }) });
  const paused = h('div', { class: 'banner', hidden: true },
    h('span', {}, h('b', { text: 'PAUSED' }), ' Your cats are off the desktop until you resume.'), resume);
  // Out of the way ("hide for a while", counting down) or stepped out (a presentation or full-screen game).
  const comeBack = h('button', { type: 'button', class: 'btn small', text: 'BRING THEM BACK', onclick: () => app.api.comeBack?.()?.catch?.(console.error) });
  const hideText = h('span', {});
  const hiddenBanner = h('div', { class: 'banner away-banner', hidden: true }, hideText, comeBack);
  const anyway = h('button', { type: 'button', class: 'btn small', text: 'SHOW THEM ANYWAY', onclick: () => app.api.showAnyway?.()?.catch?.(console.error) });
  const steppedBanner = h('div', { class: 'banner present-banner', hidden: true },
    h('span', {}, h('b', { text: 'STEPPED OUT:' }), ' presentation or full-screen game'), anyway);
  const add = h('li', { class: 'card add-card' },
    h('a', { href: '#/add' }, h('span', { class: 'plus', 'aria-hidden': 'true' }), h('span', { text: 'ADD A CAT' })));
  const grid = h('ul', { class: 'cat-grid', 'aria-labelledby': 'cats-h' });
  const problemList = h('ul', { class: 'problems', 'aria-labelledby': 'problems-h' });
  const problems = h('section', { class: 'problem-section', hidden: true },
    h('h2', { class: 'lbl', id: 'problems-h', text: 'NEEDS A LOOK' }), problemList);
  const looks = lookControls(app, 'quick-', true);

  root.append(h('section', { class: 'page cats-page' },
    h('div', { class: 'page-head' }, h('h1', { class: 'lbl', id: 'cats-h', text: 'YOUR CATS' }), count, photo, reload),
    paused, hiddenBanner, steppedBanner, grid, problems,
    h('section', { class: 'quick' }, h('h2', { class: 'lbl', text: 'LOOK' }),
      h('div', { class: 'quick-row' }, looks.look.el, looks.size.el, looks.activity.el))));

  function makeCard(cat) {
    const canvas = h('canvas', { class: 'avatar', 'aria-hidden': 'true' });
    const name = h('a', { class: 'name', href: `#/cat/${cat.id}`, 'aria-describedby': `st-${cat.id}` });
    const status = h('span', { class: 'status', id: `st-${cat.id}` });
    const msg = h('p', { class: 'block-msg', role: 'status' });
    const card = { cat, canvas, name, status, msg, timer: 0, design: null, stillDrawn: null, offset: cards.size * 0.37 };
    card.sw = toggle('', on => flip(card, on));
    card.el = h('li', { class: 'card cat-card' },
      h('div', { class: 'stage' }, canvas),
      h('div', { class: 'foot' }, h('div', { class: 'who' }, name, status), card.sw),
      msg);
    fitCanvas(canvas, AVATAR_SCALE);
    return card;
  }

  // Turning a cat on when six are out is refused here; nothing is sent.
  function flip(card, on) {
    const id = card.cat.id;
    if (on && !canShow(state.settings, state.cats, id)) {
      card.sw.checked = false;
      card.msg.textContent = BLOCKED;
      card.sw.classList.remove('nope'); void card.sw.offsetWidth; card.sw.classList.add('nope');
      clearTimeout(card.timer);
      card.timer = setTimeout(() => { card.msg.textContent = ''; }, 6000);
      return;
    }
    card.msg.textContent = '';
    app.setSettings(catPatch(state.settings, id, { shown: on }));
  }

  // Cards for the current list, reusing the ones that are still there.
  function build() {
    const keep = new Set(state.cats.map(c => c.id));
    for (const [id, card] of cards) if (!keep.has(id)) { clearTimeout(card.timer); cards.delete(id); }
    const list = state.cats.map(cat => {
      const card = cards.get(cat.id) || makeCard(cat);
      card.cat = cat;
      card.name.textContent = cat.name;
      card.sw.setAttribute('aria-label', `Show ${cat.name} on the desktop`);
      cards.set(cat.id, card);
      return card.el;
    });
    const want = [...list, add];
    if (want.length !== grid.children.length || want.some((el, i) => grid.children[i] !== el)) grid.replaceChildren(...want);

    problemList.replaceChildren(...state.problems.map(problemCard));
    problems.hidden = !state.problems.length;
  }

  function problemCard(p) {
    const loaded = state.cats.some(c => c.id === p.id && c.dir === p.dir);
    const open = loaded && h('button', { type: 'button', class: 'btn ghost small', text: 'OPEN FOLDER' });
    if (open) open.addEventListener('click', () => app.api.openFolder(p.id).catch(err => { console.error(err); app.say("Couldn't open that folder."); }));
    return h('li', { class: 'card warn' },
      h('h3', {}, h('span', { class: 'badge', 'aria-hidden': 'true', text: '!' }),
        h('span', { text: loaded ? `${p.id}: some poses skipped` : `Couldn't load ${p.id}` })),
      h('code', { class: 'path', text: p.dir }),
      h('ul', { class: 'errs' }, (p.errors || []).map(e => h('li', { text: e }))),
      h('div', { class: 'warn-foot' }, h('span', { class: 'note', text: 'Fix the folder, then press RELOAD CATS.' }), open));
  }

  // Switches, the count, the pause banner and the look controls.
  function refresh() {
    const s = state.settings;
    let shown = 0;
    for (const card of cards.values()) {
      const on = isShown(s, card.cat.id);
      if (on) shown++;
      card.sw.checked = on;
      card.el.classList.toggle('off', !on);
      card.design = designOf(card.cat, s);
    }
    count.replaceChildren('SHOWN ', h('b', { text: `${Math.min(shown, MAX_SHOWN)}/${MAX_SHOWN}` }));
    paused.hidden = !s.paused;
    showAway();
    looks.refresh(s);
    refreshStatus();
  }

  const awayStore = sharedAwayStore(app.api);
  function showAway() {
    const a = awayStore.now, out = isOut(a);
    hiddenBanner.hidden = !out;
    steppedBanner.hidden = !isStepped(a);
    if (out) {
      const text = ` - ${a.backLabel || 'until you bring them back'}`;
      if (hideText.lastChild?.textContent !== text) hideText.replaceChildren(h('b', { text: 'OUT OF THE WAY' }), text);
    }
  }

  // What each cat is doing (main reports it about once a second). In a
  // narrow card "napping · screen 2" breaks before the dot, nowhere else.
  function refreshStatus() {
    const view = { settings: state.settings, cats: state.cats, status: state.status, screens: state.displays.length, away: awayStore.now };
    for (const card of cards.values()) {
      const line = statusLine(view, card.cat.id).replace(/ · screen (\d+)$/, ' ·\u00a0screen\u00a0$1');
      if (card.status.textContent !== line) card.status.textContent = line;
    }
  }

  // Cats out on the desktop breathe; hidden ones (and all of them while
  // paused) hold still: drawn once, then left alone until their design
  // changes, they move again, or the canvas is resized.
  let dpr = window.devicePixelRatio;
  function draw(t) {
    if (window.devicePixelRatio !== dpr) {
      dpr = window.devicePixelRatio;
      for (const c of cards.values()) { fitCanvas(c.canvas, AVATAR_SCALE); c.stillDrawn = null; }
    }
    const paused = state.settings.paused;
    for (const c of cards.values()) {
      if (paused || c.el.classList.contains('off')) {
        if (c.stillDrawn === c.design) continue;
        c.stillDrawn = c.design;
        renderDesignPreview(c.canvas, c.design, 'sit', c.offset);
      } else {
        c.stillDrawn = null;
        renderDesignPreview(c.canvas, c.design, 'sit', t + c.offset);
      }
    }
  }
  const onResize = () => { if (!document.hidden) draw(performance.now() / 1000); };

  build(); refresh();
  const stopAway = awayStore.subscribe(() => { showAway(); refreshStatus(); });
  const stop = app.animate(draw);
  addEventListener('resize', onResize);

  return {
    update(what) {
      if (what === 'status') { refreshStatus(); return; }
      if (what === 'cats') build();
      refresh();
      onResize();
    },
    unmount() {
      stop(); stopAway();
      removeEventListener('resize', onResize);
      for (const c of cards.values()) clearTimeout(c.timer);
    },
  };
}
