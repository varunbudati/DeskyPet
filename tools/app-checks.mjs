// The app window's automated checks. tools/app-preview.html?check=<name> runs
// one against the stubbed petApp and writes "CHECK <name>: PASS|FAIL <detail>"
// into the page; `bash tools/run-app-checks.sh` runs them all in headless
// Chrome at the window's own size (920×640). Every check also asserts what
// must NOT happen (a call that must not reach main, a page that must not be
// rebuilt), so a check fails when the behaviour it guards breaks.
// ?shot=<name> sets up a screenshot state instead (see SHOTS at the end).

const BLOCKED = 'Six cats is the most at once — hide one first.';
const NAME = '<b>"Tom" & Jerry</b>';

const wait = ms => new Promise(r => setTimeout(r, ms));
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const go = async hash => { location.hash = hash; await wait(40); };
const api = () => window.petApp;
const stub = () => window.stub;
const count = k => (window.calls[k] || []).length;
const button = (text, scope = document) => [...scope.querySelectorAll('button')].find(b => b.textContent.trim() === text);
const card = name => $$('.cat-card').find(c => c.querySelector('.name').textContent === name);
const radio = (name, value) => $(`input[name="${name}"][value="${value}"]`);
const type = (input, text) => { input.value = text; input.dispatchEvent(new Event('input', { bubbles: true })); };
// Replace a stub cat the way a reload that read her folder again would.
const reread = (id, patch) => { const i = stub().cats.findIndex(c => c.id === id); stub().cats[i] = { ...stub().cats[i], ...patch }; };
const ipcError = (ch, msg) => new Error(`Error invoking remote method '${ch}': Error: ${msg}`);

class Fail extends Error {}
function expect(ok, msg) { if (!ok) throw new Fail(msg); }

// An element anywhere on the page whose whole text is the inside of the
// HTML-looking name means that name was parsed as HTML somewhere.
const injected = () => $$('body *').some(el => el.textContent === '"Tom" & Jerry');

