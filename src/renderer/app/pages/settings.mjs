// The Settings page: look, size, activity, screens and the on/off options.
// Every change is saved at once; changes made elsewhere (the tray) show up here.
import { h, segmented, toggle } from '../ui.mjs';

// The setting keeps its old name everywhere; only Windows calls it Start with Windows.
const loginLabel = platform => (platform && platform !== 'win32' ? 'Start at login' : 'Start with Windows');
const switchList = platform => [
  ['cursorPlay', 'React to cursor', 'Cats come over to watch the pointer.'],
  ['paused', 'Pause (hide cats)', 'Hides every cat until you turn it off.'],
  ['startWithWindows', loginLabel(platform), 'Opens DesktopPet when you sign in.'],
];

// Look, size and activity as segmented controls. The Cats page shows a
// short version of the same three (`short`); radio names get `prefix`.
export function lookControls(app, prefix = '', short = false) {
  const set = patch => app.setSettings(patch);
  const named = (id, label) => (short ? { label } : { labelledBy: id });
  const look = segmented(`${prefix}look`, [['pixel', short ? 'PIXEL' : 'PIXEL ART', 'Pixel art'], ['photo', short ? 'PHOTO' : 'REAL PHOTOS', 'Real photos']],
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

// The Updates box. Nothing is asked of main until the button is pressed,
// and then once per press (the button is off while the answer is awaited).
function updatesBox() {
  const api = window.petApp;
  const version = h('p', { class: 'note ver', text: 'Version' });
  const check = h('button', { type: 'button', class: 'btn ghost small', text: 'CHECK FOR UPDATES' });
  const open = h('button', { type: 'button', class: 'btn small', text: 'OPEN DOWNLOAD PAGE', hidden: true });
  const msg = h('p', { class: 'note upd-msg', role: 'status', 'aria-live': 'polite' });
  let alive = true;

  api.getVersion().then(v => { if (alive) version.textContent = `Version ${v}`; }, () => { version.textContent = ''; });

  check.addEventListener('click', async () => {
    check.disabled = true;
    open.hidden = true;
    msg.textContent = 'Checking...';
    let r;
    try { r = await api.checkForUpdates(); } catch { r = { status: 'error' }; }
    if (!alive) return;
    check.disabled = false;
    if (r?.status === 'current') msg.textContent = 'You have the latest version.';
    else if (r?.status === 'available' && typeof r.latest === 'string') { msg.textContent = `Version ${r.latest} is available.`; open.hidden = false; }
    else msg.textContent = "Couldn't check for updates. Check your internet connection and try again.";
  });
  open.addEventListener('click', () => { api.openDownloadPage().catch(() => { msg.textContent = "Couldn't open the download page."; }); });

  const box = h('div', { class: 'box wide upd-box' },
    h('h2', { class: 'lbl', id: 'updates-h', text: 'UPDATES' }),
    version,
    h('div', { class: 'row' }, check, h('span', { class: 'note upd-hint', text: 'Checks GitHub once, only when you click.' })),
    msg, open);
  return { box, stop() { alive = false; } };
}

export function mount(root, app) {
  const { state } = app;
  const set = patch => app.setSettings(patch);
  const looks = lookControls(app);
  const screens = segmented('display', [], v => set({ display: v === '' ? null : Number(v) }), { labelledBy: 'screens-h', cls: 'list' });
  const fillScreens = () => screens.fill([
    ['', 'All screens: roam freely'],
    ...state.displays.map(d => [d.id, `Only ${d.label}`]),
  ]);

  const switches = switchList(window.petApp?.platform).map(([key, label, hint]) => {
    const sw = toggle(label, on => set({ [key]: on }));
    return { key, sw, el: h('label', { class: 'switch-row' }, h('span', { class: 'txt' }, h('b', { text: label }), h('small', { text: hint })), sw) };
  });

  const upd = updatesBox();
  const field = (id, title, ...kids) => h('div', { class: 'field' }, h('h2', { class: 'lbl', id, text: title }), ...kids);
  root.append(h('section', { class: 'page settings-page' },
    h('div', { class: 'settings-grid' },
      h('div', { class: 'box' },
        field('look-h', 'LOOK', looks.look.el, h('p', { class: 'note', text: 'A cat without photos stays in pixel art.' })),
        field('size-h', 'SIZE', looks.size.el),
        field('activity-h', 'ACTIVITY', looks.activity.el)),
      h('div', { class: 'box' },
        h('h2', { class: 'lbl', text: 'BEHAVIOUR' }), ...switches.map(s => s.el)),
      h('div', { class: 'box wide' },
        field('screens-h', 'SCREENS', screens.el, h('p', { class: 'note', text: 'With every screen on, cats walk from one to the next.' }))),
      upd.box)));

  function refresh() {
    const s = state.settings;
    looks.refresh(s);
    // A saved screen that isn't plugged in counts as all screens (main does the same).
    screens.set(state.displays.some(d => d.id === s.display) ? s.display : '');
    for (const { key, sw } of switches) sw.checked = !!s[key];
  }

  fillScreens(); refresh();
  return {
    unmount() { upd.stop(); },
    update(what) {
      if (what === 'status') return;
      if (what === 'displays') fillScreens();
      refresh();
    },
  };
}
