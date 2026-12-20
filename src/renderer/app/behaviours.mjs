// The Behaviours box on the Settings page: one data list, one box. A feature task flips its row's `ready` to true and
// writes its `hint`; nothing else on the Settings page changes. While no row is ready (P0) the box is not built at all.
import { h, toggle } from './ui.mjs';
import { FOCUS_MINUTES } from '../logic/settings.mjs';

export const BEHAVIOUR_SWITCHES = [
  { key: 'friendship', label: 'Cat friendships', hint: 'Cats who spend time together grow fond of each other: they play-fight, nap beside a sleeping friend, and each cat page shows who her friends are.', ready: true },
  { key: 'dayPresence', label: 'Day and presence', hint: 'Cats sleep more at night and stretch in the morning. They curl up when you have been away from the PC, and greet you when you come back.', ready: true },
  /* T9 bird */
  { key: 'birds', label: 'Bird visitors', hint: 'Now and then a small bird flies in and lands on a window top or the bottom of the screen. The cats freeze and creep towards it, but it always flies off before they can catch it.', ready: true },
  /* end T9 bird */
  /* S1 surprises */
  { key: 'surprises', label: 'Surprises', hint: 'Now and then something small happens on your desktop: a snow plough clears deep snow, a shooting star crosses the sky at night, Santa\'s sleigh flies by Dec 20-26 with one of the cats riding, and now and then a cat shares a fun cat fact. Rare, silent, and it never blocks a click. Turn it off to stop them all.', ready: true },
  /* end S1 surprises */
  { key: 'diary', label: 'Keep a diary', hint: 'Counts what each cat did today. Kept on this PC, deleted when you turn it off.', ready: true },
  { key: 'windowPlay', label: 'Window play', hint: 'A cat may lie in wait behind the side of a window and pounce when the pointer comes close, hop and shake when you drag her window, and bat a toy off a window top. Nothing moves or covers your windows.', ready: true },
  // The cat bed is stored as { on, x }: the row reads and writes `on` and keeps the placed x.
  { key: 'bed', label: 'Cat bed', hint: 'A round bed on the floor or a window top. Cats curl up in it for naps, two at a time. Place it from the tray (Look & feel) to choose the spot; switching it on puts it on the floor first.', ready: true,
    get: s => !!s.bed?.on, patch: (s, on) => ({ bed: { ...(s.bed || {}), on } }) },
];
// "Focus for..." third length (focus-companion flips ready).
export const FOCUS_FIELD = { key: 'focusMinutes', label: 'Focus length', hint: 'The third "Focus for..." length, in minutes.', ready: true, ...FOCUS_MINUTES };

export const readyRows = (rows = BEHAVIOUR_SWITCHES) => rows.filter(r => r.ready);
export const rowValue = (row, s) => (row.get ? row.get(s) : !!s[row.key]);
export const rowPatch = (row, s, on) => (row.patch ? row.patch(s, on) : { [row.key]: on });
export const boxVisible = (rows = BEHAVIOUR_SWITCHES, focus = FOCUS_FIELD) => readyRows(rows).length > 0 || !!focus.ready;

// Returns null when there is nothing to show, else { el, refresh(settings) }.
export function mountBehaviours(app, { rows = BEHAVIOUR_SWITCHES, focus = FOCUS_FIELD } = {}) {
  if (!boxVisible(rows, focus)) return null;
  const set = patch => app.setSettings(patch);
  const items = readyRows(rows).map(row => {
    const sw = toggle(row.label, on => set(rowPatch(row, app.state.settings, on)));
    return { row, sw, el: h('label', { class: 'switch-row' }, h('span', { class: 'txt' }, h('b', { text: row.label }), h('small', { text: row.hint })), sw) };
  });
  let number = null;
  if (focus.ready) {
    const input = h('input', { type: 'number', id: 'focus-minutes', class: 'num', min: focus.min, max: focus.max, step: 1 });
    input.addEventListener('change', () => { if (input.validity.valid && input.value !== '') set({ focusMinutes: Number(input.value) }); });
    number = { input, el: h('div', { class: 'field' }, h('label', { class: 'lbl', for: 'focus-minutes', text: focus.label.toUpperCase() }), input, h('p', { class: 'note', text: focus.hint })) };
  }
  const el = h('div', { class: 'box wide behaviours-box' },
    h('h2', { class: 'lbl', id: 'behaviours-h', text: 'BEHAVIOURS' }), ...items.map(i => i.el), number?.el);
  return {
    el,
    refresh(s) {
      for (const { row, sw } of items) sw.checked = rowValue(row, s);
      if (number && document.activeElement !== number.input) number.input.value = String(s.focusMinutes ?? focus.default);
    },
  };
}
