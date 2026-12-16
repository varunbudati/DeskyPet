// Cat page: the "Today" box, a few friendly lines about what she got up to and a 7-day strip of her naps. Read from main
// (the diary lives on this computer only: counts, no times or places); refreshed now and then while the page is open.
// mount({ app, cat, user }) -> null | { el, update(what), setCat(cat), destroy() }
// Accessibility: the box is a labelled section; no live region (the lines change slowly and a 20 s refresh must not chatter);
// each bar has a text label (day and minutes asleep) for screen readers, the bars themselves are decoration.
import { h } from '../ui.mjs';
import { todayLines, emptyLine, weekStrip, hasAnyHistory } from '../../logic/diarytext.mjs';

const REFRESH_MS = 20000;

export function mount({ app, cat } = {}) {
  if (!app || !cat || !app.api?.getDiary) return null;   // no diary on offer (an older main): no box
  const { state, api } = app;
  let current = cat;
  const lines = h('ul', { class: 'diary-lines' });
  const strip = h('ol', { class: 'diary-strip', 'aria-label': 'Naps over the last 7 days' });
  const off = h('p', { class: 'note', id: 'diary-off' });
  const stripBox = h('div', { class: 'diary-week' }, h('h3', { class: 'sub', id: 'diary-week-h', text: 'NAPS, LAST 7 DAYS' }), strip);
  const box = h('section', { class: 'box diary-box', 'aria-labelledby': 'diary-h' },
    h('h2', { class: 'lbl', id: 'diary-h', text: 'TODAY' }),
    h('div', { class: 'diary-body' }, h('div', { class: 'diary-today' }, lines, off), stripBox));
  let data = null, fetchedAt = 0, alive = true, busy = false;

  function draw() {
    lines.replaceChildren(); strip.replaceChildren();
    const switchOn = state.settings?.diary !== false;
    const on = switchOn && data?.enabled !== false;
    stripBox.hidden = !on;
    off.hidden = on;
    lines.hidden = !on;
    if (!on) {
      off.textContent = 'The diary is off. Turn on “Keep a diary” in Settings to see what she gets up to.';
      return;
    }
    off.textContent = '';
    if (!data) return;
    const nameOf = id => state.cats.find(c => c.id === id)?.name ?? id;
    const out = todayLines(data.days?.[data.today]?.[current.id], nameOf);
    const list = out.length ? out : [emptyLine(current.name, hasAnyHistory(data.days, current.id, data.today))];
    lines.append(...list.map(t => h('li', { class: out.length ? '' : 'none', text: t })));
    strip.append(...weekStrip(data.days, current.id, data.today).map((d, i, all) =>
      h('li', { class: `day${i === all.length - 1 ? ' today' : ''}`, title: d.label },
        h('span', { class: 'bar', style: `--n:${d.blocks}`, 'aria-hidden': 'true' }),
        h('span', { class: 'dl', 'aria-hidden': 'true', text: d.letter }),
        h('span', { class: 'diary-sr', text: d.label }))));
  }

  async function fetchNow() {
    if (busy) return;
    busy = true;
    try { data = await api.getDiary(); fetchedAt = Date.now(); } catch (err) { console.error(err); }
    busy = false;
    if (alive) draw();
  }

  draw();
  fetchNow();
  return {
    el: box,
    update(what) {
      if (what === 'status') { if (Date.now() - fetchedAt > REFRESH_MS) fetchNow(); return; }
      // the switch flipped (here or from the tray): ask main again, it has cleared or started afresh
      if (what === 'settings') { if ((state.settings?.diary !== false) !== (data?.enabled !== false)) fetchNow(); else draw(); }
    },
    setCat(c) { current = c; draw(); },
    destroy() { alive = false; box.remove(); },
  };
}