const CHECKS = {
  // Names are text, never HTML: on the Cats page, the cat page, the remove
  // confirm and both Add tabs.
  async names() {
    await go('#/cats');
    const c = card(NAME);
    expect(c, 'no card shows the name as typed');
    expect(c.querySelector('.switch').getAttribute('aria-label') === `Show ${NAME} on the desktop`, 'switch label is not the literal name');
    expect(!injected(), 'the name was parsed as HTML on the Cats page');

    await go('#/cat/b-tom-jerry-b');
    expect($('.cat-name')?.textContent === NAME, `cat page title reads "${$('.cat-name')?.textContent}"`);
    button('REMOVE').click();
    expect($('#rm-q')?.textContent === `Remove ${NAME}? This deletes the cat's folder.`, 'remove question is not the literal name');
    expect(!injected(), 'the name was parsed as HTML on the cat page');

    await go('#/add?edit=b-tom-jerry-b');
    expect($('#cat-name').value === NAME, 'name field is not the literal name');
    expect($('.add-head .nm').textContent === NAME, 'Add page title is not the literal name');
    expect($('.designer .actions .nm').textContent === NAME, 'SAVE button is not the literal name');
    await go('#/add?photos=b-tom-jerry-b');
    expect($('.for-cat b').textContent === NAME, 'AI tab is not the literal name');
    expect(!injected(), 'the name was parsed as HTML on the Add page');
    return 'Cats page, cat page, remove confirm, Add tabs';
  },

  // Six cats are out (?full): turning on the seventh is refused with the
  // message, from the Cats page and from her own page, and main never hears of it.
  async seventh() {
    await go('#/cats');
    expect($('.count b').textContent === '6/6', `count reads ${$('.count b').textContent}`);
    const c = card(NAME), sw = c.querySelector('.switch');
    expect(!sw.checked, 'the seventh cat starts on');
    sw.click();
    await wait(20);
    expect(!sw.checked, 'the switch stayed on');
    expect(c.querySelector('.block-msg').textContent === BLOCKED, `message: "${c.querySelector('.block-msg').textContent}"`);
    expect(count('setSettings') === 0, 'setSettings was called from the Cats page');

    await go('#/cat/b-tom-jerry-b');
    button('SHOW').click();
    await wait(20);
    expect($('.head-msg').textContent === BLOCKED, `cat page message: "${$('.head-msg').textContent}"`);
    expect(count('setSettings') === 0, 'setSettings was called from the cat page');

    // With one hidden, the same switch works (so the refusal above was the rule, not a dead switch).
    await go('#/cats');
    card('Ciggy').querySelector('.switch').click();
    card(NAME).querySelector('.switch').click();
    await wait(20);
    expect(count('setSettings') === 2, `after hiding one: ${count('setSettings')} setSettings calls, expected 2`);
    expect(stub().settings.cats['b-tom-jerry-b']?.shown === true, 'the seventh cat did not come on after hiding one');
    return 'refused twice with the message, 0 setSettings; allowed after hiding one';
  },

  // A starter can't be edited or given photos, and an unknown id gets "not
  // here": the pages refuse before anything can reach main.
  async 'add-refused'() {
    const routes = [
      ['#/add?edit=molly', 'STARTER CAT'], ['#/add?photos=molly', 'STARTER CAT'],
      ['#/add?edit=nobody', 'NOT HERE'], ['#/add?photos=nobody', 'NOT HERE'],
    ];
    for (const [hash, title] of routes) {
      await go(hash);
      // Press whatever would save or build a prompt, if the page offered it.
      for (const b of $$('#page button')) if (/^(SAVE|ADD|PICK|MAKE)/.test(b.textContent.trim())) b.click();
      await wait(300);   // longer than the prompt's typing delay
      expect($('.gone h1')?.textContent === title, `${hash}: shows "${$('.gone h1')?.textContent ?? $('#page h1')?.textContent}", expected ${title}`);
      expect(!$('#panel-pixel') && !$('#panel-ai'), `${hash}: the Add tabs were built`);
      for (const k of ['updateCat', 'buildPrompt', 'saveCat', 'pickFolder']) expect(count(k) === 0, `${hash}: ${k} was called`);
    }
    // A user cat's photos page does ask main for a prompt (the count above can move).
    await go('#/add?photos=pumpkin');
    button('PICK FOLDER…').click();
    await wait(50);
    expect(count('buildPrompt') === 1 && window.calls.buildPrompt[0][0].id === 'pumpkin', 'a user cat got no prompt');
    return 'starter edit/photos and unknown ids refused, no updateCat/buildPrompt; a user cat still gets a prompt';
  },

  // Clicking ADD again (or double-clicking) while the first save is out makes one cat, not two.
  async 'double-add'() {
    await go('#/add');
    type($('#cat-name'), 'Twice');
    const save = api().saveCat;
    api().saveCat = async (...a) => { await wait(150); return save(...a); };
    const before = stub().cats.length;
    const add = $('.designer .actions .btn');
    expect(add.textContent === 'ADD Twice', `button reads "${add.textContent}"`);
    add.click();
    add.click();
    add.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await wait(50);
    add.click();
    await wait(400);
    expect(count('saveCat') === 1, `saveCat was called ${count('saveCat')} times`);
    expect(stub().cats.length === before + 1, `${stub().cats.length - before} cats were made`);
    expect(location.hash === '#/cat/twice', `ended on ${location.hash}`);
    expect($('.cat-name')?.textContent === 'Twice', 'her page did not open');
    return '1 saveCat, 1 new cat, on her page';
  },

  // Once main has made the cat, the page goes to her even if the list can't
  // be refreshed; ADD is never back on for a cat that exists.
  async 'add-refresh-fails'() {
    await go('#/add');
    type($('#cat-name'), 'Lost');
    stub().quiet = true;                                        // cats:changed gets lost
    api().getCats = async () => { throw ipcError('cats:list', 'no answer'); };
    const add = $('.designer .actions .btn');
    add.click();
    await wait(100);
    expect(count('saveCat') === 1, `saveCat was called ${count('saveCat')} times`);
    expect(location.hash === '#/cat/lost', `stayed on ${location.hash} (ADD ${add.disabled ? 'off' : 'back on'})`);
    expect(!$('.designer'), 'the Add page is still up');
    expect($('#toast').textContent.startsWith('Saved.'), `toast: "${$('#toast').textContent}"`);
    // Her page fills in when the list does arrive.
    stub().quiet = false;
    stub().changed();
    await wait(30);
    expect($('.cat-name')?.textContent === 'Lost', 'her page did not fill in when the list came');
    return 'on her page after a failed refresh; filled in when the list came';
  },

  // An open remove confirm (and the focus in it) survives a cats update that
  // leaves the cat in place, even one that changed her.
  async 'confirm-survives'() {
    await go('#/cat/pumpkin');
    button('REMOVE').click();
    const box = $('.confirm'), keep = button('KEEP', box);
    expect(box && document.activeElement === keep, 'the confirm did not open with KEEP focused');
    reread('pumpkin', { name: 'Pumpkin Pie', rev: 'r2' });   // her folder read again: renamed, a redone pose
    stub().cats.push(stub().user('newbie', 'Newbie', { pattern: 'solid', coat: '#8c8f99' }));
    stub().changed();
    await wait(30);
    expect(box.isConnected, 'the confirm went away');
    expect(document.activeElement === keep, `focus moved to ${document.activeElement?.tagName} "${document.activeElement?.textContent}"`);
    expect($('#rm-q').textContent === "Remove Pumpkin Pie? This deletes the cat's folder.", 'the question kept the old name');
    expect($('.cat-name').textContent === 'Pumpkin Pie', 'the title kept the old name');
    stub().changed();                                          // and an update that changes nothing
    await wait(30);
    expect(box.isConnected && document.activeElement === keep, 'the confirm or its focus went on a second update');
    expect(count('removeCat') === 0, 'removeCat was called');
    keep.click();
    expect(!box.isConnected && document.activeElement === button('REMOVE'), 'KEEP did not close the confirm');
    return 'confirm and focus kept through 2 updates; name updated in place; removeCat not called';
  },

  // A starter's page keeps the focused custom-colour picker and the colour
  // being picked through a cats update that changes her.
  async 'cat-in-place'() {
    await go('#/cat/molly');
    const pick = $('.pick');
    pick.focus();
    pick.value = '#123456';
    pick.dispatchEvent(new Event('input', { bubbles: true }));   // being dragged: not saved yet
    reread('molly', { rev: 'm2' });
    stub().changed();
    await wait(30);
    expect(pick.isConnected, 'the page was rebuilt');
    expect(document.activeElement === pick, `focus moved to ${document.activeElement?.tagName}`);
    expect(pick.value === '#123456', `the colour went back to ${pick.value}`);
    expect(count('setSettings') === 0, 'a colour still being picked was saved');
    pick.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(30);
    expect(count('setSettings') === 1 && stub().settings.cats.molly?.collar === '#123456', 'the picked colour was not saved');
    return 'picker kept its focus and colour; saved only when picked';
  },

  // A user cat's pixel note follows her photos and the look that is on.
  async 'caption-look'() {
    await go('#/cat/pumpkin');
    const note = $('.pixel-box .note');
    expect(note.textContent === 'Used in the Pixel and 3D looks, and in the Photo look until the cat has photos.', `no photos: "${note.textContent}"`);
    const molly = stub().cats.find(c => c.id === 'molly');
    reread('pumpkin', { photos: molly.photos, baseUrl: molly.baseUrl, rev: 'p2' });   // the assistant added photos
    stub().changed();
    await wait(30);
    expect($('.pixel-box .note') === note, 'the page was rebuilt for new photos');
    expect(note.textContent === 'Used in the Pixel and 3D looks. The Pixel look is on now.', `pixel look: "${note.textContent}"`);
    expect($('#photo-h').textContent === 'PHOTO VERSION · 92 poses', `photo box: "${$('#photo-h').textContent}"`);
    stub().tray({ look: 'photo' });
    await wait(30);
    expect(note.textContent === 'Used in the Pixel and 3D looks. The Photo look is on now, so the desktop shows the photos.', `photo look: "${note.textContent}"`);
    stub().tray({ look: '3d' });
    await wait(30);
    expect(note.textContent === 'Used in the Pixel and 3D looks. The 3D look is on now.', `3d look: "${note.textContent}"`);
    return 'note right for no photos, pixel look, photo look and 3D look';
  },

  // The Add page in edit or photos mode says "not here" when the cat goes.
  async 'add-gone'() {
    for (const [hash, id] of [['#/add?edit=pumpkin', 'pumpkin'], ['#/add?photos=b-tom-jerry-b', 'b-tom-jerry-b']]) {
      await go(hash);
      expect($('#panel-pixel'), `${hash}: no Add page`);
      stub().cats.splice(stub().cats.findIndex(c => c.id === id), 1);
      stub().changed();
      await wait(30);
      expect($('.gone h1')?.textContent === 'NOT HERE', `${hash}: still showing the Add page after the cat went`);
      expect(!$('#panel-pixel'), `${hash}: the Add tabs are still there`);
    }
    // A new cat's Add page doesn't care.
    await go('#/add');
    stub().cats.splice(stub().cats.findIndex(c => c.id === 'molly'), 1);
    stub().changed();
    await wait(30);
    expect($('#panel-pixel'), 'a new cat\'s Add page went away');
    expect(count('updateCat') === 0 && count('buildPrompt') === 0, 'updateCat or buildPrompt was called');
    return 'edit and photos modes show NOT HERE; new-cat mode stays';
  },

  // At the window's own size, the patterns that decide the white (and show
  // why) don't make the Add page taller than the others, and neither does
  // what MAKE says.
  async 'add-fits'() {
    expect(innerWidth === 920 && innerHeight === 640, `window is ${innerWidth}×${innerHeight}, not 920×640`);
    await go('#/add');
    const main = $('#page'), row = $('#white-h').parentElement;
    const over = () => main.scrollHeight - main.clientHeight;
    const seen = [];
    for (const p of ['solid', 'tabby', 'calico', 'tortie', 'tuxedo', 'pointed']) {
      radio('pattern', p).click();
      await wait(10);
      seen.push([p, over(), row.offsetHeight]);
    }
    const [, over0, row0] = seen[0];
    const text = seen.map(([p, o, h]) => `${p} ${o}/${h}`).join(', ');
    expect(seen.every(([, o, h]) => o === over0 && h === row0), `overflow/white-row height differ: ${text}`);
    expect(over0 <= 0, `the page scrolls by ${over0} px: ${text}`);
    const said = [];
    for (const words of ['', 'black and white tuxedo', 'black and white tuxedo']) {   // empty, made, no change
      $('#cat-desc').value = words;
      button('MAKE').click();
      await wait(10);
      said.push(`"${$('.designer .note[role=status]').textContent.slice(0, 12)}…" ${over()}`);
      expect(over() <= 0, `after MAKE the page scrolls: ${said.join(', ')}`);
    }
    type($('#cat-desc'), 'ginger');
    expect(!$('.tries').hidden, 'the examples did not come back when the description changed');
    return `no scroll for any pattern (overflow/white-row px: ${text}) or after MAKE (${said.join(', ')})`;
  },

  // The Look control has a 3D option, and choosing it saves '3d'.
  async 'settings-3d'() {
    await go('#/settings');
    expect(radio('look', '3d'), 'no 3D option in the Look control');
    expect(radio('look', '3d').closest('label')?.textContent.includes('3D') || radio('look', '3d').parentElement.textContent.includes('3D'), 'the 3D option is not labelled 3D');
    radio('look', '3d').click();
    await wait(30);
    expect(stub().settings.look === '3d' && radio('look', '3d').checked, 'choosing 3D did not save and show');
    stub().tray({ look: 'pixel' });
    await wait(30);
    expect(radio('look', 'pixel').checked && !radio('look', '3d').checked, 'the tray change did not show');
    return 'Look has a 3D option that saves and follows the tray';
  },

  // Settings tells where steering starts: Ctrl+Alt+K (⌘⌥K on a Mac), or the tray.
  async 'settings-steer'() {
    await go('#/settings');
    const notes = $$('.settings-page .note').map(n => n.textContent);
    const want = `Steer a cat like a game: ${window.petApp.platform === 'darwin' ? '⌘⌥K' : 'Ctrl+Alt+K'}, or from the tray.`;
    expect(notes.includes(want), `no note "${want}" among: ${notes.join(' | ')}`);
    return 'the Settings page says how to steer a cat';
  },

  // The 3D smoothness control shows only in the 3D look, and saves fps3d.
  async 'settings-fps3d'() {
    await go('#/settings');
    stub().tray({ look: 'pixel' });
    await wait(30);
    expect(!radio('fps3d', '60') || !radio('fps3d', '60').offsetParent, 'the smoothness control shows in the pixel look');
    radio('look', '3d').click();
    await wait(30);
    expect(radio('fps3d', '60') && radio('fps3d', '60').offsetParent, 'no smoothness control in the 3D look');
    expect(radio('fps3d', '30').checked, 'the default 30 fps is not shown');
    for (const n of [12, 20, 30, 60]) expect(radio('fps3d', String(n)).parentElement.textContent.includes(`${n} fps`), `option ${n} is not labelled`);
    radio('fps3d', '60').click();
    await wait(30);
    expect(stub().settings.fps3d === 60 && radio('fps3d', '60').checked, 'choosing 60 did not save and show');
    stub().tray({ look: 'photo' });
    await wait(30);
    expect(!radio('fps3d', '60').offsetParent, 'the smoothness control did not hide when the look left 3D');
    return 'smoothness control shows only in 3D and saves fps3d';
  },

  // The cat page's Hat picker and the Settings "Seasonal hats" switch (the page's clock is pinned to Dec 24).
  async hat() {
    await go('#/cat/molly');
    const note = () => $$('.pixel-box .note').map(n => n.textContent).find(t => t.includes('Photo-look cats wear nothing'));
    const picks = $$('input[name="accessory"]');
    expect(picks.map(i => i.getAttribute('aria-label')).join('|') === 'Automatic: a Santa hat Dec 20-26|No hat|Santa hat', `picker options: ${picks.map(i => i.getAttribute('aria-label'))}`);
    expect(radio('accessory', '').checked, 'Auto is not the default');
    expect(note() === 'Auto: wearing the Santa hat for the season. Shown in the Pixel and 3D looks; Photo-look cats wear nothing.', `auto note: "${note()}"`);
    radio('accessory', 'none').click();
    await wait(30);
    expect(stub().settings.cats.molly?.accessory === 'none' && radio('accessory', 'none').checked, 'None did not save');
    expect(note().startsWith('No hat.'), `none note: "${note()}"`);
    radio('accessory', 'santa').click();
    await wait(30);
    expect(stub().settings.cats.molly?.accessory === 'santa' && radio('accessory', 'santa').checked, 'Santa hat did not save');
    expect(note().startsWith('Santa hat on.'), `santa note: "${note()}"`);
    expect(count('setSettings') === 2, `settings changes so far: ${count('setSettings')}`);
    radio('accessory', '').click();
    await wait(30);
    expect(!('accessory' in (stub().settings.cats.molly || {})), 'Auto did not clear the pick');
    await go('#/settings');
    const sw = $('input[role="switch"][aria-label="Seasonal hats"]');
    expect(sw && sw.checked, 'Seasonal hats is missing or not on by default');
    sw.click();
    await wait(30);
    expect(stub().settings.seasonal === false && !sw.checked, 'the switch did not turn seasonal hats off');
    await go('#/cat/molly');
    expect(note().startsWith('Auto is off'), `off note: "${note()}"`);
    return 'hat picker saves auto/none/santa with its note; Seasonal hats switch saves';
  },

  // Two quick changes: main's answer to the first doesn't flip the page back
  // while the second is still on its way.
  async 'settings-race'() {
    await go('#/settings');
    const set = api().setSettings, gates = [];
    api().setSettings = patch => new Promise(res => gates.push(() => res(set(patch))));
    radio('look', 'photo').click();
    radio('look', 'pixel').click();
    expect(radio('look', 'pixel').checked, 'the second click did not show');
    gates.shift()();                      // main takes the first: it tells everyone "photo", then answers
    await wait(30);
    expect(stub().settings.look === 'photo', 'the stub did not take the first change');
    expect(radio('look', 'pixel').checked, "main's answer to the first change flipped the look back to photo");
    gates.shift()();
    await wait(30);
    expect(radio('look', 'pixel').checked && stub().settings.look === 'pixel', 'the second change did not end up shown');
    return 'the newer change stayed shown while it was out';
  },

  // Main refuses a change after the tray changed something else: the window
  // asks main again instead of putting back the copy from before the change.
  async 'settings-error'() {
    await go('#/settings');
    expect(radio('size', 'M').checked, 'size does not start at M');
    let refuse;
    api().setSettings = () => new Promise((_, reject) => { refuse = () => { stub().tray({ size: 'L' }); reject(ipcError('settings:set', 'disk full')); }; });
    const loads = count('getSettings');
    radio('look', 'photo').click();
    expect(radio('look', 'photo').checked, 'the change did not show at once');
    refuse();
    await wait(50);
    expect(count('getSettings') === loads + 1, `getSettings was called ${count('getSettings') - loads} times after the refusal`);
    expect(radio('size', 'L').checked, 'showing a stale copy: size is not what main has (L)');
    expect(radio('look', 'pixel').checked, 'the refused look is still shown');
    expect($('#toast').textContent === "Couldn't save that change.", `toast: "${$('#toast').textContent}"`);
    return 'asked main again, showing its settings (size L, look pixel)';
  },

  // The Updates box: nothing is asked of main until the button is pressed, the
  // button is off while waiting (no double request), and every answer reads right.
  async updates() {
    await go('#/settings');
    await wait(20);
    const msg = $('.upd-msg');
    const check = button('CHECK FOR UPDATES');
    expect(check && msg, 'no Updates box');
    expect($('.upd-box .ver').textContent === 'Version 1.0.1', `version line: "${$('.upd-box .ver').textContent}"`);
    expect(msg.getAttribute('role') === 'status' && msg.getAttribute('aria-live') === 'polite', 'status line is not a polite live region');
    expect(count('checkForUpdates') === 0 && count('openDownloadPage') === 0 && count('installUpdate') === 0, 'main was asked before any click');
    expect(button('OPEN DOWNLOAD PAGE').hidden, 'the download button shows before an answer');
    expect(button('DOWNLOAD AND INSTALL').hidden, 'the install button shows before an answer');

    let calls = 0, answer, release;
    api().checkForUpdates = () => { calls++; return new Promise(r => { release = () => r(answer); }); };
    const answers = [];
    for (const [reply, text, shows] of [
      [{ status: 'current', current: '1.0.1', latest: '1.0.1' }, 'You have the latest version.', false],
      [{ status: 'available', current: '1.0.1', latest: '1.1.0' }, 'Version 1.1.0 is available.', true],
      [{ status: 'error', current: '1.0.1', latest: null }, "Couldn't check for updates. Check your internet connection and try again.", false],
    ]) {
      answer = reply;
      check.click();
      expect(msg.textContent === 'Checking...' && check.disabled, 'not waiting after the click');
      check.click();   // a disabled button ignores this
      release();
      await wait(20);
      expect(msg.textContent === text, `status "${msg.textContent}", wanted "${text}"`);
      expect(!check.disabled, 'the button stayed off');
      expect(button('OPEN DOWNLOAD PAGE').hidden === !shows, `download button hidden=${button('OPEN DOWNLOAD PAGE').hidden} for ${reply.status}`);
      answers.push(reply.status);
    }
    expect(calls === 3, `${calls} requests for 3 clicks`);
    api().checkForUpdates = () => Promise.reject(ipcError('updates:check', 'boom'));
    check.click();
    await wait(20);
    expect(msg.textContent.startsWith("Couldn't check"), 'a rejected call did not read as an error');

    // Download and install: offered only when main can install this copy.
    api().checkForUpdates = async () => ({ status: 'available', current: '1.0.1', latest: '1.1.0', canInstall: false, how: null });
    check.click();
    await wait(20);
    expect(button('DOWNLOAD AND INSTALL').hidden && !button('OPEN DOWNLOAD PAGE').hidden, 'install offered to a copy that cannot install');
    expect($('.upd-note').hidden, 'an install note without an install button');
    api().checkForUpdates = async () => ({ status: 'available', current: '1.0.1', latest: '1.1.0', canInstall: true, how: 'restart' });
    const endings = [];
    for (const [reply, text, buttonsBack] of [
      [{ status: 'error', reason: 'checksum' }, "The download didn't match the checksum GitHub lists for it, so it was deleted. Try again, or use the download page.", true],
      [{ status: 'error', reason: 'download' }, "Couldn't download the update. Check your internet connection and try again.", true],
      [{ status: 'error' }, "Couldn't install the update. Try the download page instead.", true],
      [{ status: 'error', reason: 'busy' }, 'The update is already downloading. It installs when the download finishes.', true],
      [{ status: 'opened', how: 'deb' }, 'The update is open in your software installer. Install it there, then open DesktopPet again.', true],
      [{ status: 'restarting' }, 'Installing. DesktopPet will close and start again in a moment.', false],
    ]) {
      check.click();
      await wait(20);
      const install = button('DOWNLOAD AND INSTALL');
      expect(!install.hidden, 'no install button for an update this copy can install');
      expect($('.upd-note').textContent === 'Downloads it from GitHub, checks it, installs it and starts DesktopPet again.' && !$('.upd-note').hidden, `install note: "${$('.upd-note').textContent}"`);
      let progress = null, release;
      api().onUpdateProgress = f => { progress = f; return () => { progress = null; }; };
      api().installUpdate = () => new Promise(r => { release = () => r(reply); });
      install.click();
      expect(msg.textContent === 'Downloading the update...' && install.disabled && check.disabled, 'not downloading after the click');
      install.click();   // a disabled button ignores this
      progress({ received: 37, total: 100 });
      expect($('.upd-pct').textContent === '37%' && !$('.upd-pct').hidden, `progress reads "${$('.upd-pct').textContent}"`);
      progress({ phase: 'installing' });
      expect(msg.textContent === 'Installing the update...' && $('.upd-pct').hidden, 'the install step is not shown');
      release();
      await wait(20);
      expect(msg.textContent === text, `after ${JSON.stringify(reply)}: "${msg.textContent}"`);
      expect(progress === null, 'still listening for progress after the answer');
      expect($('.upd-pct').hidden, 'the percentage stayed up');
      expect(check.disabled === !buttonsBack, `buttons ${check.disabled ? 'off' : 'on'} after ${reply.status}`);
      if (reply.status === 'opened') expect(button('DOWNLOAD AND INSTALL').hidden, 'install still offered after the installer opened');
      endings.push(reply.reason || reply.status);
    }
    return 'idle until clicked, one request per click, ' + answers.join('/') + ', a rejection read right; install: ' + endings.join('/');
  },

  // Main doesn't answer at start (the first getCats fails): an error panel
  // with RETRY, which starts the window.
  async 'startup-retry'() {
    const panel = $('.start-failed');
    expect(panel, `no error panel; the page shows "${$('#page').textContent.slice(0, 60)}"`);
    expect(panel.querySelector('code').textContent === 'no answer', `error text: "${panel.querySelector('code').textContent}"`);
    expect(document.activeElement === button('RETRY'), 'RETRY is not focused');
    button('RETRY').click();
    await wait(60);
    expect(!$('.start-failed'), 'the error panel is still up');
    expect($('.cats-page') && $$('.cat-card').length === stub().cats.length, 'RETRY did not show the cats');
    expect(count('getCats') === 2, `getCats was called ${count('getCats')} times`);
    return 'error panel, then RETRY showed the cats';
  },

  // Help box: nothing is asked of main until a button is pressed; the text shown is what is copied;
  // backup and restore say what happened; reset asks first (with the exact words) and only then resets.
  async help() {
    await go('#/settings');
    expect(count('getDiagnostics') === 0 && count('copyText') === 0 && count('exportBackup') === 0, 'help was asked of main before any click');
    button('SHOW DIAGNOSTICS').click();
    await wait(60);
    const text = $('.diag-text')?.textContent || '';
    expect(text.includes('App version: 1.5.0') && /Cats: \d+ \(\d+ shown\)/.test(text), 'diagnostics text is missing its facts');
    expect(!text.includes('Pumpkin') && !text.includes('Tom') && !text.includes('you\\') && !/Users/.test(text), 'diagnostics text holds a cat name or a user path');
    expect(text.includes('~\\AppData'), 'the home folder was not replaced by ~');
    const said = $('.help-box .note[role=status]').textContent;
    expect(said.includes("Home folder, your user name and your cats' names are replaced. Read it before you send it.") && !said.includes('no names'), `diagnostics note: "${said}"`);
    button('COPY').click();
    await wait(30);
    expect(window.copied === text, 'COPY did not copy exactly the text shown');

    button('BACK UP…').click();
    await wait(30);
    const bmsg = () => $$('.help-box .note[role=status]')[1].textContent;
    expect(bmsg() === 'Saved 2 cats; 1 cat left out because it has a problem.', `export message: "${bmsg()}"`);
    api().importBackup = async () => ({ status: 'error', reason: 'this is not a DesktopPet backup' });
    button('RESTORE…').click();
    await wait(30);
    expect(bmsg() === "Couldn't restore: this is not a DesktopPet backup", `restore error: "${bmsg()}"`);
    api().importBackup = async () => ({ status: 'cancelled' });
    button('RESTORE…').click();
    await wait(30);
    expect(bmsg() === '', `a cancelled restore said "${bmsg()}"`);

    const detail = "This puts every setting back to its default, shows all your cats again and brings them back if they were paused. Your cats and photos are not touched. This PC's Start with Windows and screen choice are kept as they are.";
    button('RESET SETTINGS').click();
    expect(count('resetSettings') === 0 && $('#reset-q') && !$('#reset-q').hidden, 'RESET did not ask first');
    expect($('#reset-q').textContent === detail, `reset question: "${$('#reset-q').textContent}"`);
    button('CANCEL').click();
    expect(count('resetSettings') === 0 && $('#reset-q').hidden, 'CANCEL reset the settings or left the question up');
    radio('look', '3d').click(); radio('reduceMotion', 'on').click();
    await wait(30);
    button('RESET SETTINGS').click(); button('YES, RESET').click();
    await wait(40);
    expect(count('resetSettings') === 1 && stub().settings.look === 'pixel' && radio('reduceMotion', 'auto').checked, 'reset did not restore the defaults');
    return 'diagnostics shown then copied as shown; export names left-out cats; restore error shown; reset asks first with the exact words';
  },

  // The Cats page banner follows main's `away` events: the countdown text ticks, the buttons call main,
  // pause wins, and each cat's line says "out of the way".
  async 'away-banner'() {
    await go('#/cats');
    const ban = () => $$('.banner').filter(b => !b.hidden).map(b => [...b.children].map(c => c.textContent.trim()).join(' '));
    await wait(30);
    expect(ban().length === 0, `a banner showed with nothing wrong: ${ban()}`);
    expect($$('.banner[role=status]').length === 2, 'the away banners are not live regions');
    stub().away({ reasons: { hide: true }, backLabel: 'back in 14 min', hideUntil: Date.now() + 14 * 60e3 });
    expect(ban().join('|') === 'OUT OF THE WAY - back in 14 min BRING THEM BACK', `hidden banner: ${ban()}`);
    stub().away({ backLabel: 'back in 13 min' });
    expect(ban().join('|') === 'OUT OF THE WAY - back in 13 min BRING THEM BACK', `after a tick: ${ban()}`);
    await wait(1100);   // the stub's status report
    expect(card('Ciggy').querySelector('.status').textContent === 'out of the way', `status: "${card('Ciggy').querySelector('.status').textContent}"`);
    button('BRING THEM BACK').click();
    await wait(30);
    expect(count('comeBack') === 1 && ban().length === 0, `BRING THEM BACK: ${count('comeBack')} calls, banners ${ban()}`);
    stub().away({ reasons: { presenting: true } });
    expect(ban().join('|') === 'STEPPED OUT: presentation or full-screen game SHOW THEM ANYWAY', `presenting banner: ${ban()}`);
    button('SHOW THEM ANYWAY').click();
    await wait(30);
    expect(count('showAnyway') === 1 && ban().length === 0, `SHOW THEM ANYWAY: ${count('showAnyway')} calls, banners ${ban()}`);
    stub().away({ reasons: { presenting: false }, override: false });
    stub().tray({ paused: true });
    stub().away({ reasons: { hide: true, pause: true }, backLabel: 'back in 9 min' });
    await wait(30);
    expect(ban().length === 1 && ban()[0].startsWith('PAUSED'), `paused and hidden together: ${ban()}`);
    return 'banner shows hidden countdown and stepped out, ticks on away events, buttons call comeBack/showAnyway, paused wins';
  },

  // Settings: Reduce motion saves, Hide in presentations shows only where presentations can be detected,
  // and the energy note is the honest one.
  async 'settings-motion'() {
    await go('#/settings');
    await wait(30);
    expect(radio('reduceMotion', 'auto').checked, 'AUTO is not the default');
    for (const [v, spoken] of [['auto', 'Follow my system'], ['on', 'Always reduce motion'], ['off', 'Never reduce motion']]) expect(radio('reduceMotion', v).getAttribute('aria-label') === spoken, `option ${v} is not labelled "${spoken}"`);
    radio('reduceMotion', 'on').click();
    await wait(30);
    expect(stub().settings.reduceMotion === 'on' && radio('reduceMotion', 'on').checked, 'ON did not save');
    stub().tray({ reduceMotion: 'off' });
    await wait(30);
    expect(radio('reduceMotion', 'off').checked, 'a change from the tray did not show');
    const sw = $('input[role="switch"][aria-label="Hide in presentations"]');
    expect(sw && sw.offsetParent && sw.checked, 'Hide in presentations is missing or off by default');
    sw.click();
    await wait(30);
    expect(stub().settings.hideInPresentations === false, 'Hide in presentations did not save');
    const notes = $$('.settings-page .note').map(n => n.textContent);
    expect(notes.includes('Paused when the PC sleeps, and on Windows and macOS also while the screen is locked. The cats move at a lower frame rate on battery (within a minute of unplugging on Windows, and on Linux where the system reports battery status).'), 'the energy note is missing');
    expect(!notes.some(t => /screen (is )?off/i.test(t)), 'a note claims something about the screen being off');
    expect($$('.switch-row small').some(s => s.textContent === 'Hides every cat until you turn it off.'), 'the Pause hint changed');
    stub().away({ presentingSupported: false });
    await wait(10);
    expect(!sw.offsetParent, 'Hide in presentations still shows where presentations cannot be detected');
    return 'reduce motion saves and follows the tray; Hide in presentations only when supported; energy note and Pause hint';
  },

  // help.js answers failures as { status: 'error' }: the Help box must say so, never "[object Object]", "Copied." or "back to defaults".
  async 'help-errors'() {
    await go('#/settings');
    button('SHOW DIAGNOSTICS').click();
    await wait(60);
    const said = () => $$('.help-box .note[role=status]').map(n => n.textContent);
    expect(said()[0] === "Couldn't gather the diagnostics." && $('.diag-text').hidden && button('COPY').hidden, `failed diagnostics: ${said()}`);
    const diag = api().getDiagnostics;
    api().getDiagnostics = async () => 'some text';
    button('SHOW DIAGNOSTICS').click();
    await wait(60);
    button('COPY').click();
    await wait(30);
    expect(said()[0].startsWith("Couldn't copy"), `failed copy said: "${said()[0]}"`);
    api().getDiagnostics = diag;
    stub().tray({ look: '3d' });
    button('RESET SETTINGS').click(); button('YES, RESET').click();
    await wait(40);
    expect(said()[2] === "Couldn't reset the settings." && stub().settings.look === '3d', `failed reset said: "${said()[2]}"`);
    expect(document.activeElement === button('RESET SETTINGS'), 'focus was lost after answering the reset question');
    return 'failed diagnostics, copy and reset each say so; focus returns to RESET SETTINGS';
  },
};

