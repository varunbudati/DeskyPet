// The Add page's Pixel tab: describe the cat in words, fine-tune her with the
// pickers, watch the preview, and save. For a new cat ADD makes her folder;
// for a cat being changed (`target`) SAVE rewrites her design and name.
import { DEFAULT_PIXEL, PATTERNS, WHITES } from '../../logic/catdef.mjs';
import { describeToDesign, COATS, EYES, COLLARS } from '../../logic/describe.mjs';
import { PERSONALITIES, PERSONALITY_INFO, DEFAULT_PERSONALITY } from '../../logic/personality.mjs';
import { coatRow, withCoatRow, withCustomCoat, withPattern, forcedWhite, errorText } from '../catinfo.mjs';
import { COAT_PRESETS, applyPreset, presetDesign, surpriseDesign } from '../../logic/coats.mjs';
import { renderDesignPreview } from '../../looks/pixel.mjs';
import { h, segmented, swatches, toggle, posePlayer } from '../ui.mjs';

const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const EXAMPLES = ['orange tabby, white chest', 'black and white tuxedo', 'siamese with blue eyes'];
const WHITE_WORDS = { none: ['NONE', 'No white'], chest: ['CHEST', 'White chest'], socks: ['SOCKS', 'White socks'], chestSocks: ['CHEST + SOCKS', 'White chest and socks'] };
// Shown beside the one white choice the pattern allows; short enough for one line at the window's size.
const FORCED_HINT = { tuxedo: 'A tuxedo always has both.', tortie: 'A tortie has no white.', pointed: 'A pointed cat has dark points, no white.' };

