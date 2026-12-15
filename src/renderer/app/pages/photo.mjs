// The Photo page: "Take a photo of the cats". The cats are drawn from their
// own state (see ../booth.mjs); the desktop is never captured. Backdrop, shape
// and the little DesktopPet mark can be changed after the shot; Save writes a
// PNG through a save dialog, Copy puts the picture on the clipboard.
import { h, segmented, toggle } from '../ui.mjs';
import { capture, compose, opaque, release } from '../booth.mjs';
import { PRESETS, BACKDROP_LABELS, BACKDROPS, EMPTY_TEXT, normalizePreset, normalizeBackdrop } from '../../logic/booth.mjs';

const toBytes = canvas => new Promise((res, rej) => canvas.toBlob(b => (b ? b.arrayBuffer().then(x => res(new Uint8Array(x))) : rej(new Error('no picture'))), 'image/png'));

export function mount(root, app) {
  const api = app.api;
  const opts = { backdrop: 'studio', shape: 'wide', mark: true };
  let shot = null, canvas = null, alive = true, busy = 0;

  const view = h('canvas', { class: 'photo-view', role: 'img', 'aria-label': 'Your cats, as they are right now' });
  const empty = h('p', { class: 'photo-empty', text: EMPTY_TEXT, hidden: true, role: 'status' });
  const note = h('p', { class: 'note photo-note', role: 'status' });
  const backdrop = segmented('photo-backdrop', BACKDROPS.map(b => [b, BACKDROP_LABELS[b]]), v => { opts.backdrop = normalizeBackdrop(v); draw(); }, { labelledBy: 'photo-backdrop-h', cls: 'list' });
  const shape = segmented('photo-shape', Object.values(PRESETS).map(p => [p.id, p.label, `${p.label.toLowerCase()}, ${p.width} by ${p.height}`]), v => { opts.shape = normalizePreset(v); draw(); }, { labelledBy: 'photo-shape-h' });
  const mark = toggle('DesktopPet mark in the corner', on => { opts.mark = on; draw(); });
  mark.checked = true;
  const again = h('button', { type: 'button', class: 'btn ghost small', text: 'TAKE A NEW PHOTO', onclick: () => take() });
  const save = h('button', { type: 'button', class: 'btn', text: 'SAVE…', disabled: true, onclick: () => send('savePhoto', 'Saved.') });
  const copy = h('button', { type: 'button', class: 'btn ghost', text: 'COPY', disabled: true, onclick: () => send('copyPhoto', 'Copied. Paste it anywhere.', true) });
  const msg = h('p', { class: 'note photo-msg', role: 'status', 'aria-live': 'polite' });

  root.append(h('section', { class: 'page photo-page' },
    h('div', { class: 'page-head' }, h('h1', { class: 'lbl', id: 'photo-h', text: 'PHOTO OF THE CATS' }), again),
    h('div', { class: 'photo-grid' },
      h('div', { class: 'box photo-stage' }, view, empty, note),
      h('div', { class: 'box photo-controls' },
        h('div', { class: 'field' }, h('h2', { class: 'lbl', id: 'photo-backdrop-h', text: 'BACKDROP' }), backdrop.el),
        h('div', { class: 'field' }, h('h2', { class: 'lbl', id: 'photo-shape-h', text: 'SHAPE' }), shape.el),
        h('label', { class: 'switch-row' }, h('span', { class: 'txt' }, h('b', { text: 'DesktopPet mark' }), h('small', { text: 'A tiny name in the corner.' })), mark),
        h('div', { class: 'photo-actions' }, save, copy),
        msg,
        h('p', { class: 'note', text: 'Only the cats are drawn. Your screen is never captured. With the transparent backdrop, SAVE keeps it see-through and COPY pastes on white.' })))));
  backdrop.set(opts.backdrop); shape.set(opts.shape);

  function draw() {
    canvas = null;
    const items = shot?.items || [];
    if (items.length) {
      canvas = compose(items, PRESETS[opts.shape], opts.backdrop, opts.mark, { integer: items.every(i => i.crisp) });
    }
    empty.hidden = !!canvas;
    view.hidden = !canvas;
    if (canvas) {
      view.width = canvas.width; view.height = canvas.height;
      view.getContext('2d').drawImage(canvas, 0, 0);
      view.classList.toggle('clear', opts.backdrop === 'clear');
    }
    note.textContent = canvas ? shot.note : '';
    save.disabled = copy.disabled = !canvas || busy > 0;
  }

  async function take() {
    msg.textContent = '';
    const mine = ++taken;
    try {
      const snap = await api.photoState();
      const next = snap && snap.frame?.cats?.length ? await capture(snap) : null;
      if (!alive || mine !== taken) return;
      shot = next;
    } catch (err) {
      console.error(err);
      if (!alive || mine !== taken) return;
      shot = null;
      msg.textContent = "Couldn't take the photo.";
    }
    draw();
  }
  let taken = 0;

  async function send(method, done, flat = false) {   // flat: draw on white first (the clipboard may drop transparency)
    if (!canvas) return;
    busy++; draw(); msg.textContent = '';
    try {
      const r = await api[method](await toBytes(flat && opaque ? opaque(canvas) : canvas));
      msg.textContent = r?.status === 'canceled' ? '' : done;
    } catch (err) {
      console.error(err);
      msg.textContent = method === 'savePhoto' ? "Couldn't save the photo." : "Couldn't copy the photo.";
    } finally { busy--; if (alive) draw(); }
  }

  take();
  return { update(what) { if (what === 'retake') take(); }, unmount() { alive = false; shot = null; canvas = null; release(); } };
}