// Before the app starts.
const SETUPS = {
  'startup-retry'() {
    const get = window.petApp.getCats;
    let first = true;
    window.petApp.getCats = (...a) => {
      const answer = get(...a);
      if (!first) return answer;
      first = false;
      return answer.then(() => { throw ipcError('cats:list', 'no answer'); });
    };
  },
  // Screenshot of the start-up error panel: main never answers.
  'start-failed'() {
    window.petApp.getCats = () => Promise.reject(ipcError('cats:list', 'no answer'));
  },
};

const errors = [];
export function setup(name) {
  addEventListener('error', e => errors.push(e.message));
  addEventListener('unhandledrejection', e => errors.push(String(e.reason?.message ?? e.reason)));
  SETUPS[name]?.();
}

function report(name, line) {
  const out = document.createElement('pre');
  out.id = 'check';
  out.textContent = `CHECK ${name}: ${line}`.replace(/\s+/g, ' ');
  document.body.append(out);
}

export async function run(name) {
  let line;
  try {
    expect(Object.hasOwn(CHECKS, name), 'no such check');
    const detail = await CHECKS[name]();
    expect(!errors.length, `uncaught error: ${errors[0]}`);
    line = `PASS ${detail}`;
  } catch (err) {
    line = `FAIL ${err instanceof Fail ? err.message : err?.stack || err}`;
  }
  report(name, line);
}