// `name` is the Add page's name field. Returns { el, slot (where the name
// field goes), run(on) (play the preview or not), stop() }.
export function pixelTab(app, { target, name }) {
  const { state, api } = app;
  let design = { ...(target ? target.pixel : DEFAULT_PIXEL) };
  let personality = PERSONALITIES.includes(target?.traits?.personality) ? target.traits.personality : DEFAULT_PERSONALITY;

  /* ---------- describe ---------- */
  const desc = h('input', { type: 'text', class: 'in', id: 'cat-desc', autocomplete: 'off', placeholder: 'e.g. orange tabby, white chest, green eyes' });
  const make = h('button', { type: 'button', class: 'btn', text: 'MAKE' });
  const descMsg = h('p', { class: 'note', role: 'status' });
  const tries = h('p', { class: 'note tries' }, 'Try: ',
    EXAMPLES.flatMap((ex, i) => [i ? ' · ' : null, h('button', { type: 'button', class: 'linkish', text: ex, onclick: () => { desc.value = ex; runMake(); desc.focus(); } })]));
  make.addEventListener('click', runMake);
  desc.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); runMake(); } });
  desc.addEventListener('input', () => say(''));

  // What MAKE did takes the examples' line until the description changes,
  // so the page doesn't grow (and scroll) when it says something.
  function say(text) { descMsg.textContent = text; tries.hidden = !!text; }
  function runMake() {
    const text = desc.value.trim();
    if (!text) { say('Describe your cat first, or use the pickers below.'); desc.focus(); return; }
    const next = describeToDesign(text, design);
    const same = JSON.stringify(next) === JSON.stringify(design);
    design = next;
    changed();
    say(same ? 'No change. Try words like white chest, green eyes or red collar.' : 'Made. Fine-tune it below if anything is off.');
  }

  /* ---------- coat presets ---------- */
  // One click sets the whole coat (pattern, colours, white, eyes); the collar and
  // fur length stay as they are. Each button is a small drawing of that coat,
  // named for screen readers. Only for a new cat: a saved cat's hand-made design
  // isn't one mis-click from being replaced. UNDO takes back the last coat.
  const frame = h('canvas', { width: 64, height: 48 });
  // `before` is the design a preset replaced. Any other change (a pick, MAKE) forgets it, so UNDO never throws a hand edit away.
  let before = null, viaPreset = false;
  const forget = () => { before = null; undo.style.visibility = 'hidden'; };
  const give = (next, said) => { before = design; design = next; viaPreset = true; changed(); viaPreset = false; undo.style.visibility = 'visible'; presetMsg.textContent = said; };
  const presetBtns = COAT_PRESETS.map(p => {
    const canvas = h('canvas', { width: 38, height: 35, 'aria-hidden': 'true' });
    // The cat sits in the middle of the 64x48 frame: crop to her, one art pixel per CSS pixel.
    renderDesignPreview(frame, presetDesign(p), 'sit', 0);
    const c = canvas.getContext('2d');
    c.imageSmoothingEnabled = false;
    c.drawImage(frame, 13, 9, 38, 35, 0, 0, 38, 35);
    frame.getContext('2d').clearRect(0, 0, 64, 48);
    const b = h('button', { type: 'button', class: 'preset', 'aria-label': `${p.name} coat`, 'aria-pressed': 'false', title: p.name,
      onclick: () => give(applyPreset(design, p), `${p.name} coat set.`) }, canvas);
    return [p, b];
  });
  const surprise = h('button', { type: 'button', class: 'preset surprise', title: 'Surprise me: a random, believable coat', 'aria-label': 'Surprise me: a random coat',
    onclick: () => { const next = surpriseDesign(Math.random, design); give(next, `Surprise: ${describeCoat(next)}.`); } },
    h('span', { 'aria-hidden': 'true', text: '?' }), h('small', { 'aria-hidden': 'true', text: 'SURPRISE' }));
  const undo = h('button', { type: 'button', class: 'linkish undo', text: 'UNDO', 'aria-label': 'Undo the last coat', style: 'visibility:hidden',
    onclick: () => { if (!before) return; design = before; forget(); changed(); (presetBtns.find(([, b]) => b.getAttribute('aria-pressed') === 'true') ?? [null, surprise])[1].focus(); presetMsg.textContent = 'Coat change undone.'; } });
  const presetMsg = h('p', { class: 'sr', role: 'status' });
  const describeCoat = d => `${d.pattern} cat, ${d.white === 'none' ? 'no white' : d.white.replace('chestSocks', 'white chest and socks')}`;
  const presetRow = h('div', { class: 'presets', role: 'group', 'aria-label': 'Coat presets' }, [...presetBtns.map(([, b]) => b), surprise]);
  const matches = (p) => ['pattern', 'coat', 'light', 'patches', 'white', 'eyes'].every(k => (design[k] ?? null) === (p.design[k] ?? null));

  /* ---------- fine-tune ---------- */
  const set = patch => { design = { ...design, ...patch }; changed(); };
  const coat = swatches('coat', Object.entries(COATS).map(([k, r]) => [k, r.coat, `${cap(k)} coat`]), v => {
    design = Object.hasOwn(COATS, v) ? withCoatRow(design, v) : withCustomCoat(design, v);
    changed();
  }, { labelledBy: 'coat-h', custom: 'Any coat colour' });
  const pattern = segmented('pattern', PATTERNS.map(p => [p, p.toUpperCase(), cap(p)]),
    v => { design = withPattern(design, v); changed(); }, { labelledBy: 'pattern-h', cls: 'compact' });
  const white = segmented('white', WHITES.map(w => [w, ...WHITE_WORDS[w]]), v => set({ white: v }), { labelledBy: 'white-h', cls: 'compact' });
  const whiteHint = h('span', { class: 'hint', id: 'white-hint' });
  white.el.setAttribute('aria-describedby', 'white-hint');
  const stripes = toggle('Stripes', on => set({ stripes: on }));
  const stripesWrap = h('label', { class: 'inline-switch' }, h('span', { class: 'tl', text: 'STRIPES' }), stripes);
  const eyes = swatches('eyes', Object.entries(EYES).map(([k, c]) => [c, c, `${cap(k)} eyes`]), v => set({ eyes: v }),
    { labelledBy: 'eyes-h', custom: 'Any eye colour' });
  const collar = swatches('collar', Object.entries(COLLARS).map(([k, c]) => [c, c, `${cap(k)} collar`]), v => set({ collar: v }),
    { labelledBy: 'collar-h', none: 'No collar', custom: 'Any collar colour' });
  const fur = segmented('fur', [['short', 'SHORT', 'Short fur'], ['fluffy', 'FLUFFY', 'Fluffy fur']], v => set({ fur: v }),
    { labelledBy: 'fur-h', cls: 'compact' });
  // A compact select on the FINE-TUNE heading line (the Add page has no room for another row at 920x640: add-fits): the names only, her description for a screen reader and as a tooltip.
  const mood = h('select', { class: 'in', id: 'cat-personality', 'aria-labelledby': 'mood-h', 'aria-describedby': 'mood-info' },
    PERSONALITIES.map(k => h('option', { value: k, text: cap(k) })));
  const moodInfo = h('span', { class: 'sr', id: 'mood-info' });
  const showMood = () => { moodInfo.textContent = PERSONALITY_INFO[personality]; mood.title = PERSONALITY_INFO[personality]; };
  mood.value = personality;
  showMood();
  mood.addEventListener('change', () => { personality = mood.value; showMood(); });
  const row = (id, title, ...kids) => h('div', { class: 'tune-row' }, h('span', { class: 'tl', id, text: title }), h('div', { class: 'tc' }, ...kids));

  function changed() { if (!viaPreset && before) forget(); sync(); player.redraw(); }
  // The pickers show the design. A pattern that decides the white (tuxedo,
  // tortie, pointed) shows only that choice, with the reason beside it in
  // the same row: the row keeps its height, so the page doesn't grow a
  // scrollbar when the reason appears.
  function sync() {
    for (const [p, b] of presetBtns) b.setAttribute('aria-pressed', String(matches(p)));
    coat.set(coatRow(design) ?? design.coat);
    pattern.set(design.pattern);
    const forced = forcedWhite(design.pattern);
    white.set(forced ?? design.white);
    white.enable(!forced);
    white.el.classList.toggle('forced', !!forced);
    whiteHint.textContent = forced ? FORCED_HINT[design.pattern] : '';
    stripes.checked = design.stripes;
    stripesWrap.hidden = design.pattern === 'solid';
    eyes.set(design.eyes);
    collar.set(design.collar);
    fur.set(design.fur);
  }

  /* ---------- preview and save ---------- */
  const player = posePlayer(app, () => design, { label: 'Preview of your cat' });
  const saveBtn = h('button', { type: 'button', class: 'btn' }, target ? 'SAVE ' : 'ADD ', name.span('CAT', 'nm'));
  const saveErr = h('p', { class: 'err', role: 'alert' });
  saveBtn.addEventListener('click', save);
  const slot = h('div', { class: 'name-slot' });

  // One save at a time. Once main has made the cat, the page goes to her
  // page whatever happens next: ADD never comes back on for a cat that
  // exists, so a second click can't make her twice.
  let saving = false;
  async function save() {
    if (saving) return;
    const nm = name.value();
    if (!nm) { name.missing(); return; }
    saving = true;
    saveErr.textContent = '';
    saveBtn.disabled = true;
    let id;
    try {
      if (target) {
        app.setCats(await api.updateCat(target.id, { name: nm, pixel: design, traits: { personality } }));
        id = target.id;
      } else {
        ({ id } = await api.saveCat({ name: nm, pixel: design, traits: { personality } }));
      }
    } catch (err) {
      console.error(err);
      saveErr.textContent = `Couldn't save: ${errorText(err)}`;
      saveBtn.disabled = false;
      saving = false;
      return;
    }
    // Main sends the new list before it answers; ask for it if that got lost.
    if (!state.cats.some(c => c.id === id)) {
      try { app.setCats(await api.getCats()); }
      catch (err) { console.error(err); app.say("Saved. Couldn't refresh the cat list: press RELOAD CATS on the Cats page."); }
    }
    location.hash = `#/cat/${id}`;
  }

  const el = h('div', { class: 'panel designer', role: 'tabpanel', id: 'panel-pixel', 'aria-labelledby': 'tab-pixel' },
    h('div', { class: 'form-col' },
      slot,
      h('div', { class: 'field' },
        h('label', { class: 'lbl', for: 'cat-desc', text: 'DESCRIBE YOUR CAT' }),
        h('div', { class: 'in-row' }, desc, make), descMsg, tries),
      h('div', { class: 'field' },
        h('div', { class: 'lbl-row mood-row' }, h('h2', { class: 'lbl', text: 'FINE-TUNE' }),
          h('div', { class: 'mood-pick' }, h('label', { class: 'tl', id: 'mood-h', for: 'cat-personality', text: 'PERSONALITY' }), mood, moodInfo)),
        h('div', { class: 'box tune' },
          row('coat-h', 'COAT', coat.el),
          row('pattern-h', 'PATTERN', pattern.el),
          row('white-h', 'WHITE', white.el, whiteHint),
          row('eyes-h', 'EYES', eyes.el),
          row('collar-h', 'COLLAR', collar.el),
          row('fur-h', 'FUR', fur.el, stripesWrap)))),
    h('div', { class: target ? 'preview-col' : 'preview-col with-presets' },
      h('div', { class: 'box preview-box' }, h('h2', { class: 'lbl', text: 'PREVIEW' }), player.el),
      h('div', { class: 'actions' }, saveBtn, h('a', { class: 'btn ghost', href: target ? `#/cat/${target.id}` : '#/cats', text: 'CANCEL' })),
      saveErr,
      target ? null : h('div', { class: 'presets-box' },
        h('div', { class: 'lbl-row' }, h('h2', { class: 'lbl', text: 'START FROM A COAT' }), undo),
        presetRow, presetMsg)));

  sync();
  player.redraw();
  return { el, slot, run: player.run, stop: player.stop };
}
