// The Add page's "Adopt a ready-made cat" section: a row of cats that ship
// with the app, each with an editable name and an ADOPT button. Adopting copies
// the cat into the user's own cats (main validates it like any new cat), then
// the page goes to her own page, where she is an ordinary user cat.
import { renderDesignPreview } from '../../looks/pixel.mjs';
import { errorText } from '../catinfo.mjs';
import { h, fitCanvas } from '../ui.mjs';
import { adoptNote } from '../status.mjs';

const POSES = ['sit', 'walk'];   // each ready-made cat sits, then walks, so the row feels alive
const SECONDS = 2.5;

// Returns { el, run(on), stop() }. The section is hidden until the list arrives
// (and stays hidden if main has none), so a failure never leaves an empty box.
export function adoptSection(app) {
  const { api, state } = app;
  const list = h('ul', { class: 'adopt-row' });
  const empty = h('p', { class: 'note', hidden: true, text: "The ready-made cats couldn't be loaded." });
  const el = h('div', { class: 'panel adopt-box', role: 'tabpanel', id: 'panel-adopt', 'aria-labelledby': 'tab-adopt' },
    h('p', { class: 'adopt-intro', text: 'Not your cat? Adopt a ready-made one to start from. She becomes your own cat: rename her, or change her look any time.' }),
    list,
    empty);
  const cards = [];
  const start = performance.now() / 1000;
  let off = null, stopped = false, busy = false;

  function draw(t) {
    const pose = POSES[Math.floor(Math.max(0, t - start) / SECONDS) % POSES.length];
    for (const c of cards) renderDesignPreview(c.canvas, c.cat.pixel, pose, t);
  }
  let shown = false;   // the tab is open
  const run = on => {
    shown = on;
    if (on && !off && cards.length) off = app.animate(draw, 8);
    else if (!on && off) { off(); off = null; }
  };

  function card(cat) {
    const canvas = h('canvas', { class: 'avatar', role: 'img', 'aria-label': `${cat.name}, ready-made cat` });
    fitCanvas(canvas, 3);
    const id = `adopt-name-${cat.id}`;
    const input = h('input', { type: 'text', class: 'in', id, maxlength: '40', autocomplete: 'off', spellcheck: 'false', value: cat.name, 'aria-label': `Name for ${cat.name}` });
    const err = h('p', { class: 'err', role: 'alert' });
    const said = h('p', { class: 'adopt-said', role: 'status' });
    const btn = h('button', { type: 'button', class: 'btn small', text: 'ADOPT' });
    const adopt = async () => {
      if (busy) return;
      const nm = input.value.trim();
      if (!nm) { err.textContent = 'Give her a name first.'; input.setAttribute('aria-invalid', 'true'); input.focus(); return; }
      err.textContent = ''; input.removeAttribute('aria-invalid');
      busy = true; btn.disabled = true;
      const note = adoptNote({ settings: state.settings, cats: state.cats });   // before: main hides a new cat past the sixth
      let newId;
      try {
        ({ id: newId } = await api.adoptCat(cat.id, nm));
        if (typeof newId !== 'string') throw new Error('not allowed');
      } catch (e) {
        console.error(e);
        err.textContent = `Couldn't adopt: ${errorText(e)}`;
        busy = false; btn.disabled = false;
        return;
      }
      if (!state.cats.some(c => c.id === newId)) {
        try { app.setCats(await api.getCats()); } catch (e) { console.error(e); }
      }
      if (note) {   // adopted but hidden: say so, and let her go to her page when ready
        said.replaceChildren(`${nm} is adopted. ${note} `, h('a', { href: `#/cat/${newId}`, text: 'Open her page' }));
        input.disabled = true; btn.hidden = true; busy = false;
        return;
      }
      location.hash = `#/cat/${newId}`;
    };
    btn.addEventListener('click', adopt);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); adopt(); } });
    input.addEventListener('input', () => { err.textContent = ''; input.removeAttribute('aria-invalid'); });
    cards.push({ canvas, cat });
    return h('li', { class: 'adopt-card', 'data-stock': cat.id },
      h('div', { class: 'stage' }, canvas),
      h('div', { class: 'adopt-info' }, h('p', { class: 'adopt-blurb', text: cat.blurb }), input, btn, err, said));
  }

  (async () => {
    let stock;
    try { stock = await api.getStockCats(); } catch (e) { console.error(e); stock = []; }
    if (stopped) return;
    if (!Array.isArray(stock) || !stock.length) { empty.hidden = false; return; }
    list.replaceChildren(...stock.map(card));
    if (shown) run(true);
  })();

  return { el, run, stop() { stopped = true; run(false); } };
}
