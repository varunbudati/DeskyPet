// A cat's own page (#/cat/<id>): her pixel version playing its poses, her
// photo poses, and what can change. A starter cat can change only her collar
// colour (kept in settings) and whether she's out; a user cat can have her
// design edited, photos added by an AI assistant, her folder opened, or be
// removed (after an inline confirm).
import { renderDesignPreview } from '../../looks/pixel.mjs';
import { COLLARS } from '../../logic/describe.mjs';
import { isShown } from '../../logic/settings.mjs';
import { ACCESSORIES, ACCESSORY_NAMES, accessoryFor } from '../../logic/accessories.mjs';
import { photoUrl } from '../../logic/metrics.mjs';
import { statusLine, canShow, catPatch, collarPatch, accessoryPatch } from '../status.mjs';
import { catSummary, pixelNote, poseTiles, errorText } from '../catinfo.mjs';
import { sizeRow } from './cat-size.mjs';
import * as friendLine from './friend-line.mjs';
import * as personalityBox from './personality-box.mjs';
import * as diaryBox from './diary-box.mjs';
import { h, swatches, segmented, posePlayer, gonePanel, fitCanvas, designOf } from '../ui.mjs';

const BLOCKED = 'Six cats is the most at once — hide one first.';
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

export function mount(root, app, route) {
  const id = route.args[0];
  let view = null, shownCat = null;
  let leaving = false;   // set while removing her, so the page doesn't flash "not here"

  function build() {
    view?.destroy();
    root.replaceChildren();
    shownCat = app.state.cats.find(c => c.id === id) || null;
    view = shownCat ? catView(root, app, shownCat, () => { leaving = true; }, () => { leaving = false; }) : null;
    if (!view) root.append(gonePanel());
  }

  build();
  return {
    update(what) {
      if (leaving) return;
      if (what === 'cats') {
        // Still here: change the page in place, so an open confirm, the
        // focused control and a half-picked colour stay as they are.
        const cat = app.state.cats.find(c => c.id === id) || null;
        if (view && cat && cat.source === shownCat.source) { shownCat = cat; view.setCat(cat); return; }
        if (view || cat) build();
        return;
      }
      view?.update(what);
    },
    unmount() { view?.destroy(); },
  };
}

