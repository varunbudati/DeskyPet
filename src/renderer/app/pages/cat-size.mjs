// HER SIZE: one cat's own size on the desktop, from 0.7x to 1.3x of the Size the whole family has
// (Settings and the tray). The factor is kept in her settings entry (1 is not stored) and goes
// through the same settings change as every other row on her page. Ticks mark 70, 85, 100, 115, 130%.
import { CAT_SIZE, SIZE_TICKS, catSize } from '../../logic/settings.mjs';
import { sizePatch } from '../status.mjs';
import { h } from '../ui.mjs';

const pct = k => `${Math.round(k * 100)}%`;

// app: the app object (state, setSettings); id: her id. Returns { el, refresh() }.
export function sizeRow(app, id) {
  const { state } = app;
  const listId = `size-ticks-${id}`.replace(/[^a-z0-9-]/gi, '-');
  const value = h('output', { class: 'size-val', for: 'cat-size' });
  const range = h('input', {
    type: 'range', id: 'cat-size', class: 'size-range', min: String(CAT_SIZE.min), max: String(CAT_SIZE.max), step: String(CAT_SIZE.step),
    list: listId, 'aria-labelledby': 'size-h',
  });
  const ticks = h('datalist', { id: listId }, SIZE_TICKS.map(k => h('option', { value: String(k) })));
  const show = k => { value.textContent = pct(k); range.setAttribute('aria-valuetext', `${Math.round(k * 100)} percent`); };
  // While dragging only the number moves; the change is saved when the thumb is let go (or a key is pressed).
  range.addEventListener('input', () => show(Number(range.value)));
  range.addEventListener('change', () => app.setSettings(sizePatch(state.settings, id, Number(range.value))));
  const el = h('div', { class: 'collar-field size-field', title: 'Her own size, on top of the Size in Settings. 100% is normal.' },
    h('div', { class: 'sub-row' }, h('h3', { class: 'sub', id: 'size-h', text: 'HER SIZE' }), value),
    h('div', { class: 'size-line' }, h('span', { class: 'size-end', 'aria-hidden': 'true', text: '70%' }), range, ticks, h('span', { class: 'size-end', 'aria-hidden': 'true', text: '130%' })));
  function refresh() {
    const k = catSize(state.settings, id);
    if (document.activeElement !== range || Number(range.value) === k) range.value = String(k);   // a thumb being dragged is left alone
    show(document.activeElement === range ? Number(range.value) : k);
  }
  refresh();
  return { el, refresh };
}
