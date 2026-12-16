// Cat page: the PERSONALITY box. A user cat's is a six-way control that saves straight away; a starter cat's is shown
// read-only (her cat.json is part of the app). Mounted by cat.mjs; the pure side is logic/personality.mjs.
// mount({ app, cat, user }) -> { el, update(what), setCat(cat), destroy() }
import { PERSONALITIES, PERSONALITY_INFO, DEFAULT_PERSONALITY } from '../../logic/personality.mjs';
import { errorText } from '../catinfo.mjs';
import { h, segmented } from '../ui.mjs';

const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };

export function mount({ app, cat, user }) {
  let current = cat;
  const kind = () => (PERSONALITIES.includes(current.traits?.personality) ? current.traits.personality : DEFAULT_PERSONALITY);

  const note = h('p', { class: 'note', id: 'mood-note' });
  const err = h('p', { class: 'err', role: 'alert' });
  const seg = segmented('personality', PERSONALITIES.map(k => [k, k.toUpperCase(), `${cap(k)}: ${PERSONALITY_INFO[k]}`]), async v => {
    err.textContent = '';
    try { app.setCats(await app.api.updateCat(current.id, { traits: { personality: v } })); }
    catch (e) { console.error(e); err.textContent = `Couldn't save: ${errorText(e)}`; refresh(); }
  }, { labelledBy: 'mood-h', cls: 'compact' });
  const read = h('p', { class: 'mood-read', id: 'mood-read' });
  const el = h('section', { class: 'box mood-box', 'aria-labelledby': 'mood-h' },
    h('h2', { class: 'lbl', id: 'mood-h', text: 'PERSONALITY' }),
    user ? seg.el : read, note, err);
  if (user) seg.el.setAttribute('aria-describedby', 'mood-note');
  else read.setAttribute('aria-labelledby', 'mood-h');

  function refresh() {
    const k = kind();
    if (user) seg.set(k); else setText(read, k.toUpperCase());
    setText(note, user ? PERSONALITY_INFO[k] : `${PERSONALITY_INFO[k]} Starter cats keep theirs.`);
  }
  refresh();

  return {
    el,
    update() { refresh(); },
    setCat(next) { current = next; refresh(); },
    destroy() {},
  };
}