function catView(root, app, first, startLeaving, stopLeaving) {
  const { state, api } = app;
  let cat = first;
  const user = cat.source === 'user';
  let dragging = null;   // a collar colour being dragged in the picker, not saved yet
  const design = () => (dragging ? { ...cat.pixel, collar: dragging } : designOf(cat, state.settings));

  /* ---------- header: avatar, name, summary, status, hide/show ---------- */
  const mini = h('canvas', { class: 'avatar', 'aria-hidden': 'true' });
  fitCanvas(mini, 1);
  const nameEl = h('h1', { class: 'cat-name' });
  const summary = h('p', { class: 'summary' });
  const status = h('span', { class: 'status' });
  const vis = h('button', { type: 'button', class: 'btn ghost small' });
  const blocked = h('p', { class: 'head-msg', role: 'status' });
  let blockTimer = 0;
  vis.addEventListener('click', () => {
    const s = state.settings;
    const on = !isShown(s, cat.id);
    if (on && !canShow(s, state.cats, cat.id)) {
      blocked.textContent = BLOCKED;
      clearTimeout(blockTimer);
      blockTimer = setTimeout(() => { blocked.textContent = ''; }, 6000);
      return;
    }
    blocked.textContent = '';
    app.setSettings(catPatch(s, cat.id, { shown: on }));
  });
  // Just imported from a cat file but kept hidden (six already out): say why, until she is shown.
  const notice = state.packNotice?.id === cat.id ? state.packNotice : null;
  if (notice && !isShown(state.settings, cat.id)) blocked.textContent = notice.text;
  const head = h('header', { class: 'cat-head' },
    h('div', { class: 'mini' }, mini),
    h('div', { class: 'who' }, nameEl, summary),
    h('div', { class: 'head-side' }, h('div', { class: 'head-row' }, status, vis), blocked));

  /* ---------- pixel version ---------- */
  // What she wears now: her pick, else the season's item (the local date, from the bridge's clock).
  const wearing = () => accessoryFor(state.settings, cat.id, new Date(app.api.clock()));
  const player = posePlayer(app, design, { accessory: wearing });
  const playerCanvas = player.el.querySelector('canvas');
  const pixelBox = h('section', { class: 'box pixel-box', 'aria-labelledby': 'pixel-h' },
    h('h2', { class: 'lbl', id: 'pixel-h', text: 'PIXEL VERSION' }), player.el);

  let collar = null, reset = null, note = null;
  if (user) {
    note = h('p', { class: 'note' });
    pixelBox.append(note,
      h('div', { class: 'actions' }, h('a', { class: 'btn ghost', href: `#/add?edit=${cat.id}`, text: 'EDIT PIXEL DESIGN' })));
  } else {
    collar = swatches('collar', Object.entries(COLLARS).map(([k, c]) => [c, c, `${cap(k)} collar`]), (value, done) => {
      dragging = done ? null : value;
      if (done) app.setSettings(collarPatch(state.settings, cat.id, value));
      redraw();
    }, { labelledBy: 'collar-h', custom: 'Any collar colour' });
    collar.el.classList.add('palette');
    reset = h('button', { type: 'button', class: 'btn ghost small', text: 'RESET COLLAR' });
    reset.addEventListener('click', () => app.setSettings(collarPatch(state.settings, cat.id, null)));
    pixelBox.append(h('div', { class: 'collar-field' },
      h('div', { class: 'sub-row' }, h('h3', { class: 'sub', id: 'collar-h', text: 'COLLAR' }), reset),
      collar.el,
      h('p', { class: 'note', text: 'Starter cat: only the collar can change.' })));
  }

  /* ---------- accessory: a hat, bow, bandana or glasses (Pixel and 3D looks) ---------- */
  const accSeg = segmented('accessory', [['', 'AUTO', 'Automatic: a Santa hat Dec 20-26 and a party hat on Dec 31'], ['none', 'NONE', 'No accessory'],
    ...ACCESSORIES.map(a => [a, ACCESSORY_NAMES[a].toUpperCase(), ACCESSORY_NAMES[a]])],
    v => app.setSettings(accessoryPatch(state.settings, cat.id, v || null)), { labelledBy: 'acc-h' });
  const accNote = h('p', { class: 'note' });
  pixelBox.append(h('div', { class: 'collar-field' },
    h('div', { class: 'sub-row' }, h('h3', { class: 'sub', id: 'acc-h', text: 'ACCESSORY' })), accSeg.el, accNote));

  /* ---------- her size: 0.7x to 1.3x ---------- */
  const size = sizeRow(app, cat.id);
  pixelBox.append(size.el);

  /* ---------- photo version ---------- */
  const photoBox = h('section', { class: 'box photo-box', 'aria-labelledby': 'photo-h' });
  const photosLink = (more) => h('div', { class: 'actions' },
    h('a', { class: more ? 'btn ghost' : 'btn', href: `#/add?photos=${cat.id}`, text: more ? 'ADD MORE PHOTOS WITH AI' : 'ADD PHOTOS WITH AI' }),
    // CUT OUT A PHOTO HERE sits next to ADD PHOTOS WITH AI (user cats only: photosLink is not shown for starter cats)
    h('a', { class: 'btn ghost', href: `#/cutout?cat=${cat.id}`, text: 'CUT OUT A PHOTO HERE' }));
  let photosKey = null;   // what the photo box shows now
  function fillPhotos() {
    const key = JSON.stringify([cat.photos, cat.rev, cat.baseUrl]);
    if (key === photosKey) return;
    photosKey = key;
    const focused = photoBox.contains(document.activeElement);
    photoBox.replaceChildren();
    if (cat.photos) {
      const n = Object.keys(cat.photos.poses).length;
      photoBox.append(
        h('h2', { class: 'lbl', id: 'photo-h', text: `PHOTO VERSION · ${n} ${n === 1 ? 'pose' : 'poses'}` }),
        h('ul', { class: 'tiles', 'aria-label': 'What each pose shows in Photo look' }, poseTiles(cat.photos).map(t => tile(cat, t))),
        h('p', { class: 'note', text: 'A pose without its own photo borrows one (dashed). Gold border and ▶: a filmed loop.' }));
      if (user) photoBox.append(photosLink(true));
    } else {
      photoBox.append(
        h('h2', { class: 'lbl', id: 'photo-h', text: 'PHOTO VERSION' }),
        h('p', { class: 'empty', text: 'No photos yet: this cat stays pixel art in the Photo look.' }));
      if (user) {
        photoBox.append(h('p', { class: 'note', text: 'An AI assistant can cut your photos out and set the poses up, or you can cut one out yourself, here in the app.' }), photosLink(false));
      }
    }
    if (focused) photoBox.querySelector('a')?.focus();
  }

  /* ---------- a user cat's folder: open, remove ---------- */
  let foot = null, path = null, question = null;
  if (user) {
    const open = h('button', { type: 'button', class: 'btn ghost small', text: 'OPEN FOLDER' });
    open.addEventListener('click', () => api.openFolder(cat.id).catch(err => { console.error(err); app.say("Couldn't open that folder."); }));
    const ask = h('button', { type: 'button', class: 'btn ghost small warn-text', text: 'REMOVE' });
    const share = h('button', { type: 'button', class: 'btn ghost small', text: 'EXPORT CAT FILE',
      title: 'Save her as a .deskycat file to share: her design and the photos she uses, nothing else.' });
    share.addEventListener('click', async () => {
      share.disabled = true;
      try {
        const r = await api.exportPack(cat.id);
        if (r?.status === 'saved') app.say(`Saved ${r.file || 'the cat file'}.`);
        else if (r?.status === 'error') app.say(`Couldn't export ${cat.name}: ${r.why}`, 8000);
      } catch (e) { console.error(e); app.say(`Couldn't export ${cat.name}: ${errorText(e)}`, 8000); }
      share.disabled = false;
    });
    path = h('code', { class: 'path' });
    const bar = h('div', {}, h('div', { class: 'cat-foot' }, open, share, path, ask),
      h('p', { class: 'note share-note', text: 'A .deskycat file holds her design and the photos she uses: no settings, no folder paths, no photo details.' }));

    const err = h('p', { class: 'err', role: 'alert' });
    const yes = h('button', { type: 'button', class: 'btn danger small', text: 'REMOVE' });
    const no = h('button', { type: 'button', class: 'btn ghost small', text: 'KEEP' });
    question = h('p', { id: 'rm-q' });
    const confirmBox = h('div', { class: 'confirm', role: 'group', 'aria-labelledby': 'rm-q' }, question, yes, no, err);
    const back = () => { foot.replaceChildren(bar); ask.focus(); };
    ask.addEventListener('click', () => { err.textContent = ''; foot.replaceChildren(confirmBox); no.focus(); });
    no.addEventListener('click', back);
    confirmBox.addEventListener('keydown', e => { if (e.key === 'Escape' && !yes.disabled) back(); });
    yes.addEventListener('click', async () => {
      yes.disabled = no.disabled = true;
      startLeaving();
      const { name } = cat;
      try {
        app.setCats(await api.removeCat(cat.id));
        app.say(`Removed ${name}.`);
        location.hash = '#/cats';
      } catch (e) {
        console.error(e);
        stopLeaving();
        err.textContent = `Couldn't remove ${name}: ${errorText(e)}`;
        yes.disabled = no.disabled = false;
      }
    });
    foot = h('div', { class: 'foot-area' }, bar);
  }

  // Behaviour boxes (friends line, personality, diary): each module's mount() gives null until its feature is installed.
  const slots = [friendLine, personalityBox, diaryBox].map(m => m.mount({ app, cat, user })).filter(Boolean);
  root.append(h('section', { class: 'page cat-page' },
    head, h('div', { class: 'cat-cols' }, pixelBox, photoBox), ...slots.map(x => x.el), foot));

  /* ---------- keeping it current ---------- */
  const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  // Her name, folder and photos: set at the start and whenever her folder is read again.
  function showCat() {
    setText(nameEl, cat.name);
    playerCanvas.setAttribute('aria-label', `${cat.name} in pixel art`);
    if (path) setText(path, cat.dir);
    if (question) setText(question, `Remove ${cat.name}? This deletes the cat's folder.`);
    fillPhotos();
  }
  function redraw() {
    renderDesignPreview(mini, design(), 'sit', 0, wearing());
    player.redraw();
  }
  function refreshStatus() {
    const view = { settings: state.settings, cats: state.cats, status: state.status, screens: state.displays.length };
    setText(status, statusLine(view, cat.id));
  }
  function refresh() {
    const s = state.settings;
    const shown = isShown(s, cat.id);
    if (notice && shown && blocked.textContent === notice.text) blocked.textContent = '';
    vis.textContent = shown ? 'HIDE' : 'SHOW';
    vis.className = shown ? 'btn ghost small' : 'btn small';
    vis.setAttribute('aria-label', shown ? `Hide ${cat.name} from the desktop` : `Show ${cat.name} on the desktop`);
    const wears = designOf(cat, s).collar;
    setText(summary, catSummary(cat, wears));
    if (note) setText(note, pixelNote(!!cat.photos, s.look));
    const pick = s.cats?.[cat.id]?.accessory;
    accSeg.set(pick || '');
    size.refresh();
    const now = wearing();
    seen = now?.key;
    setText(accNote, `${pick ? (pick === 'none' ? 'No accessory.' : `${ACCESSORY_NAMES[pick]} on.`) : s.seasonal === false ? 'Auto is off: Seasonal hats is turned off in Settings.'
      : now ? `Auto: wearing the ${now.item === "party" ? "party hat" : ACCESSORY_NAMES[now.item]} for the season.` : 'Auto: a Santa hat Dec 20-26 and a party hat on Dec 31.'} Shown in the Pixel and 3D looks. A cat drawn from photos wears nothing; with no photos she is pixel art in the Photo look and wears it.`);
    if (collar && !dragging) { collar.set(wears); reset.disabled = !s.cats?.[cat.id]?.collar; }
    refreshStatus();
    redraw();
  }
  let seen;
  // A page left open across midnight: when the season's hat comes or goes, repaint the preview and the note.
  const dayTimer = setInterval(() => { if (wearing()?.key !== seen) refresh(); }, 60000);
  showCat();
  refresh();

  return {
    update(what) {
      if (what === 'status' || what === 'displays') refreshStatus();
      else refresh();
      for (const x of slots) x.update?.(what);
    },
    // The same cat, read again (her name, design or photos may differ).
    setCat(next) { cat = next; showCat(); refresh(); for (const x of slots) x.setCat?.(next); },
    destroy() { player.stop(); clearTimeout(blockTimer); clearInterval(dayTimer); for (const x of slots) x.destroy?.(); },
  };
}

// One photo pose tile: the picture the photo look shows for a state.
function tile(cat, t) {
  const img = h('img', { alt: '', src: photoUrl(cat, t.file), decoding: 'async', draggable: 'false' });
  const li = h('li', { class: `tile${t.loop ? ' loop' : ''}${t.borrows ? ' borrowed' : ''}` }, img,
    t.loop && h('span', { class: 'loop-mark', 'aria-hidden': 'true', text: '▶' }),
    t.count > 1 && h('span', { class: 'count-mark', 'aria-hidden': 'true', text: `+${t.count - 1}` }),
    h('span', { class: 'tl' }, t.label, t.loop && h('span', { class: 'sr', text: ', a filmed loop' }),
      t.count > 1 && h('span', { class: 'sr', text: `, one of ${t.count} photos` }),
      t.borrows && h('span', { class: 'uses', text: ` (uses ${t.borrows})` })));
  img.addEventListener('error', () => li.classList.add('broken'));
  return li;
}
