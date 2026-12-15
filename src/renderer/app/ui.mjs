// Small DOM helpers shared by the app's pages. Text only ever goes in as
// text (textContent or text nodes), never as HTML, so a cat called
// `<b>"Tom" & Jerry</b>` shows exactly that.
import { LW, LH, renderDesignPreview } from '../looks/pixel.mjs';

const PROPS = new Set(['checked', 'value', 'hidden', 'disabled', 'type', 'name', 'href', 'id', 'title', 'role']);

// h('a', { class, text, onclick, href, 'aria-label': … }, ...children)
// Strings among the children become text nodes.
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (PROPS.has(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter(c => c != null && c !== false));
  return el;
}

// A row of radio buttons drawn as one chunky control. `options` are
// [value, visible text, spoken label?]; the group is named by `label` or by
// the element `labelledBy`. Returns { el, set(value), fill(options), enable(on) }.
export function segmented(name, options, onPick, { label, labelledBy, cls = '' } = {}) {
  const el = h('div', { class: `seg ${cls}`.trim(), role: 'radiogroup', 'aria-label': label, 'aria-labelledby': labelledBy });
  const fill = list => el.replaceChildren(...list.map(([value, text, spoken]) => {
    const input = h('input', { type: 'radio', name, value: String(value), 'aria-label': spoken });
    input.addEventListener('change', () => { if (input.checked) onPick(input.value); });
    return h('label', {}, input, h('span', { text }));
  }));
  fill(options);
  const set = value => { for (const i of el.querySelectorAll('input')) i.checked = i.value === String(value); };
  const enable = on => { for (const i of el.querySelectorAll('input')) i.disabled = !on; };
  return { el, set, fill, enable };
}

