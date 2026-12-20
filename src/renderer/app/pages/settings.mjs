// The Settings page: look, size, activity, screens and the on/off options.
// Every change is saved at once; changes made elsewhere (the tray) show up here.
import { h, segmented, toggle } from '../ui.mjs';
import { helpBox } from './help.mjs';
import { FPS3D } from '../../logic/settings.mjs';
import { GRAPHICS_DEFAULT } from '../../logic/graphics.mjs';
import { sharedAwayStore } from '../away.mjs';
import { mountBehaviours } from '../behaviours.mjs';

// The setting keeps its old name everywhere; only Windows calls it Start with Windows.
const loginLabel = platform => (platform && platform !== 'win32' ? 'Start at login' : 'Start with Windows');
const switchList = platform => [
  ['cursorPlay', 'React to cursor', 'Cats come over to watch the pointer.'],
  ['shadows', 'Shadows', 'A soft shadow under each cat, on the taskbar or a window top.'],
  ['seasonal', 'Seasonal hats', 'Cats wear a Santa hat Dec 20-26 and a party hat on Dec 31 (Pixel and 3D looks). A cat\'s own pick always wins.'],
  ['paused', 'Pause (hide cats)', 'Hides every cat until you turn it off.'],
  ['startWithWindows', loginLabel(platform), 'Opens DesktopPet when you sign in.'],
];
// Shown only where main can tell a presentation or full-screen game is running (away.presentingSupported).
// The Graphics note. The measured cost per level is in the README.
const GRAPHICS_NOTE = 'Light uses the least CPU; Smooth looks best and uses clearly more (see the table in the README). It sets how smoothly falling snow and the little surprises move (snow: Light 8 pictures a second, Balanced 15, Smooth 24; surprises: 15, 24 and 30). The 3D look keeps its own smoothness setting.';
const PRESENT = ['hideInPresentations', 'Hide in presentations', 'Cats step out of the way during a presentation or a full-screen game.'];
const ENERGY = 'Paused when the PC sleeps, and on Windows and macOS also while the screen is locked. The cats move at a lower frame rate on battery (within a minute of unplugging on Windows, and on Linux where the system reports battery status).';

// Look, size and activity as segmented controls. The Cats page shows a
// short version of the same three (`short`); radio names get `prefix`.
export function lookControls(app, prefix = '', short = false) {
  const set = patch => app.setSettings(patch);
  const named = (id, label) => (short ? { label } : { labelledBy: id });
  const look = segmented(`${prefix}look`, [['pixel', short ? 'PIXEL' : 'PIXEL ART', 'Pixel art'], ['photo', short ? 'PHOTO' : 'REAL PHOTOS', 'Real photos'], ['3d', '3D', '3D']],
    v => set({ look: v }), named('look-h', 'Look'));
  const size = segmented(`${prefix}size`, [['S', 'S', 'Small'], ['M', 'M', 'Medium'], ['L', 'L', 'Large']],
    v => set({ size: v }), named('size-h', 'Size'));
  const activity = segmented(`${prefix}activity`, [['calm', 'CALM', 'Calm'], ['normal', 'NORMAL', 'Normal'], ['playful', short ? 'PLAY' : 'PLAYFUL', 'Playful']],
    v => set({ activity: v }), named('activity-h', 'Activity'));
  return {
    look, size, activity,
    refresh(s) { look.set(s.look); size.set(s.size); activity.set(s.activity); },
  };
}

// The Updates box. Nothing is asked of main until a button is pressed, and
// then once per press (the buttons are off while the answer is awaited).
const INSTALL_NOTES = {
  restart: 'Downloads it from GitHub, checks it, installs it and starts DesktopPet again.',
  installer: 'Downloads it from GitHub, checks it and opens it in your software installer.',
};
const OPENED = {
  deb: 'The update is open in your software installer. Install it there, then open DesktopPet again.',
  'mac-drag': 'The update is open in Finder. Drag DesktopPet into your Applications folder, replacing the old one, then open it again.',
  'appimage-folder': "DesktopPet can't replace its own file where it is, so the new AppImage is shown in its folder. Use it in place of the old one.",
};
const FAILED = {
  checksum: "The download didn't match the checksum GitHub lists for it, so it was deleted. Try again, or use the download page.",
  download: "Couldn't download the update. Check your internet connection and try again.",
  install: "Couldn't install the update. Try the download page instead.",
  busy: 'The update is already downloading. It installs when the download finishes.',
};

