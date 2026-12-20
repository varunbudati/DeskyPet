// Add a photo pose to a user cat, inside the app (#/cutout?cat=<id>): pick a
// photo, paint over the cat with a soft brush, let MAGIC EDGES snap the paint
// to the colour edges around it, watch the cut-out on a checkerboard, choose
// the behaviours, height and facing, and save. No model and no network: the
// maths is in logic/cutout.mjs, and main writes the files (cats:addPhotoPose).
// The AI route (docs/ADD_A_CAT.md) cuts out better; this one needs no assistant.
import { POSE_HEIGHT } from '../../logic/catdef.mjs';
import { POSE_STATES, SUGGESTED_HEIGHT, freePoseName, poseFile } from '../../logic/addpose.mjs';
import { newMask, stampLine, refineMask, trimMask, cutOut, imageSize, workPlan, penStep, penMove } from '../../logic/cutout.mjs';
import { photoUrl } from '../../logic/metrics.mjs';
import { errorText, poseTiles } from '../catinfo.mjs';
import { h, segmented, gonePanel } from '../ui.mjs';
import { isPackFile } from '../importpack.mjs';

const TOO_MANY = 'That picture has too many pixels (400 million at most). Shrink it first.';
const CANT_OPEN = "This picture can't be opened here. Save it as a JPG or PNG first.";
const WORK = 900;          // longest side of the picture the editor works on, in pixels
const STAGE = { w: 520, h: 360 };
const UNDO_DEPTH = 20;
const STATE_WORDS = { bat: 'bat toy', pet: 'petted', bellyroll: 'roll' };

