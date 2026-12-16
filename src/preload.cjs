// Bridges for the overlays (window.pet) and the app window (window.petApp).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pet', {
  onFrame: cb => ipcRenderer.on('frame', (_e, f) => cb(f)),
  onOrigin: cb => ipcRenderer.on('origin', (_e, o) => cb(o)),
  onSettings: cb => ipcRenderer.on('settings', (_e, s) => cb(s)),
  onCats: cb => ipcRenderer.on('cats', (_e, d) => cb(d)),
  onCursor: cb => ipcRenderer.on('cursor', (_e, p) => cb(p)),
  setClickThrough: v => ipcRenderer.send('pet:clickthrough', !!v),
  input: ev => ipcRenderer.send('pet:input', ev),
  ready: () => ipcRenderer.send('pet:ready'),
  // The time now, in ms since 1970 (a seam so the simulator can pretend it is another day).
  clock: () => Date.now(),
});

const invoke = (ch, ...a) => ipcRenderer.invoke(ch, ...a);
contextBridge.exposeInMainWorld('petApp', {
  // 'win32', 'linux' or 'darwin': only for wording, such as Start with Windows or Start at login.
  platform: process.platform,
  clock: () => Date.now(),   // as in window.pet
  getCats: () => invoke('cats:list'),
  reloadCats: () => invoke('cats:reload'),
  saveCat: def => invoke('cats:saveUser', def),
  updateCat: (id, patch) => invoke('cats:updateUser', id, patch),
  removeCat: id => invoke('cats:removeUser', id),
  openFolder: id => invoke('cats:openFolder', id),
  // Ready-made cats: the list, and adopting one under a name.
  getStockCats: () => invoke('cats:stock'),
  adoptCat: (stockId, name) => invoke('cats:adopt', stockId, name),
  // The AI prompt for a new cat ({ name, photosDir }) or for photos of a user cat ({ name, photosDir, id }).
  buildPrompt: ({ name, photosDir, id } = {}) => invoke('cats:prompt', { name, photosDir, id }),
  pickFolder: () => invoke('cats:pickFolder'),
  getSettings: () => invoke('settings:get'),
  setSettings: patch => invoke('settings:set', patch),
  displays: () => invoke('settings:displays'),
  getVersion: () => invoke('app:version'),
  // One request to GitHub, made by main, only when called: { status: 'current' | 'available' | 'error', current, latest }.
  checkForUpdates: () => invoke('updates:check'),
  // Opens the releases page (a fixed address that main chooses).
  openDownloadPage: () => invoke('updates:openPage'),
  // Downloads, checks and installs the release file the last check found (main keeps its address):
  // { status: 'restarting' } | { status: 'opened', how } | { status: 'error', reason }.
  installUpdate: () => invoke('updates:install'),
  // { received, total } while the download runs. Returns a function that stops listening.
  onUpdateProgress: cb => {
    const f = (_e, p) => cb(p);
    ipcRenderer.on('updates:progress', f);
    return () => ipcRenderer.removeListener('updates:progress', f);
  },
  // Help (all local): the diagnostics text (pass the graphics name from this window), copying text, backup and reset.
  getDiagnostics: gpu => invoke('help:diagnostics', gpu),
  copyText: text => invoke('help:copy', text),
  exportBackup: () => invoke('help:export'),
  importBackup: () => invoke('help:import'),
  resetSettings: () => invoke('help:reset'),
  // Out of the way (hide, presentation, pause): the away model's state, and the two buttons of the banner.
  getAway: () => invoke('away:get'),
  comeBack: () => invoke('away:comeBack'),
  showAnyway: () => invoke('away:showAnyway'),
  giveTreat: () => invoke('treat:give'),
  // Photo booth: the cats now, saving and copying the picture, and the page main asks the window to open.
  photoState: () => invoke('photo:state'),
  // { canTouch, platform }: canTouch is false where the pointer can't be seen (Wayland), so cats can't be petted or picked up.
  welcomeInfo: () => invoke('welcome:info'),
  // What the cats did while the app window is open: { type: 'pet' | 'drop' | 'treat' }. Returns the unsubscribe function.
  onWelcomeEvent: cb => {
    const f = (_e, ev) => cb(ev);
    ipcRenderer.on('welcome:event', f);
    return () => ipcRenderer.removeListener('welcome:event', f);
  },
  savePhoto: bytes => invoke('photo:save', bytes),
  copyPhoto: bytes => invoke('photo:copy', bytes),
  // Cat files (.deskycat). exportPack opens main's save dialog: { status: 'saved', file } | { status: 'cancelled' } | { status: 'error', why }.
  // importPack takes the BYTES of a file (never a path): { status: 'added', id, out } | { status: 'refused', why }.
  exportPack: id => invoke('packs:export', id),
  importPack: bytes => invoke('packs:import', bytes),
  onOpen: cb => {
    ipcRenderer.on('app:open', (_e, hash) => cb(hash));
    invoke('app:getOpen').then(h => { if (h) cb(h); }).catch(() => {});
  },
  // Sent on every change and once a second while the window is open, so a "back in 14 min" label counts down.
  onAway: cb => ipcRenderer.on('away', (_e, a) => cb(a)),
  onChange: cb => ipcRenderer.on('settings', (_e, s) => cb(s)),
  // The cat list again after any reload (from this window or elsewhere).
  onCats: cb => ipcRenderer.on('cats:changed', (_e, list) => cb(list)),
  // The cat diary (counts kept on this PC): { enabled, today, days }. Main answers the app window only.
  // Adds a cut-out photo pose ({ name, png: Uint8Array, height, facing, states }) to a user cat; resolves { ok: true, pose } or { ok: false, why }.
  addPhotoPose: (id, req) => invoke('cats:addPhotoPose', id, req),
  getDiary: () => invoke('diary:get'),
  // About once a second while the window is open: { [id]: { state, screen } }.
  onStatus: cb => ipcRenderer.on('cats:status', (_e, s) => cb(s)),
});