function updatesBox() {
  const api = window.petApp;
  const version = h('p', { class: 'note ver', text: 'Version' });
  const check = h('button', { type: 'button', class: 'btn ghost small', text: 'CHECK FOR UPDATES' });
  const install = h('button', { type: 'button', class: 'btn small', text: 'DOWNLOAD AND INSTALL', hidden: true });
  const open = h('button', { type: 'button', class: 'btn small', text: 'OPEN DOWNLOAD PAGE', hidden: true });
  const msg = h('p', { class: 'note upd-msg', role: 'status', 'aria-live': 'polite' });
  const pct = h('p', { class: 'note upd-pct', hidden: true });   // not a live region: it changes several times a second
  const note = h('p', { class: 'note upd-note', hidden: true });
  const buttons = [check, install, open];
  let alive = true, stopProgress = null;

  api.getVersion().then(v => { if (alive) version.textContent = `Version ${v}`; }, () => { version.textContent = ''; });

  check.addEventListener('click', async () => {
    check.disabled = true;
    open.hidden = install.hidden = note.hidden = true;
    msg.textContent = 'Checking...';
    let r;
    try { r = await api.checkForUpdates(); } catch { r = { status: 'error' }; }
    if (!alive) return;
    check.disabled = false;
    if (r?.status === 'current') msg.textContent = 'You have the latest version.';
    else if (r?.status === 'available' && typeof r.latest === 'string') {
      msg.textContent = `Version ${r.latest} is available.`;
      open.hidden = false;
      if (r.canInstall) {
        install.hidden = false;
        note.textContent = INSTALL_NOTES[r.how] || '';
        note.hidden = !note.textContent;
      }
    } else msg.textContent = "Couldn't check for updates. Check your internet connection and try again.";
  });
  install.addEventListener('click', async () => {
    for (const b of buttons) b.disabled = true;
    msg.textContent = 'Downloading the update...';
    pct.textContent = '0%';
    pct.hidden = false;
    stopProgress = api.onUpdateProgress?.(p => {
      if (!alive || !p) return;
      if (p.phase === 'installing') { msg.textContent = 'Installing the update...'; pct.hidden = true; }
      else if (p.total > 0) pct.textContent = `${Math.floor((100 * p.received) / p.total)}%`;
    }) || null;
    let r;
    try { r = await api.installUpdate(); } catch { r = { status: 'error', reason: 'install' }; }
    stopProgress?.();
    stopProgress = null;
    if (!alive) return;
    pct.hidden = true;
    // Restarting: the buttons stay off, the app is about to close.
    if (r?.status === 'restarting') { msg.textContent = 'Installing. DesktopPet will close and start again in a moment.'; return; }
    for (const b of buttons) b.disabled = false;
    if (r?.status === 'opened') {
      msg.textContent = OPENED[r.how] || OPENED.deb;
      install.hidden = note.hidden = true;
    } else msg.textContent = FAILED[r?.reason] || FAILED.install;
  });
  open.addEventListener('click', () => { api.openDownloadPage().catch(() => { msg.textContent = "Couldn't open the download page."; }); });

  const box = h('div', { class: 'box wide upd-box' },
    h('h2', { class: 'lbl', id: 'updates-h', text: 'UPDATES' }),
    version,
    h('div', { class: 'row' }, check, h('span', { class: 'note upd-hint', text: 'Checks GitHub once, only when you click.' })),
    msg, pct,
    h('div', { class: 'row' }, install, open),
    note);
  return { box, stop() { alive = false; stopProgress?.(); } };
}