// The app module itself failed (a load error, or an error escaping its start).
export function fail(name, why) { if (name) report(name, `FAIL ${why}`); }

// Screenshot states (tools/app-preview.html?shot=<name>).
const SHOTS = {
  // The Settings page after pressing CHECK FOR UPDATES (?update=current|available|error|slow picks the answer).
  async updates() {
    await go('#/settings');
    for (let i = 0; i < 50 && !button('CHECK FOR UPDATES'); i++) await wait(50);
    button('CHECK FOR UPDATES').click();
  },
  // Settings page, Help box: the diagnostics showing (?shot=help-reset: the reset question; help-saved: backup message).
  async help() {
    await go('#/settings');
    button('SHOW DIAGNOSTICS').click();
    await wait(60);
    $('.help-box').scrollIntoView();
  },
  async 'help-reset'() {
    await go('#/settings');
    button('RESET SETTINGS').click();
    await wait(30);
    $('.help-box').scrollIntoView();
  },
  async 'help-saved'() {
    await go('#/settings');
    button('BACK UP…').click();
    await wait(30);
    $('.help-box').scrollIntoView();
  },
  async 'settings-top'() { await go('#/settings'); },
  async 'add-make'() {
    await go('#/add');
    type($('#cat-name'), 'Domino');
    $('#cat-desc').value = 'black and white tuxedo, green eyes';
    button('MAKE').click();
  },
  async 'add-ai'() {
    await go('#/add');
    type($('#cat-name'), 'Biscuit');
    $('#tab-ai').click();
    button('PICK FOLDER…').click();
  },
};
export async function shot(name) { await SHOTS[name]?.(); }
