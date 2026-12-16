// Add a cat (#/add), two ways: a pixel cat made right here from a description
// and a few pickers (the Pixel tab, add-pixel.mjs), or a prompt that has an AI
// assistant turn your photos into a photo cat (the AI tab, add-ai.mjs).
// #/add?edit=<id> edits a user cat's pixel design; #/add?photos=<id> gets the
// prompt that adds photos to one. This module holds what both tabs share: the
// cat being changed, her name field and the tabs themselves.
import { h, gonePanel } from '../ui.mjs';
import { pixelTab } from './add-pixel.mjs';
import { aiTab } from './add-ai.mjs';
import { adoptSection } from './add-adopt.mjs';
import { importFile } from '../importpack.mjs';

export function mount(root, app, route) {
  const { state } = app;
  const q = route.query;
  const targetId = q.get('edit') || q.get('photos');
  const target = targetId ? state.cats.find(c => c.id === targetId) : null;
  if (targetId && !target) { root.append(gonePanel()); return {}; }
  if (target && target.source !== 'user') {
    root.append(gonePanel(`${target.name} is a starter cat: only the collar colour can change, on the cat's own page.`,
      [`#/cat/${target.id}`, 'BACK TO THE CAT'], 'STARTER CAT'));
    return {};
  }

  const name = nameField(target);
  const pixel = pixelTab(app, { target, name });
  const ai = aiTab(app, { target, name });
  const adopt = target ? null : adoptSection(app);   // a new cat can also start from a ready-made one (its own tab)

  /* ---------- tabs ---------- */
  const TABS = target
    ? [['pixel', 'PIXEL DESIGN', 'change how the pixel cat looks'], ['ai', 'PHOTOS WITH AI', 'add real photos of this cat']]
    : [['pixel', 'PIXEL CAT', 'made right here, in a minute'], ['ai', 'PHOTO CAT WITH AI', 'from your own photos'], ['adopt', 'READY-MADE CAT', 'adopt one to start from']];
  const panels = { pixel: pixel.el, ai: ai.el, ...(adopt && { adopt: adopt.el }) };
  const tabs = Object.fromEntries(TABS.map(([key, title, sub]) => [key, h('button', {
    type: 'button', role: 'tab', class: 'tab', id: `tab-${key}`, 'aria-controls': `panel-${key}`, onclick: () => show(key),
  }, h('b', { text: title }), h('small', { text: sub }))]));
  const tablist = h('div', { class: 'tabs', role: 'tablist', 'aria-label': target ? 'What to change' : 'How to make your cat' }, ...TABS.map(([key]) => tabs[key]));
  tablist.addEventListener('keydown', e => {
    const order = TABS.map(([key]) => key);
    const i = order.findIndex(k => tabs[k] === document.activeElement);
    if (i < 0) return;
    const j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: order.length - 1 }[e.key];
    if (j === undefined) return;
    e.preventDefault();
    const key = order[(j + order.length) % order.length];
    show(key);
    tabs[key].focus();
  });

  // A new cat's name field moves to whichever tab is open; a cat being
  // changed keeps hers in the Pixel tab (the AI tab names her instead).
  function show(key) {
    for (const k of Object.keys(panels)) {
      const on = k === key;
      tabs[k].setAttribute('aria-selected', String(on));
      tabs[k].tabIndex = on ? 0 : -1;
      panels[k].hidden = !on;
    }
    if (!target && key !== 'adopt') (key === 'pixel' ? pixel.slot : ai.slot).append(name.field);
    pixel.run(key === 'pixel');
    adopt?.run(key === 'adopt');
    if (key === 'ai') ai.opened();
  }

  if (target) pixel.slot.append(name.field);
  const title = target
    ? h('h1', { class: 'lbl' }, h('span', { class: 'nm', text: target.name }))
    : h('h1', { class: 'lbl', text: 'ADD A CAT' });
  // IMPORT A CAT FILE...: a .deskycat from someone else (or exported on another PC). Only for a new cat; a file can also
  // be dropped anywhere on the window (app.mjs). The file's bytes go to main, never its path.
  let importBox = null;
  if (!target) {
    const picker = h('input', { type: 'file', accept: '.deskycat', hidden: true, id: 'pack-file', tabindex: '-1' });
    const msg = h('p', { class: 'err', id: 'pack-err', role: 'alert' });
    const button = h('button', { type: 'button', class: 'btn ghost small', id: 'pack-btn', text: 'IMPORT A CAT FILE…', 'aria-describedby': 'pack-err',
      title: 'Add a cat from a .deskycat file (or drop one on this window). It is checked before anything is added.' });
    button.addEventListener('click', () => picker.click());
    picker.addEventListener('change', async () => {
      const file = picker.files[0];
      picker.value = '';
      if (!file) return;
      msg.textContent = '';
      button.disabled = true;
      const r = await importFile(app, file);
      button.disabled = false;
      if (!r.ok) msg.textContent = `Couldn't add that cat: ${r.message}`;
    });
    importBox = [button, picker, msg];
  }
  root.append(h('section', { class: 'page add-page' },
    h('div', { class: 'add-head' }, importBox ? h('div', { class: 'add-title' }, title, ...importBox) : title, tablist),
    pixel.el, ai.el, adopt?.el));

  name.changed();
  show(q.get('photos') ? 'ai' : 'pixel');

  let stopped = false;
  const stop = () => { if (!stopped) { stopped = true; pixel.stop(); ai.stop(); adopt?.stop(); } };
  return {
    // The cat being changed was removed (or her folder stopped loading):
    // nothing is left to change, so say so instead.
    update(what) {
      if (what !== 'cats' || !target || stopped || state.cats.some(c => c.id === target.id)) return;
      stop();
      root.replaceChildren(gonePanel());
    },
    unmount: stop,
  };
}

// The name: one field, shown in whichever tab is open for a new cat. span()
// makes a place that shows the name as typed (or `fallback` while it's empty).
function nameField(target) {
  const input = h('input', {
    type: 'text', class: 'in', id: 'cat-name', maxlength: '40', autocomplete: 'off', spellcheck: 'false',
    placeholder: 'e.g. Pumpkin', value: target?.name ?? '', 'aria-describedby': 'name-err',
  });
  const err = h('p', { class: 'err', id: 'name-err', role: 'alert' });
  const field = h('div', { class: 'field' }, h('label', { class: 'lbl', for: 'cat-name', text: 'NAME' }), input, err);
  const spans = [], listeners = [];
  const value = () => input.value.trim();
  function changed() {
    const v = value();
    for (const s of spans) s.textContent = v || s.dataset.fallback;
    if (v) { err.textContent = ''; input.removeAttribute('aria-invalid'); }
  }
  input.addEventListener('input', () => { changed(); for (const f of listeners) f(); });
  return {
    field, value, changed,
    span(fallback, cls) { const s = h('span', { class: cls }); s.dataset.fallback = fallback; spans.push(s); return s; },
    onInput(f) { listeners.push(f); },
    // Saving without a name.
    missing() {
      err.textContent = 'Give your cat a name first.';
      input.setAttribute('aria-invalid', 'true');
      input.focus();
    },
  };
}