export function mount(root, app) {
  const { state } = app;
  const set = patch => app.setSettings(patch);
  const looks = lookControls(app);
  const smooth = segmented('fps3d', FPS3D.map(n => [n, `${n} fps`, `${n} frames a second`]), v => set({ fps3d: Number(v) }), { labelledBy: 'fps3d-h' });
  const smoothField = h('div', { class: 'field' }, h('h2', { class: 'lbl', id: 'fps3d-h', text: '3D SMOOTHNESS' }), smooth.el,
    h('p', { class: 'note', text: 'Higher is smoother and uses a little more of your computer.' }));
  const screens = segmented('display', [], v => set({ display: v === '' ? null : Number(v) }), { labelledBy: 'screens-h', cls: 'list' });
  const fillScreens = () => screens.fill([
    ['', 'All screens: roam freely'],
    ...state.displays.map(d => [d.id, `Only ${d.label}`]),
  ]);

  const switches = switchList(window.petApp?.platform).map(([key, label, hint]) => {
    const sw = toggle(label, on => set({ [key]: on }));
    return { key, sw, el: h('label', { class: 'switch-row' }, h('span', { class: 'txt' }, h('b', { text: label }), h('small', { text: hint })), sw) };
  });

  // Snow is 'auto' (December 1 to the end of February) or 'off' in the settings; the switch on = Auto.
  const snowSw = toggle('Snow in winter', on => set({ snow: on ? 'auto' : 'off' }));
  const snowRow = h('label', { class: 'switch-row' }, h('span', { class: 'txt' }, h('b', { text: 'Snow in winter' }),
    h('small', { text: 'December to February: a drift along the taskbar, a dusting on window tops and paw prints that fade. Off: never.' })), snowSw);

  const present = (() => {
    const [key, label, hint] = PRESENT;
    const sw = toggle(label, on => set({ [key]: on }));
    const el = h('label', { class: 'switch-row', hidden: true }, h('span', { class: 'txt' }, h('b', { text: label }), h('small', { text: hint })), sw);
    return { key, sw, el };
  })();
  switches.push(present);
  const snowAt = switches.findIndex(s => s.key === 'seasonal') + 1;   // right after the hats: the two seasonal things sit together
  switches.splice(snowAt, 0, { key: 'snow', sw: snowSw, el: snowRow, auto: true });
  const motion = segmented('reduceMotion', [['auto', 'AUTO', 'Follow my system'], ['on', 'ON', 'Always reduce motion'], ['off', 'OFF', 'Never reduce motion']], v => set({ reduceMotion: v }), { labelledBy: 'motion-h' });
  const away = sharedAwayStore(window.petApp);
  const stopAway = away.subscribe(a => { present.el.hidden = !a.presentingSupported; });
  const upd = updatesBox();
  const help = helpBox();
  const behaviours = mountBehaviours(app);   // null until a behaviour is installed
  const field = (id, title, ...kids) => h('div', { class: 'field' }, h('h2', { class: 'lbl', id, text: title }), ...kids);
  // Falling snow sits right under Snow in winter and is hidden while that is Off.
  const graphicsSeg = segmented('graphics', [['light', 'LIGHT', 'Light: uses the least CPU'], ['balanced', 'BALANCED', 'Balanced: smoother snow and surprises'], ['smooth', 'SMOOTH', 'Smooth: looks best, uses the most CPU']], v => set({ graphics: v }), { labelledBy: 'graphics-h' });
  const fallSeg = segmented('fallingSnow', [['off', 'OFF', 'Off: no falling snow'], ['showers', 'SHOWERS', 'Showers: now and then a shower'], ['all', 'ALL WINTER', 'All winter: light snow all winter']], v => set({ fallingSnow: v }), { labelledBy: 'fall-h' });
  const fallField = h('div', { class: 'switch-row fall-row' },
    h('b', { id: 'fall-h', text: 'Falling snow' }),
    h('small', { text: 'Flakes drift down behind the cats and melt into the drift. They stop with the cats, in presentations and full-screen games, while the PC runs on battery and with Reduce motion on. Let it snow in the tray gives a heavier fall for two minutes (nothing shows on battery or with Reduce motion).' }),
    fallSeg.el);
  const behaviourRows = switches.map(s => s.el);
  behaviourRows.splice(snowAt + 1, 0, fallField);
  root.append(h('section', { class: 'page settings-page' },
    h('h1', { class: 'sr', text: 'SETTINGS' }),   // the page has no visible title; its sections are h2
    h('div', { class: 'settings-grid' },
      h('div', { class: 'box' },
        field('look-h', 'LOOK', looks.look.el, h('p', { class: 'note', text: 'In the Photo look, a cat without photos stays in pixel art.' })),
        smoothField,
        field('size-h', 'SIZE', looks.size.el),
        field('activity-h', 'ACTIVITY', looks.activity.el),
        field('graphics-h', 'GRAPHICS', graphicsSeg.el, h('p', { class: 'note', text: GRAPHICS_NOTE }))),
      h('div', { class: 'box' },
        h('h2', { class: 'lbl', text: 'BEHAVIOUR' }), ...behaviourRows,
        h('p', { class: 'note energy', text: ENERGY }),
        field('motion-h', 'REDUCE MOTION', motion.el, h('p', { class: 'note', text: "Slower, calmer cats that stay on their own screen and ignore the pointer. Auto follows your system's reduce-motion setting." }))),
      h('div', { class: 'box wide' },
        field('screens-h', 'SCREENS', screens.el, h('p', { class: 'note', text: 'With every screen on, cats walk from one to the next.' }))),
      h('div', { class: 'box wide' },
        field('steer-h', 'STEERING', h('p', { class: 'note', text: `Steer a cat like a game: ${window.petApp?.platform === 'darwin' ? '⌘⌥K' : 'Ctrl+Alt+K'}, or from the tray.` }))),
      behaviours?.el, upd.box, help.box)));

  function refresh() {
    const s = state.settings;
    looks.refresh(s);
    motion.set(s.reduceMotion ?? 'auto');
    smooth.set(s.fps3d ?? 30);
    smoothField.hidden = s.look !== '3d';
    graphicsSeg.set(s.graphics ?? GRAPHICS_DEFAULT);
    fallSeg.set(s.fallingSnow ?? 'all'); fallField.hidden = s.snow === 'off';
    // A saved screen that isn't plugged in counts as all screens (main does the same).
    screens.set(state.displays.some(d => d.id === s.display) ? s.display : '');
    for (const { key, sw, auto } of switches) sw.checked = auto ? s[key] !== 'off' : !!s[key];
    behaviours?.refresh(s);
  }

  fillScreens(); refresh();
  return {
    unmount() { upd.stop(); help.stop(); stopAway(); },
    update(what) {
      if (what === 'status') return;
      if (what === 'displays') fillScreens();
      refresh();
    },
  };
}
