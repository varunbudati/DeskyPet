// Add a cat (#/add), two ways: a pixel cat made right here from a description
// and a few pickers, or a prompt that has an AI assistant turn your photos
// into a photo cat. #/add?edit=<id> edits a user cat's pixel design;
// #/add?photos=<id> gets the prompt that adds photos to one.
import { DEFAULT_PIXEL, PATTERNS, WHITES } from '../../logic/catdef.mjs';
import { describeToDesign, COATS, EYES, COLLARS } from '../../logic/describe.mjs';
import { coatRow, withCoatRow, withCustomCoat, withPattern, forcedWhite, reloadNews, errorText } from '../catinfo.mjs';
import { h, segmented, swatches, toggle, posePlayer, gonePanel } from '../ui.mjs';

const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const EXAMPLES = ['orange tabby, white chest', 'black and white tuxedo', 'siamese with blue eyes'];
const WHITE_WORDS = { none: ['NONE', 'No white'], chest: ['CHEST', 'White chest'], socks: ['SOCKS', 'White socks'], chestSocks: ['CHEST + SOCKS', 'White chest and socks'] };
const FORCED_HINT = { tuxedo: 'A tuxedo always has a white chest and socks.', tortie: 'A tortie has no white.' };
const PRIVACY = [
  "The cut-outs are made on your PC. The assistant does look at your photos to choose poses, so they're seen by whichever AI service you use.",
  'No AI? A photo cat can also start as a pixel cat and get photos later.',
];