export function mount(root, app, route) {
  const { state, api } = app;
  const id = route.query.get('cat');
  const target = id ? state.cats.find(c => c.id === id) : null;
  if (!target) { root.append(gonePanel()); return {}; }
  if (target.source !== 'user') {
    root.append(gonePanel(`${target.name} is a starter cat: her photos are part of the app.`, [`#/cat/${target.id}`, 'BACK TO THE CAT'], 'STARTER CAT'));
    return {};
  }
  let cat = target;

  /* ---------- editor state ---------- */
  let img = null;                 // { width, height, data }: the photo at working size
  let mask = null;                // Uint8Array, 0 cat-free .. 255 cat
  let lock = null;                // Uint8Array, 1 where she erased ("this is not cat")
  let undo = [];
  let erase = false, brush = 22, reach = 100, trim = 0;
  let cut = null;                 // { width, height, data } of the cut-out now, or null
  const cutCanvas = document.createElement('canvas');   // the cut-out at its own size (saved, and drawn in the ruler)
  let heightPx = SUGGESTED_HEIGHT.sit, heightTouched = false, facing = 0;
  const states = new Set(['sit']);
  let hover = null, kb = null, pen = false, focused = false, painting = null, raf = 0, tmr = 0, saving = false, destroyed = false;

  /* ---------- step 1: the photo and the paint ---------- */
  const pick = h('input', { type: 'file', id: 'cutout-file', accept: 'image/png,image/jpeg,image/webp', class: 'cut-file', tabindex: '-1', 'aria-label': 'Choose a photo of the cat' });
  const choose = h('button', { type: 'button', class: 'btn', text: 'CHOOSE A PHOTO…' });
  choose.addEventListener('click', () => pick.click());
  const drop = h('div', { class: 'cut-drop' },
    h('p', { class: 'cut-drop-big', text: 'Drop a photo of the cat here' }),
    h('p', { class: 'note', text: 'JPG, PNG or WebP. A phone photo in HEIC format: export it as JPG first.' }),
    choose, pick);
  const loadMsg = h('p', { class: 'err', role: 'alert' });

  const stage = h('canvas', { class: 'cut-stage', width: STAGE.w, height: STAGE.h, 'aria-label': 'The photo. Paint over the cat with the mouse, or press Space and use the arrow keys.', tabindex: '0' });
  const sctx = stage.getContext('2d');
  stage.dataset.pen = 'up';
  const work = document.createElement('canvas');   // the photo with the paint shown on it, at working size
  const tool = segmented('tool', [['paint', 'PAINT', 'Paint the cat'], ['erase', 'ERASE', 'Erase paint']], v => { erase = v === 'erase'; }, { label: 'Brush', cls: 'compact' });
  tool.set('paint');
  const range = (id, min, max, value, onInput) => {
    const el = h('input', { type: 'range', class: 'cut-range', id, min, max, value });
    el.addEventListener('input', () => onInput(+el.value));
    return el;
  };
  const brushIn = range('brush', 4, 80, brush, v => { brush = v; });
  const reachIn = range('reach', 10, 300, reach, v => { reach = v; });
  const snap = h('button', { type: 'button', class: 'btn small', text: 'MAGIC EDGES', title: 'Snap the paint to the colour edges around it' });
  const undoBtn = h('button', { type: 'button', class: 'btn ghost small', text: 'UNDO' });
  const clearBtn = h('button', { type: 'button', class: 'btn ghost small', text: 'CLEAR' });
  const other = h('button', { type: 'button', class: 'btn ghost small', text: 'OTHER PHOTO…' });
  other.addEventListener('click', () => pick.click());
  const snapMsg = h('p', { class: 'note', role: 'status' });
  const editor = h('div', { class: 'cut-editor', hidden: true },
    h('div', { class: 'cut-stage-wrap' }, stage),
    h('div', { class: 'cut-tools' },
      h('div', { class: 'cut-row' }, tool.el, h('label', { class: 'cut-rng' }, h('span', { class: 'tl', text: 'BRUSH' }), brushIn)),
      h('div', { class: 'cut-row' }, snap, h('label', { class: 'cut-rng', title: 'How far from the paint MAGIC EDGES may look for the cat\'s edge' }, h('span', { class: 'tl', text: 'REACH' }), reachIn), undoBtn, clearBtn, other)),
    snapMsg);
  const step1 = h('section', { class: 'box cut-box', 'aria-labelledby': 'cut-h' },
    h('h2', { class: 'lbl', id: 'cut-h', text: '1 · PAINT OVER THE CAT' }), drop, loadMsg, editor);

  /* ---------- step 2: preview, behaviours, size ---------- */
  const preview = h('canvas', { class: 'cut-preview', width: 300, height: 190, 'aria-label': 'The cut-out on a checkerboard' });
  const pctx = preview.getContext('2d');
  const trimIn = range('trim', 0, 3, 0, v => { trim = v; schedule(); });
  const previewBox = h('section', { class: 'box', 'aria-labelledby': 'prev-h' },
    h('h2', { class: 'lbl', id: 'prev-h', text: '2 · PREVIEW' }),
    h('div', { class: 'cut-checker' }, preview),
    h('label', { class: 'cut-rng' }, h('span', { class: 'tl', text: 'TRIM EDGE' }), trimIn));

  const chips = h('div', { class: 'cut-chips', role: 'group', 'aria-labelledby': 'for-h' });
  const chipInputs = new Map();
  for (const s of POSE_STATES) {
    const input = h('input', { type: 'checkbox', value: s, checked: states.has(s) });
    input.addEventListener('change', () => {
      if (input.checked) states.add(s); else states.delete(s);
      if (!heightTouched) { const first = POSE_STATES.find(x => states.has(x)); if (first) setHeight(SUGGESTED_HEIGHT[first], false); }
      sync();
    });
    chipInputs.set(s, input);
    chips.append(h('label', {}, input, h('span', { text: (STATE_WORDS[s] || s).toUpperCase() })));
  }
  const heightIn = range('pose-h', POSE_HEIGHT.min, 300, heightPx, v => setHeight(v, true));
  const heightOut = h('output', { class: 'cut-h-out', for: 'pose-h' });
  const facingSeg = segmented('facing', [['-1', 'LEFT', 'Faces left in the photo'], ['0', 'FRONT', 'Faces the camera'], ['1', 'RIGHT', 'Faces right in the photo']],
    v => { facing = +v; sync(); }, { labelledBy: 'face-h', cls: 'compact' });
  facingSeg.set('0');
  const ruler = h('canvas', { class: 'cut-ruler', width: 300, height: 170, 'aria-label': 'This pose next to her other poses, to the same scale' });
  const rctx = ruler.getContext('2d');
  const saveBtn = h('button', { type: 'button', class: 'btn', text: 'SAVE POSE', disabled: true });
  const saveErr = h('p', { class: 'err', role: 'alert' });
  const saveNote = h('p', { class: 'note', role: 'status' });
  const settings = h('section', { class: 'box', 'aria-labelledby': 'for-h' },
    h('h2', { class: 'lbl', id: 'for-h', text: '3 · WHAT IS IT FOR' }), chips,
    h('div', { class: 'field' }, h('h3', { class: 'sub', id: 'face-h', text: 'WHICH WAY DOES SHE FACE IN THE PHOTO' }), facingSeg.el),
    h('div', { class: 'field' }, h('div', { class: 'sub-row' }, h('h3', { class: 'sub', text: 'HEIGHT ON SCREEN' }), heightOut), heightIn, ruler),
    h('div', { class: 'actions' }, saveBtn, h('a', { class: 'btn ghost', href: `#/cat/${cat.id}`, text: 'CANCEL' })), saveNote, saveErr);

  const honest = h('p', { class: 'note cut-honest', text: 'Cut by hand with no AI: rough on whiskers and fluff. For the best cut-outs, use PHOTOS WITH AI on the cat\'s page.' });
  root.append(h('section', { class: 'page cutout-page' },
    h('div', { class: 'add-head' }, h('h1', { class: 'lbl' }, 'ADD A PHOTO POSE · ', h('span', { class: 'nm', text: cat.name }))),
    h('div', { class: 'cut-cols' }, h('div', { class: 'cut-left' }, step1, honest), h('div', { class: 'cut-right' }, previewBox, settings))));

  /* ---------- loading a photo ---------- */
  async function load(file) {
    try { await open(file); } finally { root.dispatchEvent(new CustomEvent('cutout-loaded')); }   // the checks wait for this, not for a timer
  }
  let loadSeq = 0;   // the newest call wins: a photo chosen later is the one shown, whichever decodes last
  async function open(file) {
    loadMsg.textContent = '';
    if (!file) return;   // nothing chosen: a photo still decoding is left alone
    const mine = ++loadSeq;
    if (file.size > 60 * 1024 * 1024) { loadMsg.textContent = 'That file is too big (60 MB at most).'; return; }
    let bmp;
    // The size comes from the first megabyte of the file, before anything is decoded: a picture past the limit is refused, and a big
    // one is asked for at the working size (resizeWidth/resizeHeight). Chromium may still decode the whole picture first and scale it
    // afterwards (not measured), so a 200 MP photo can briefly cost its full RGBA size (about 800 MB); the 400 MP refusal is what bounds
    // it. A header this cannot read (another format, the size marker further in) keeps the plain decode below.
    let plan = null;
    try { const head = new Uint8Array(await file.slice(0, 1 << 20).arrayBuffer()); const size = imageSize(head); plan = size && workPlan(size.width, size.height, { work: WORK }); } catch { plan = null; }
    if (destroyed || mine !== loadSeq) return;
    if (plan && !plan.ok) { loadMsg.textContent = plan.why === 'size' ? CANT_OPEN : TOO_MANY; return; }
    // A picture this window cannot decode (a HEIC phone photo renamed .jpg, a broken file) is told so, and the page stays as it was.
    try { bmp = await createImageBitmap(file, plan?.resize ? { resizeWidth: plan.w, resizeHeight: plan.h, resizeQuality: 'medium' } : undefined); } catch { bmp = null; }
    // The size asked for is the size that came back, or the picture is decoded again whole: a browser that resizes before it turns
    // the picture (EXIF orientation), or a header that lied, would otherwise give a squeezed picture.
    if (bmp && plan?.resize && (bmp.width !== plan.w || bmp.height !== plan.h) && !(destroyed || mine !== loadSeq)) {
      bmp.close?.();
      try { bmp = await createImageBitmap(file); } catch { bmp = null; }
    }
    if (destroyed || mine !== loadSeq) { bmp?.close?.(); return; }
    if (!bmp || !(bmp.width > 0 && bmp.height > 0)) { bmp?.close?.(); loadMsg.textContent = CANT_OPEN; return; }
    const k = Math.min(1, WORK / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k)), hh = Math.max(1, Math.round(bmp.height * k));
    work.width = w; work.height = hh;
    const wc = work.getContext('2d', { willReadFrequently: true });
    wc.clearRect(0, 0, w, hh);
    wc.drawImage(bmp, 0, 0, w, hh);
    bmp.close?.();
    const d = wc.getImageData(0, 0, w, hh);
    img = { width: w, height: hh, data: d.data };
    mask = newMask(w, hh); lock = newMask(w, hh); undo = [];
    kb = { x: Math.floor(w / 2), y: Math.floor(hh / 2) }; setPen(false);
    const f = Math.min(STAGE.w / w, STAGE.h / hh);
    stage.width = Math.round(w * f); stage.height = Math.round(hh * f);
    stage.dataset.work = `${w}x${hh}`;   // the working size, for the checks
    drop.hidden = true; editor.hidden = false;
    snapMsg.textContent = 'Scribble over the cat, ERASE on what is not the cat, then press MAGIC EDGES.';
    schedule();
  }
  pick.addEventListener('change', () => { load(pick.files?.[0]); pick.value = ''; });
  for (const ev of ['dragover', 'dragenter']) step1.addEventListener(ev, e => { e.preventDefault(); });
  step1.addEventListener('drop', e => {
    e.preventDefault();
    const files = [...(e.dataTransfer?.files || [])];
    if (files.some(isPackFile)) return;   // a cat file is the window's to import (app.mjs), once; this page must not call it a bad photo
    load(files[0]);
  });

  /* ---------- painting ---------- */
  const toImg = e => {
    const r = stage.getBoundingClientRect();
    return [(e.clientX - r.left) * img.width / r.width, (e.clientY - r.top) * img.height / r.height];
  };
  const pushUndo = () => { undo.push([Uint8Array.from(mask), Uint8Array.from(lock)]); if (undo.length > UNDO_DEPTH) undo.shift(); };
  stage.addEventListener('pointerdown', e => {
    if (!img || e.button > 0) return;
    e.preventDefault();
    try { stage.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer */ }
    setPen(false);
    pushUndo();
    const [x, y] = toImg(e);
    kb = { x, y };
    painting = { x, y };
    stampLine(mask, img.width, img.height, x, y, x, y, brush, { erase, lock });
    snapMsg.textContent = '';
    schedule();
  });
  stage.addEventListener('pointermove', e => {
    if (!img) return;
    const [x, y] = toImg(e);
    hover = { x, y };
    if (painting) kb = { x, y };
    if (painting) { stampLine(mask, img.width, img.height, painting.x, painting.y, x, y, brush, { erase, lock }); painting = { x, y }; }
    schedule();
  });
  const end = () => { painting = null; };
  /* ---------- painting with the keys: Space lowers or lifts the pen, arrows move it, Shift moves it further, Esc lifts it ---------- */
  function setPen(down, say = false) {
    if (pen === down && !say) return;
    pen = down;
    stage.dataset.pen = down ? 'down' : 'up';
    if (say) snapMsg.textContent = down ? 'Pen down. Arrow keys paint.' : 'Pen up.';
  }
  stage.addEventListener('keydown', e => {
    if (!img || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (e.repeat) return;
      if (!kb) kb = { x: Math.floor(img.width / 2), y: Math.floor(img.height / 2) };
      painting = null;
      if (pen) setPen(false, true);
      else {
        setPen(true, true);
        pushUndo();   // one lowered pen is one undo step, like one pointer stroke
        stampLine(mask, img.width, img.height, kb.x, kb.y, kb.x, kb.y, brush, { erase, lock });
      }
      hover = { ...kb }; schedule();
      return;
    }
    if (e.key === 'Escape') {
      if (!pen) return;   // nothing to lift: Esc goes on to the page
      e.preventDefault(); e.stopPropagation();
      setPen(false, true); schedule();
      return;
    }
    if (!kb) kb = { x: Math.floor(img.width / 2), y: Math.floor(img.height / 2) };
    const to = penMove(kb, e.key, { width: img.width, height: img.height, step: penStep(brush), coarse: e.shiftKey });
    if (!to) return;
    e.preventDefault();
    if (pen) stampLine(mask, img.width, img.height, kb.x, kb.y, to.x, to.y, brush, { erase, lock });
    kb = to; hover = { ...to };
    schedule();
  });
  stage.addEventListener('focus', () => { focused = true; if (img && kb) { hover = { ...kb }; schedule(); } });
  stage.addEventListener('blur', () => { focused = false; if (pen) setPen(false, true); hover = null; schedule(); });
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  stage.addEventListener('pointerleave', () => { hover = focused && kb ? { ...kb } : null; schedule(); });
  undoBtn.addEventListener('click', () => { if (undo.length) { [mask, lock] = undo.pop(); schedule(); } });
  clearBtn.addEventListener('click', () => { if (mask) { pushUndo(); mask.fill(0); lock.fill(0); snapMsg.textContent = ''; schedule(); } });
  snap.addEventListener('click', () => {
    if (!img || !mask.some(v => v >= 128)) { snapMsg.textContent = 'Paint over the cat first.'; return; }
    pushUndo();
    mask = refineMask(img, mask, { reach, lock });
    snapMsg.textContent = 'Snapped to the edges. UNDO if it went wrong; paint or erase to fix a spot.';
    schedule();
  });

  /* ---------- drawing (once a frame at most) ---------- */
  // The next frame, or 80 ms on if the window is not painting frames (a hidden one).
  function schedule() {
    if (raf || destroyed) return;
    const go = () => { cancelAnimationFrame(raf); clearTimeout(tmr); raf = 0; tmr = 0; if (!destroyed) draw(); };
    raf = requestAnimationFrame(go);
    tmr = setTimeout(go, 80);
  }
  const GOLD = [255, 209, 102];
  function drawStage() {
    const { width: w, height: hh, data } = img;
    const out = new ImageData(w, hh), o = out.data;
    for (let i = 0; i < w * hh; i++) {
      const a = mask[i] / 255, p = 4 * i;
      // cat: the photo with a faint gold wash; the rest: dimmed and cooled
      for (let c = 0; c < 3; c++) o[p + c] = data[p + c] * (a * (1 - 0.18) + (1 - a) * 0.38) + GOLD[c] * 0.18 * a + (1 - a) * (c === 2 ? 40 : 14);
      o[p + 3] = 255;
    }
    work.getContext('2d').putImageData(out, 0, 0);
    sctx.imageSmoothingEnabled = true;
    sctx.drawImage(work, 0, 0, stage.width, stage.height);
    if (hover) {
      sctx.beginPath();
      sctx.arc(hover.x * stage.width / w, hover.y * stage.height / hh, brush * stage.width / w, 0, Math.PI * 2);
      sctx.lineWidth = 2; sctx.strokeStyle = erase ? '#ff8f6b' : '#ffd166'; sctx.stroke();
    }
  }
  function drawCut() {
    cut = img && mask ? cutOut(img, trim ? trimMask(mask, img.width, img.height, trim) : mask) : null;
    pctx.clearRect(0, 0, preview.width, preview.height);
    if (!cut) {
      pctx.fillStyle = '#b9b3d8'; pctx.font = '13px "Cascadia Mono", Consolas, monospace'; pctx.textAlign = 'center';
      pctx.fillText('Nothing cut out yet', preview.width / 2, preview.height / 2);
      cutCanvas.width = cutCanvas.height = 0;
      return;
    }
    cutCanvas.width = cut.width; cutCanvas.height = cut.height;
    cutCanvas.getContext('2d').putImageData(new ImageData(cut.data, cut.width, cut.height), 0, 0);
    const f = Math.min(preview.width / cut.width, preview.height / cut.height, 1.5) * 0.94;
    const dw = cut.width * f, dh = cut.height * f;
    pctx.imageSmoothingEnabled = true;
    pctx.drawImage(cutCanvas, (preview.width - dw) / 2, (preview.height - dh) / 2, dw, dh);
  }
  // The new pose next to her others, to one scale: a height of 100 is 100 px tall
  // here as on her desktop at size M (shrunk as a whole when something is taller than the box).
  const others = new Map();   // file url -> HTMLImageElement
  function otherImages() {
    if (!cat.photos) return [];
    const seen = new Set(), list = [];
    for (const t of poseTiles(cat.photos)) {
      if (t.borrows || seen.has(t.file)) continue;
      seen.add(t.file);
      const pose = Object.values(cat.photos.poses).find(p => p.file === t.file);
      if (!pose) continue;
      const url = photoUrl(cat, t.file);
      let im = others.get(url);
      if (!im) { im = new Image(); im.decoding = 'async'; im.addEventListener('load', schedule); im.src = url; others.set(url, im); }
      list.push({ im, h: pose.h, label: t.label });
      if (list.length === 4) break;
    }
    return list;
  }
  function drawRuler() {
    const W = ruler.width, H = ruler.height, base = H - 18;
    rctx.clearRect(0, 0, W, H);
    const olist = otherImages();
    const tallest = Math.max(heightPx, ...olist.map(o => o.h));
    const k = Math.min(1, (base - 6) / tallest);
    rctx.fillStyle = '#15132a'; rctx.fillRect(0, 0, W, H);
    rctx.font = '10px "Cascadia Mono", Consolas, monospace'; rctx.textAlign = 'left';
    for (let v = 0; v * k < base - 4; v += 25) {
      const y = base - v * k;
      rctx.fillStyle = v % 50 === 0 ? '#4a4578' : '#2b2847';
      rctx.fillRect(0, y, W, 1);
      if (v % 50 === 0 && v) { rctx.fillStyle = '#8c86b3'; rctx.fillText(String(v), 3, y - 2); }
    }
    rctx.fillStyle = '#4a4578'; rctx.fillRect(0, base, W, 2);
    let x = 28;
    const place = (src, hh, label, gold) => {
      const ar = src && src.width ? (src.naturalWidth || src.width) / (src.naturalHeight || src.height) : 1;
      const dh = hh * k, dw = Math.min(dh * ar, 90);
      if (src && (src.complete !== false) && (src.naturalWidth || src.width)) rctx.drawImage(src, x, base - dh, dw, dh);
      else { rctx.strokeStyle = '#4a4578'; rctx.strokeRect(x + 0.5, base - dh + 0.5, dw - 1, dh - 1); }
      if (gold) { rctx.strokeStyle = '#ffd166'; rctx.lineWidth = 1; rctx.setLineDash([3, 3]); rctx.strokeRect(x - 1.5, base - dh - 1.5, dw + 3, dh + 3); rctx.setLineDash([]); }
      rctx.fillStyle = gold ? '#ffd166' : '#b9b3d8';
      rctx.fillText(label, x, H - 5);
      x += dw + 14;
    };
    for (const o of olist) if (x < W - 40) place(o.im, o.h, o.label, false);
    place(cut ? cutCanvas : null, heightPx, 'NEW', true);
  }
  function draw() {
    if (img && mask) drawStage();
    drawCut();
    drawRuler();
    undoBtn.disabled = !undo.length;
    sync();
  }

  /* ---------- the form ---------- */
  function setHeight(v, touched) {
    heightPx = Math.min(300, Math.max(POSE_HEIGHT.min, Math.round(v)));
    if (touched) heightTouched = true;
    heightIn.value = String(heightPx);
    heightOut.textContent = `${heightPx} px`;
    schedule();
  }
  function sync() {
    const first = POSE_STATES.find(s => states.has(s));
    const name = first ? freePoseName(cat.photos?.poses, first) : null;
    saveBtn.disabled = saving || !cut || !name;
    saveNote.textContent = !name ? 'Pick at least one behaviour.' : cut ? `Saves as ${poseFile(name)}` : '';
  }
  heightOut.textContent = `${heightPx} px`;

  /* ---------- save ---------- */
  saveBtn.addEventListener('click', async () => {
    if (saving || !cut) return;
    const first = POSE_STATES.find(s => states.has(s));
    if (!first) return;
    saving = true; saveErr.textContent = ''; saveBtn.disabled = true;
    try {
      const blob = await new Promise((res, rej) => cutCanvas.toBlob(b => (b ? res(b) : rej(new Error('could not make the picture'))), 'image/png'));
      const png = new Uint8Array(await blob.arrayBuffer());
      const name = freePoseName(cat.photos?.poses, first);
      const r = await api.addPhotoPose(cat.id, { name, png, height: heightPx, facing, states: POSE_STATES.filter(s => states.has(s)) });
      if (!r || !r.ok) throw new Error(r?.why || 'could not save the pose');   // main's cats:changed has already refreshed the cat list
      app.say(`Added a photo pose to ${cat.name}.`);
      location.hash = `#/cat/${cat.id}`;
    } catch (err) {
      console.error(err);
      saveErr.textContent = `Couldn't save: ${errorText(err)}`;
      saving = false; sync();
    }
  });

  setHeight(heightPx, false);
  draw();
  return {
    update(what) {
      if (what !== 'cats' || destroyed) return;
      const now = state.cats.find(c => c.id === target.id);
      if (!now) { destroyed = true; root.replaceChildren(gonePanel()); return; }
      cat = now; schedule();
    },
    unmount() { destroyed = true; setPen(false); cancelAnimationFrame(raf); clearTimeout(tmr); },
  };
}