// Colour swatches as radio buttons. `options` are [value, colour, spoken
// name]. `none` adds a "no colour" swatch (picked as null) and `custom` a
// colour input for any other colour. onPick(value, done): `done` is false
// while a custom colour is still being dragged. set(value) shows the swatch
// for a value; a colour no swatch has lights up the custom input.
export function swatches(name, options, onPick, { label, labelledBy, none, custom } = {}) {
  const el = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': label, 'aria-labelledby': labelledBy });
  const radios = [];
  const add = (value, colour, spoken, cls) => {
    const input = h('input', { type: 'radio', name, value, 'aria-label': spoken });
    const chip = h('span', { class: cls ? `chip ${cls}` : 'chip' });
    if (colour) chip.style.background = colour;   // CSSOM, which the page's CSP allows
    input.addEventListener('change', () => { if (input.checked) onPick(cls === 'none' ? null : value, true); });
    radios.push(input);
    el.append(h('label', { class: 'sw', title: spoken }, input, chip));
  };
  for (const [value, colour, spoken] of options) add(value, colour, spoken);
  if (none) add('', null, none, 'none');
  let picker = null;
  if (custom) {
    picker = h('input', { type: 'color', class: 'pick', 'aria-label': custom });
    picker.addEventListener('input', () => onPick(picker.value, false));
    picker.addEventListener('change', () => onPick(picker.value, true));
    el.append(h('label', { class: 'sw custom', title: custom }, picker, h('span', { class: 'tag', 'aria-hidden': 'true', text: '+' })));
  }
  const set = value => {
    let hit = false;
    for (const r of radios) { r.checked = value == null ? r.value === '' : r.value === value; hit ||= r.checked; }
    if (!picker) return;
    const own = !hit && value != null;
    picker.classList.toggle('on', own);
    if (own && /^#[0-9a-f]{6}$/i.test(value) && picker.value !== value.toLowerCase()) picker.value = value;
  };
  return { el, set };
}

// An on/off switch (a checkbox the screen reader calls a switch).
export function toggle(label, onFlip) {
  const input = h('input', { type: 'checkbox', role: 'switch', class: 'switch', 'aria-label': label });
  input.addEventListener('change', () => onFlip(input.checked, input));
  return input;
}

// Size a pixel-cat canvas so each art pixel covers whole device pixels at
// roughly `scale` CSS pixels: crisp at any display scaling.
export function fitCanvas(canvas, scale) {
  const dpr = window.devicePixelRatio || 1;
  const s = Math.max(1, Math.round(scale * dpr));
  if (canvas.width !== LW * s) { canvas.width = LW * s; canvas.height = LH * s; }
  canvas.style.width = `${LW * s / dpr}px`;
  canvas.style.height = `${LH * s / dpr}px`;
}

// A stage that plays a pixel design's poses in turn (sit, walk, sleep, roll),
// with a button per pose: pressing one holds that pose, pressing it again
// goes back to playing them all. design() gives what to draw. run(false)
// pauses it (say while its tab is hidden): a paused player isn't drawn on a
// resize either, and catches up when it runs again. The caller stops it when
// its page goes. Returns { el, redraw(), run(on), stop() }.
export const PREVIEW_POSES = [['sit', 'SIT'], ['walk', 'WALK'], ['sleep', 'SLEEP'], ['bellyroll', 'ROLL']];
const POSE_SECONDS = 2.5;

export function posePlayer(app, design, { scale = 4, label = 'Preview', accessory = null } = {}) {
  const canvas = h('canvas', { class: 'avatar', role: 'img', 'aria-label': label });
  const start = performance.now() / 1000;
  let hold = null, lit = -1, dpr = window.devicePixelRatio;
  const buttons = PREVIEW_POSES.map(([pose, text]) => h('button', {
    type: 'button', class: 'pose-btn', text, 'aria-pressed': 'false',
    onclick: () => { hold = hold === pose ? null : pose; lit = -1; redraw(); },
  }));
  const el = h('div', { class: 'player' },
    h('div', { class: 'stage big' }, canvas),
    h('div', { class: 'pose-row', role: 'group', 'aria-label': 'Preview pose' }, buttons));
  fitCanvas(canvas, scale);

  function draw(t) {
    if (window.devicePixelRatio !== dpr) { dpr = window.devicePixelRatio; fitCanvas(canvas, scale); }
    const i = hold ? PREVIEW_POSES.findIndex(([p]) => p === hold) : Math.floor(Math.max(0, t - start) / POSE_SECONDS) % PREVIEW_POSES.length;
    if (i !== lit) {
      lit = i;
      buttons.forEach((b, j) => { b.classList.toggle('now', j === i); b.setAttribute('aria-pressed', String(hold === PREVIEW_POSES[j][0])); });
    }
    renderDesignPreview(canvas, design(), PREVIEW_POSES[i][0], t, accessory?.());
  }
  const redraw = () => draw(performance.now() / 1000);
  let off = null;
  const run = on => {
    if (on && !off) off = app.animate(draw, 8);
    else if (!on && off) { off(); off = null; }
  };
  // A resize (a move to a screen with other scaling) only matters to a
  // player that is running and can be seen.
  const onResize = () => { if (off && !document.hidden) redraw(); };
  run(true);
  addEventListener('resize', onResize);
  return { el, redraw, run, stop() { run(false); removeEventListener('resize', onResize); } };
}

// The panel for a cat id that isn't loaded (removed, or a stale link).
export function gonePanel(text = "That cat isn't here any more.", back = ['#/cats', 'BACK TO CATS'], title = 'NOT HERE') {
  return h('section', { class: 'page' },
    h('div', { class: 'box gone' },
      h('h1', { class: 'lbl', text: title }),
      h('p', { text }),
      h('a', { class: 'btn ghost', href: back[0], text: back[1] })));
}

// A pixel cat's design with the collar colour the settings give her, if any.
// The same cat and collar give the same object, so a caller can tell by
// identity that nothing changed (and the renderer's style cache hits).
const withCollar = new WeakMap();   // cat.pixel -> { collar, design }
export function designOf(cat, settings) {
  const collar = settings?.cats?.[cat.id]?.collar;
  if (!collar) return cat.pixel;
  const hit = withCollar.get(cat.pixel);
  if (hit?.collar === collar) return hit.design;
  const design = { ...cat.pixel, collar };
  withCollar.set(cat.pixel, { collar, design });
  return design;
}