export function mount(root, app, route) {
  const { state, api } = app;
  const q = route.query;
  const targetId = q.get('edit') || q.get('photos');
  const target = targetId ? state.cats.find(c => c.id === targetId) : null;
  if (targetId && !target) { root.append(gonePanel()); return {}; }
  if (target && target.source !== 'user') {
    root.append(gonePanel(`${target.name} is a starter cat: only the collar colour can change, on the cat's own page.`,
      [`#/cat/${target.id}`, 'BACK TO THE CAT'], 'STARTER CAT'));
    return {};
  }

  let design = { ...(target ? target.pixel : DEFAULT_PIXEL) };

  /* ---------- the name (one field, shown in whichever tab is open for a new cat) ---------- */
  const nameInput = h('input', {
    type: 'text', class: 'in', id: 'cat-name', maxlength: '40', autocomplete: 'off', spellcheck: 'false',
    placeholder: 'e.g. Pumpkin', value: target?.name ?? '', 'aria-describedby': 'name-err',
  });
  const nameErr = h('p', { class: 'err', id: 'name-err', role: 'alert' });
  const nameField = h('div', { class: 'field' }, h('label', { class: 'lbl', for: 'cat-name', text: 'NAME' }), nameInput, nameErr);
  const nameSpans = [];   // every place that shows the name as typed
  const nameSpan = (fallback, cls) => { const s = h('span', { class: cls }); s.dataset.fallback = fallback; nameSpans.push(s); return s; };

  /* ---------- Pixel tab ---------- */
  const desc = h('input', { type: 'text', class: 'in', id: 'cat-desc', autocomplete: 'off', placeholder: 'e.g. orange tabby, white chest, green eyes' });
  const make = h('button', { type: 'button', class: 'btn', text: 'MAKE' });
  const descMsg = h('p', { class: 'note', role: 'status' });
  const tries = h('p', { class: 'note tries' }, 'Try: ',
    EXAMPLES.flatMap((ex, i) => [i ? ' · ' : null, h('button', { type: 'button', class: 'linkish', text: ex, onclick: () => { desc.value = ex; runMake(); } })]));
  make.addEventListener('click', runMake);
  desc.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); runMake(); } });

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
  const row = (id, title, ...kids) => h('div', { class: 'tune-row' }, h('span', { class: 'tl', id, text: title }), h('div', { class: 'tc' }, ...kids));

  const player = posePlayer(app, () => design, { label: 'Preview of your cat' });
  const saveBtn = h('button', { type: 'button', class: 'btn' }, target ? 'SAVE ' : 'ADD ', nameSpan('CAT', 'nm'));
  const saveErr = h('p', { class: 'err', role: 'alert' });
  saveBtn.addEventListener('click', save);
  const nameSlotPixel = h('div', { class: 'name-slot' });

  const pixelPanel = h('div', { class: 'panel designer', role: 'tabpanel', id: 'panel-pixel', 'aria-labelledby': 'tab-pixel' },
    h('div', { class: 'form-col' },
      nameSlotPixel,
      h('div', { class: 'field' },
        h('label', { class: 'lbl', for: 'cat-desc', text: 'DESCRIBE YOUR CAT' }),
        h('div', { class: 'in-row' }, desc, make), descMsg, tries),
      h('div', { class: 'field' },
        h('h2', { class: 'lbl', text: 'FINE-TUNE' }),
        h('div', { class: 'box tune' },
          row('coat-h', 'COAT', coat.el),
          row('pattern-h', 'PATTERN', pattern.el),
          row('white-h', 'WHITE', white.el, whiteHint),
          row('eyes-h', 'EYES', eyes.el),
          row('collar-h', 'COLLAR', collar.el),
          row('fur-h', 'FUR', fur.el, stripesWrap)))),
    h('div', { class: 'preview-col' },
      h('div', { class: 'box preview-box' }, h('h2', { class: 'lbl', text: 'PREVIEW' }), player.el),
      h('div', { class: 'actions' }, saveBtn, h('a', { class: 'btn ghost', href: target ? `#/cat/${target.id}` : '#/cats', text: 'CANCEL' })),
      saveErr));

  function runMake() {
    const text = desc.value.trim();
    if (!text) { descMsg.textContent = 'Describe your cat first, or use the pickers below.'; desc.focus(); return; }
    const next = describeToDesign(text, design);
    const same = JSON.stringify(next) === JSON.stringify(design);
    design = next;
    changed();
    descMsg.textContent = same
      ? "That's what the preview already shows. Add words like white chest, green eyes or red collar, or use the pickers."
      : 'Made. Fine-tune it below if anything is off.';
  }

  function changed() { sync(); player.redraw(); }
  function sync() {
    coat.set(coatRow(design) ?? design.coat);
    pattern.set(design.pattern);
    const forced = forcedWhite(design.pattern);
    white.set(forced ?? design.white);
    white.enable(!forced);
    whiteHint.textContent = forced ? FORCED_HINT[design.pattern] : '';
    stripes.checked = design.stripes;
    stripesWrap.hidden = design.pattern === 'solid';
    eyes.set(design.eyes);
    collar.set(design.collar);
    fur.set(design.fur);
  }

  async function save() {
    const name = nameInput.value.trim();
    if (!name) {
      nameErr.textContent = 'Give your cat a name first.';
      nameInput.setAttribute('aria-invalid', 'true');
      nameInput.focus();
      return;
    }
    saveErr.textContent = '';
    saveBtn.disabled = true;
    try {
      let id;
      if (target) {
        app.setCats(await api.updateCat(target.id, { name, pixel: design }));
        id = target.id;
      } else {
        ({ id } = await api.saveCat({ name, pixel: design }));
        if (!state.cats.some(c => c.id === id)) app.setCats(await api.getCats());
      }
      location.hash = `#/cat/${id}`;
    } catch (err) {
      console.error(err);
      saveErr.textContent = `Couldn't save: ${errorText(err)}`;
      saveBtn.disabled = false;
    }
  }

  /* ---------- Photos-with-AI tab ---------- */
  let folderPath = null, promptText = '', expected = target?.id ?? null, seq = 0, timer = 0;
  const pick = h('button', { type: 'button', class: 'btn ghost small', text: 'PICK FOLDER…' });
  const folder = h('code', { class: 'path dim', text: 'No folder picked yet' });
  const promptBox = h('pre', { class: 'prompt waiting', 'aria-label': 'The prompt' });
  const copy = h('button', { type: 'button', class: 'btn', text: 'COPY PROMPT', disabled: true });
  const copyMsg = h('p', { class: 'note copy-msg', role: 'status' });
  const reload = h('button', { type: 'button', class: 'btn ghost small', text: 'RELOAD CATS' });
  const news = h('p', { class: 'news', role: 'status' });
  const nameSlotAi = h('div', { class: 'name-slot' });
  const step = (n, ...kids) => h('li', { class: 'step' },
    h('span', { class: 'num', 'aria-hidden': 'true', text: String(n) }), h('div', { class: 'step-body' }, ...kids));

  const aiPanel = h('div', { class: 'panel ai', role: 'tabpanel', id: 'panel-ai', 'aria-labelledby': 'tab-ai' },
    h('div', { class: 'box ai-box' },
      target ? h('p', { class: 'for-cat' }, 'Adding photos for ', h('b', { text: target.name }), ". They go in the cat's own folder.") : nameSlotAi,
      h('ol', { class: 'steps' },
        step(1, h('p', { text: 'Put 10–40 photos of your cat in a folder: the whole cat in frame, different poses. Short videos of walking or rolling are a bonus.' }),
          h('div', { class: 'row' }, pick, folder)),
        step(2, h('div', { class: 'step-head' }, h('p', { text: 'Open an AI coding assistant (e.g. Claude Code) and paste this prompt:' }), copy),
          promptBox, copyMsg),
        step(3, target
          ? h('p', {}, "When the assistant says it's done, press RELOAD CATS and the photos show up on ", h('span', { text: target.name }), "'s page.")
          : h('p', {}, "When the assistant says it's done, press RELOAD CATS and ", nameSpan('your cat'), ' shows up under YOUR CATS.'),
        h('div', { class: 'row' }, reload), news)),
      PRIVACY.map(t => h('p', { class: 'note privacy', text: t }))));

  pick.addEventListener('click', async () => {
    pick.disabled = true;
    try {
      const p = await api.pickFolder();
      if (p) { folderPath = p; folder.textContent = p; folder.classList.remove('dim'); await makePrompt(); }
    } catch (err) { console.error(err); app.say("Couldn't open the folder picker."); }
    finally { pick.disabled = false; }
  });

  async function makePrompt() {
    clearTimeout(timer);
    const name = target ? target.name : nameInput.value.trim();
    const mine = ++seq;
    copyMsg.textContent = '';
    if (!name || !folderPath) {
      promptText = '';
      copy.disabled = true;
      promptBox.classList.add('waiting');
      promptBox.textContent = !name
        ? 'Give your cat a name above and pick the folder in step 1: the prompt appears here.'
        : 'Pick the folder in step 1: the prompt appears here.';
      return;
    }
    try {
      const r = await api.buildPrompt(target ? { name, photosDir: folderPath, id: target.id } : { name, photosDir: folderPath });
      if (mine !== seq) return;
      promptText = r.text;
      promptBox.textContent = r.text;
      promptBox.classList.remove('waiting');
      copy.disabled = false;
      if (!target) expected = String(r.catDir).split(/[\\/]/).pop();
    } catch (err) {
      if (mine !== seq) return;
      console.error(err);
      promptText = '';
      copy.disabled = true;
      promptBox.textContent = `Couldn't make the prompt: ${errorText(err)}`;
    }
  }

  copy.addEventListener('click', async () => {
    if (!promptText) return;
    try {
      await navigator.clipboard.writeText(promptText);
      copyMsg.textContent = 'Copied. Paste it into your AI assistant.';
    } catch (err) {
      console.error(err);
      const r = document.createRange();
      r.selectNodeContents(promptBox);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      copyMsg.textContent = 'Press Ctrl+C to copy the selected prompt.';
    }
  });

  reload.addEventListener('click', async () => {
    reload.disabled = true;
    news.replaceChildren();
    const before = state.cats;
    const ok = await app.reloadCats();
    reload.disabled = false;
    if (!ok) return;
    const n = reloadNews({ before, after: state.cats, problems: state.problems, target: expected, name: target?.name ?? (nameInput.value.trim() || undefined) });
    news.className = `news ${n.kind}`;
    news.replaceChildren(n.text);
    if (n.kind === 'new' || n.kind === 'photos' || n.kind === 'updated') news.append(' ', h('a', { href: `#/cat/${n.id}`, text: "OPEN THE CAT'S PAGE" }));
    if (n.kind === 'problem') news.append(' ', h('a', { href: '#/cats', text: 'SEE YOUR CATS' }));
  });

  /* ---------- the name, as typed ---------- */
  function nameChanged() {
    const name = nameInput.value.trim();
    for (const s of nameSpans) s.textContent = name || s.dataset.fallback;
    if (name) { nameErr.textContent = ''; nameInput.removeAttribute('aria-invalid'); }
  }
  nameInput.addEventListener('input', () => {
    nameChanged();
    if (!target && folderPath) { clearTimeout(timer); timer = setTimeout(makePrompt, 250); }
  });

  /* ---------- tabs ---------- */
  const TABS = target
    ? [['pixel', 'PIXEL DESIGN', 'change how the pixel cat looks'], ['ai', 'PHOTOS WITH AI', 'add real photos of this cat']]
    : [['pixel', 'PIXEL CAT', 'made right here, in a minute'], ['ai', 'PHOTO CAT WITH AI', 'from your own photos']];
  const panels = { pixel: pixelPanel, ai: aiPanel };
  const tabs = Object.fromEntries(TABS.map(([key, title, sub]) => [key, h('button', {
    type: 'button', role: 'tab', class: 'tab', id: `tab-${key}`, 'aria-controls': `panel-${key}`, onclick: () => show(key),
  }, h('b', { text: title }), h('small', { text: sub }))]));
  const tablist = h('div', { class: 'tabs', role: 'tablist', 'aria-label': target ? 'What to change' : 'How to make your cat' }, tabs.pixel, tabs.ai);
  tablist.addEventListener('keydown', e => {
    const order = ['pixel', 'ai'];
    const i = order.findIndex(k => tabs[k] === document.activeElement);
    if (i < 0) return;
    const j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: order.length - 1 }[e.key];
    if (j === undefined) return;
    e.preventDefault();
    const key = order[(j + order.length) % order.length];
    show(key);
    tabs[key].focus();
  });

  function show(key) {
    for (const k of Object.keys(panels)) {
      const on = k === key;
      tabs[k].setAttribute('aria-selected', String(on));
      tabs[k].tabIndex = on ? 0 : -1;
      panels[k].hidden = !on;
    }
    if (!target) (key === 'pixel' ? nameSlotPixel : nameSlotAi).append(nameField);
    player.run(key === 'pixel');
    if (key === 'ai') makePrompt();
  }

  if (target) nameSlotPixel.append(nameField);
  const title = target
    ? h('h1', { class: 'lbl' }, h('span', { class: 'nm', text: target.name }))
    : h('h1', { class: 'lbl', text: 'ADD A CAT' });
  root.append(h('section', { class: 'page add-page' },
    h('div', { class: 'add-head' }, title, tablist),
    pixelPanel, aiPanel));

  nameChanged();
  sync();
  show(q.get('photos') ? 'ai' : 'pixel');
  player.redraw();

  return {
    unmount() { player.stop(); clearTimeout(timer); seq++; },
  };
}
