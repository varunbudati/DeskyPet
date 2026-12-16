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

  // Coat presets: a button per coat, each named; one click sets the pickers and
  // the saved design; collar and fur length survive; UNDO takes the coat back;
  // SURPRISE gives a valid cat; a saved cat's edit page has no strip.
  async presets() {
    await go('#/add');
    type($('#cat-name'), 'Preset');
    const btns = $$('.preset').filter(b => !b.classList.contains('surprise'));
    expect(btns.length === 11, `${btns.length} preset buttons, not 11`);
    expect(btns.every(b => /coat$/.test(b.getAttribute('aria-label')) && b.querySelector('canvas')), 'a preset has no name or thumbnail');
    const named = n => btns.find(b => b.getAttribute('aria-label') === `${n} coat`);
    const undo = $('.presets-box .undo');
    expect(undo && getComputedStyle(undo).visibility === 'hidden', 'UNDO shows before any coat was chosen');
    radio('collar', '#cc2a30').click();
    radio('fur', 'short').click();
    named('Siamese').click();
    expect(radio('pattern', 'pointed').checked, 'pattern did not become pointed');
    expect(radio('eyes', '#4f8fd6').checked, 'eyes did not become blue');
    expect(radio('fur', 'short').checked, 'Siamese changed the fur length');
    expect(named('Siamese').getAttribute('aria-pressed') === 'true', 'the chosen preset is not marked');
    expect($('.presets-box [role=status]').textContent.includes('Siamese'), 'no announcement');
    named('Calico').click();
    expect(radio('pattern', 'calico').checked && radio('white', 'chestSocks').checked, 'calico did not set pattern and white');
    expect(named('Siamese').getAttribute('aria-pressed') === 'false', 'the old preset is still marked');
    expect(radio('collar', '#cc2a30').checked && radio('fur', 'short').checked, 'the collar or fur was changed by a preset');
    expect(getComputedStyle(undo).visibility === 'visible', 'no UNDO after a coat');
    undo.click();
    expect(radio('pattern', 'pointed').checked && named('Siamese').getAttribute('aria-pressed') === 'true', 'UNDO did not bring back the Siamese coat');
    // A hand edit after a coat: UNDO is gone (it would throw the edit away too).
    named('Tuxedo').click();
    radio('eyes', '#4f8fd6').click();
    expect(getComputedStyle(undo).visibility === 'hidden', 'UNDO still shows after a hand edit');
    named('Calico').click();
    undo.focus();
    undo.click();
    expect(document.activeElement && document.activeElement.closest('.presets'), 'focus was lost when UNDO hid itself');
    expect(radio('pattern', 'tuxedo').checked && radio('eyes', '#4f8fd6').checked, 'UNDO did not restore the design before Calico');
    named('Siamese').click();
    $('.preset.surprise').click();
    await wait(20);
    expect($$('.designer input:checked').length >= 5, 'the pickers lost their choice after SURPRISE');
    expect(radio('collar', '#cc2a30').checked && radio('fur', 'short').checked, 'SURPRISE changed the collar or fur');
    named('Tuxedo').click();
    button('ADD Preset').click();
    await wait(200);
    const saved = window.calls.saveCat.at(-1)[0].pixel;
    expect(saved.pattern === 'tuxedo' && saved.white === 'chestSocks' && saved.collar === '#cc2a30' && saved.fur === 'short', `saved ${JSON.stringify(saved)}`);
    await go('#/add?edit=b-tom-jerry-b');
    expect($('#panel-pixel') && !$('.preset'), 'the edit page of a saved cat shows the coat strip (or no designer)');
    return 'eleven named presets set pattern, colours, white and eyes; collar and fur stay; undo works; surprise works; no strip when editing';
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

  // The Photo page: the picture is made from the cats' own state (stubbed here, as main sends it), follows the
  // backdrop, shape and corner mark; Save/Copy send real PNG bytes (Copy is opaque, Save keeps the transparency);
  // a gone cat is left out; with nobody out it says so and sends nothing; leaving the page frees the decoded pictures.
  async photo() {
    const alphaOf = async (bytes, x, y) => {
      const im = new Image();
      im.src = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
      await new Promise((res, rej) => { im.onload = res; im.onerror = () => rej(new Error('the saved bytes are not a picture')); });
      const c = Object.assign(document.createElement('canvas'), { width: im.naturalWidth, height: im.naturalHeight }).getContext('2d');
      c.drawImage(im, 0, 0);
      return [...c.getImageData(x, y, 1, 1).data];
    };
    const view = () => $('.photo-view');
    const ready = async () => { for (let i = 0; i < 80 && view()?.hidden !== false; i++) await wait(50); };
    const all = () => [...view().getContext('2d').getImageData(0, 0, view().width, view().height).data].join();
    stub().tray({ look: 'photo' });
    await go('#/photo');
    await ready();
    expect(view() && !view().hidden, 'no picture shown');
    expect(view().width === 1200 && view().height === 630, `picture is ${view().width}x${view().height}, not 1200x630`);
    expect(count('photoState') === 1, `photoState was asked ${count('photoState')} times`);
    const px = (x = 10, y = 10) => [...view().getContext('2d').getImageData(x, y, 1, 1).data];
    const studio = px();
    const corner = () => [...view().getContext('2d').getImageData(view().width - 240, view().height - 60, 230, 50).data].join();
    const markOn = corner();
    const sw = $$('input[type=checkbox]').find(i => i.closest('.switch-row')?.textContent.includes('mark'));
    expect(sw && sw.checked, 'the DesktopPet mark is not on by default');
    sw.click(); await wait(30);
    expect(corner() !== markOn, 'the mark switch changed nothing');
    sw.click(); await wait(30);
    radio('photo-backdrop', 'clear').click(); await wait(30);
    expect(px()[3] === 0, 'the transparent backdrop is not see-through');
    button('SAVE…').click();
    for (let i = 0; i < 400 && !window.saved; i++) await wait(50);
    expect(window.saved?.png && window.saved.size > 500, `save: ${JSON.stringify(window.saved)}`);
    expect((await alphaOf(window.savedBytes, 10, 10))[3] === 0, 'SAVE lost the transparency');
    button('COPY').click();
    for (let i = 0; i < 400 && !window.copiedPhoto; i++) await wait(50);
    expect(window.copiedPhoto?.png && window.copiedPhoto.size > 500, `copy: ${JSON.stringify(window.copiedPhoto)}`);
    const flat = await alphaOf(window.copiedBytes, 10, 10);
    expect(flat[3] === 255 && flat[0] === 255 && flat[1] === 255 && flat[2] === 255, `COPY is not opaque white where the backdrop is clear: ${flat}`);
    radio('photo-backdrop', 'pixel').click(); await wait(30);
    expect(px()[3] === 255 && px().join() !== studio.join(), 'the pixel room did not replace the studio');
    radio('photo-shape', 'square').click(); await wait(30);
    expect(view().width === 1080 && view().height === 1080, `square is ${view().width}x${view().height}`);
    expect(count('photoState') === 1, 'changing the backdrop or shape took a new photo');
    expect(count('savePhoto') === 1 && count('copyPhoto') === 1, 'Save or Copy was sent more than once');
    // 3D: drawn as 3D, or as pixel with a note when this browser has no WebGL
    stub().tray({ look: '3d' });
    button('TAKE A NEW PHOTO').click();
    for (let i = 0; i < 60 && count('photoState') < 2; i++) await wait(50);
    await wait(600);
    const note = $('.photo-note').textContent;
    expect(!view().hidden && (note === '' || note.includes("3D isn't available")), `3D photo: hidden=${view().hidden}, note "${note}"`);
    // A cat that left the desktop (gone) is not in the picture: the same picture as without her.
    stub().tray({ look: 'pixel' });
    stub().photoMode = 'pair';
    button('TAKE A NEW PHOTO').click(); await wait(300);
    const two = all();
    stub().photoMode = 'gone';
    button('TAKE A NEW PHOTO').click(); await wait(300);
    expect(all() === two, 'a cat that is gone is in the picture');
    // Nobody out: the empty state, and nothing can be saved.
    stub().photoMode = 'none';
    button('TAKE A NEW PHOTO').click(); await wait(150);
    expect(view().hidden && $('.photo-empty').textContent === 'No cats are out' && !$('.photo-empty').hidden, 'no empty message');
    expect(button('SAVE…').disabled && button('COPY').disabled, 'Save or Copy is on with no photo');
    // Leaving the page lets go of the decoded pictures.
    stub().photoMode = 'pair';
    stub().tray({ look: 'photo' });
    button('TAKE A NEW PHOTO').click(); await wait(500);
    const booth = await import('../src/renderer/app/booth.mjs');
    expect(booth.imageCount() > 0, 'a photo-look picture decoded nothing');
    await go('#/cats');
    expect(booth.imageCount() === 0, `${booth.imageCount()} decoded pictures kept after leaving the page`);
    expect($$('a.btn').some(a => a.getAttribute('href') === '#/photo' && a.textContent === 'TAKE A PHOTO'), 'no TAKE A PHOTO button on the Cats page');
    return 'draws 1200x630 and 1080x1080, three backdrops, mark switch, Save keeps alpha and Copy is opaque, gone cat left out, empty state, images freed';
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
    const note = () => $$('.pixel-box .note').map(n => n.textContent).find(t => t.includes('A cat drawn from photos wears nothing'));
    const picks = $$('input[name="accessory"]');
    expect(picks.map(i => i.getAttribute('aria-label')).join('|') === 'Automatic: a Santa hat Dec 20-26 and a party hat on Dec 31|No accessory|Santa hat|Party hat|Bow|Bandana|Glasses', `picker options: ${picks.map(i => i.getAttribute('aria-label'))}`);
    expect(radio('accessory', '').checked, 'Auto is not the default');
    expect(note() === 'Auto: wearing the Santa hat for the season. Shown in the Pixel and 3D looks. A cat drawn from photos wears nothing; with no photos she is pixel art in the Photo look and wears it.', `auto note: "${note()}"`);
    radio('accessory', 'none').click();
    await wait(30);
    expect(stub().settings.cats.molly?.accessory === 'none' && radio('accessory', 'none').checked, 'None did not save');
    expect(note().startsWith('No accessory.'), `none note: "${note()}"`);
    radio('accessory', 'santa').click();
    await wait(30);
    expect(stub().settings.cats.molly?.accessory === 'santa' && radio('accessory', 'santa').checked, 'Santa hat did not save');
    expect(note().startsWith('Santa hat on.'), `santa note: "${note()}"`);
    expect(count('setSettings') === 2, `settings changes so far: ${count('setSettings')}`);
    for (const [v, name] of [['party', 'Party hat'], ['bow', 'Bow'], ['bandana', 'Bandana'], ['glasses', 'Glasses']]) {
      radio('accessory', v).click();
      await wait(30);
      expect(stub().settings.cats.molly?.accessory === v && radio('accessory', v).checked, `${name} did not save`);
      expect(note().startsWith(`${name} on.`), `${v} note: "${note()}"`);
    }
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

  // New Year's Eve (the page's clock is pinned to Dec 31): Auto says party hat.
  async 'hat-party'() {
    await go('#/cat/molly');
    const note = $$('.pixel-box .note').map(n => n.textContent).find(t => t.includes('A cat drawn from photos wears nothing'));
    expect(note === 'Auto: wearing the party hat for the season. Shown in the Pixel and 3D looks. A cat drawn from photos wears nothing; with no photos she is pixel art in the Photo look and wears it.', `Dec 31 auto note: "${note}"`);
    return 'Auto on Dec 31 names the party hat';
  },

  // HER SIZE on a cat's page: a slider 70-130% in steps of 5; dragging only moves the number, letting go saves her factor
  // through the settings change; 100% is not stored; a change from the tray shows; the row adds little to a cat page that already scrolls (the Add page's one-screen guard is add-fits).
  async 'cat-size'() {
    const over = [];
    for (const id of ['molly', 'pumpkin']) {
      await go(`#/cat/${id}`);
      await wait(30);
      const r = $('#cat-size'), out = $('.size-val');
      expect(r && r.offsetParent, `${id}: the size slider is missing`);
      expect(r.min === '0.7' && r.max === '1.3' && r.step === '0.05' && r.value === '1', `${id}: range ${r.min}-${r.max} step ${r.step} value ${r.value}`);
      expect(out.textContent === '100%', `${id}: reads "${out.textContent}"`);
      expect(r.getAttribute('aria-labelledby') === 'size-h' && $('#size-h').textContent === 'HER SIZE', `${id}: the slider has no name`);
      expect(r.list && r.list.options.length === 5, `${id}: ticks`);
      const before = count('setSettings');
      r.value = '1.15';
      r.dispatchEvent(new Event('input', { bubbles: true }));
      expect(out.textContent === '115%' && count('setSettings') === before, `${id}: dragging saved or did not move the number`);
      r.dispatchEvent(new Event('change', { bubbles: true }));
      await wait(30);
      expect(count('setSettings') === before + 1 && stub().settings.cats[id]?.size === 1.15, `${id}: 115% did not save (${JSON.stringify(stub().settings.cats[id])})`);
      expect(r.value === '1.15' && out.textContent === '115%', `${id}: shows ${r.value} / ${out.textContent} after saving`);
      stub().tray({ cats: { [id]: { ...stub().settings.cats[id], size: 0.7 } } });
      await wait(30);
      expect(r.value === '0.7' && out.textContent === '70%', `${id}: the tray's change shows ${r.value} / ${out.textContent}`);
      r.value = '1';
      r.dispatchEvent(new Event('change', { bubbles: true }));
      await wait(30);
      expect(!('size' in (stub().settings.cats[id] || {})), `${id}: 100% was stored`);
      const pg = $('#page'), field = $('.size-field');
      const withRow = pg.scrollHeight - pg.clientHeight;
      field.hidden = true; const without = pg.scrollHeight - pg.clientHeight; field.hidden = false;
      expect(withRow - Math.max(without, 0) <= 90, `${id}: the row adds ${withRow - Math.max(without, 0)} px (page scrolls ${withRow} px, ${without} without it)`);
      over.push(`${id} ${withRow}/${Math.max(without, 0)}`);
    }
    return `slider 70-130% saves on release, 100% clears it, follows the tray; the row adds at most 90 px to a page that scrolls anyway (scroll with/without: ${over.join(', ')})`;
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
    expect($$('.away-banner, .present-banner').length === 2 && $$('.banner[role]').length === 0 && $('#announce'), 'the away banners must not be live regions themselves (the shared #announce region says them once)');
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

  // Settings: Shadows is a switch, on by default, that saves and follows the tray; Snow in winter is a switch too (on = Auto, off = Off).
  async 'settings-shadows'() {
    await go('#/settings');
    await wait(30);
    const sw = $('input[role="switch"][aria-label="Shadows"]');
    expect(sw && sw.offsetParent, 'the Shadows switch is missing');
    expect(sw.checked && stub().settings.shadows !== false, 'Shadows is not on by default');
    sw.click();
    await wait(30);
    expect(stub().settings.shadows === false && !sw.checked, 'turning Shadows off did not save');
    stub().tray({ shadows: true });
    await wait(30);
    expect(sw.checked, 'a change from the tray did not show');
    sw.click();
    await wait(30);
    expect(stub().settings.shadows === false, 'Shadows did not save a second time');
    expect($$('.switch-row small').some(s => /shadow under each cat/.test(s.textContent)), 'the Shadows hint is missing');
    return 'Shadows: on by default, saves off, follows the tray, has a hint';
  },
  async 'settings-snow'() {
    await go('#/settings');
    await wait(30);
    const sw = $('input[role="switch"][aria-label="Snow in winter"]');
    expect(sw && sw.offsetParent, 'the Snow in winter switch is missing');
    expect(sw.checked && (stub().settings.snow ?? 'auto') === 'auto', 'Snow is not Auto by default');
    sw.click();
    await wait(30);
    expect(stub().settings.snow === 'off' && !sw.checked, 'Off did not save snow: off');
    sw.click();
    await wait(30);
    expect(stub().settings.snow === 'auto' && sw.checked, 'On did not save snow: auto');
    stub().tray({ snow: 'off' });
    await wait(30);
    expect(!sw.checked, 'a saved Off did not show');
    expect($$('.switch-row small').some(s => /December to February/.test(s.textContent)), 'the snow hint is missing');
    return 'Snow in winter: Auto by default, Off and Auto save, a stored Off shows';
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

  // Keyboard and screen-reader basics on every page: each control has a name, a page change puts focus on
  // a page area named after the page's CURRENT heading (also after the page re-renders in place), the live
  // regions (toast, errors, messages) are rendered even when empty, because a region that appears together
  // with its text is often not announced, the away banners are also said in an always-rendered region,
  // and every page has exactly one h1.
  async a11y() {
    const nameOf = el => {
      const labelled = el.getAttribute('aria-labelledby');
      if (labelled) return labelled.split(/\s+/).map(i => document.getElementById(i)?.textContent ?? '').join(' ').trim();
      return (el.getAttribute('aria-label') || [...(el.labels || [])].map(l => l.textContent).join(' ') || el.getAttribute('title') || el.textContent || '').trim();
    };
    // the page area's accessible name, the way a screen reader computes it
    const pageName = () => nameOf($('#page'));
    const h1Text = () => $('#page h1')?.textContent.trim();
    const pages = ['#/cats', '#/cat/pumpkin', '#/cat/b-tom-jerry-b', '#/add', '#/add?photos=pumpkin', '#/add?edit=pumpkin', '#/settings', '#/add?edit=nobody'];
    let controls = 0, regions = 0;
    for (const hash of pages) {
      await go(hash === '#/settings' ? '#/cats' : '#/settings'); await go(hash); await wait(60);
      expect(document.activeElement === $('#page'), `${hash}: focus is on ${document.activeElement?.tagName}, not the page area`);
      expect($$('#page h1').length === 1, `${hash}: ${$$('#page h1').length} h1 on the page`);
      expect(h1Text() && pageName() === h1Text(), `${hash}: page area is named "${pageName()}", heading says "${h1Text()}"`);
      for (const el of $$('a[href], button, input, select, textarea, [role="img"], canvas:not([aria-hidden])')) {
        if (el.closest('[hidden]') || !el.getClientRects().length) continue;
        controls++;
        expect(nameOf(el), `${hash}: <${el.tagName.toLowerCase()}${el.type ? ' ' + el.type : ''} class="${el.className}"> has no accessible name`);
      }
      for (const el of $$('[role="status"], [role="alert"], [aria-live]')) {
        if (el.closest('[hidden]')) continue;   // the tab that isn't open; the away banners (announced below)
        regions++;
        expect(el.getClientRects().length > 0 && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden',
          `${hash}: live region <${el.tagName.toLowerCase()} class="${el.className}"> is not rendered while empty`);
      }
    }
    // Settings: one h1 (the page has no visible title) and its status lines (updates, backup, reset, diagnostics) are rendered.
    await go('#/settings'); await wait(40);
    expect(h1Text() === 'SETTINGS', `settings h1: ${$$('#page h1').map(x => x.textContent)}`);
    const settingsRegions = $$('#page [role="status"]');
    expect(settingsRegions.length >= 4 && settingsRegions.every(r => r.getClientRects().length > 0), `settings has ${settingsRegions.length} status lines, some not rendered`);

    // The name follows the heading when the page is rebuilt in place.
    await go('#/cat/pumpkin'); await wait(40);
    const before = h1Text();
    reread('pumpkin', { name: 'Gourd' });
    stub().changed(); await wait(40);
    expect(h1Text() !== before, `the heading did not change after a rename: "${h1Text()}"`);
    expect(pageName() === h1Text(), `after a rename the page is named "${pageName()}", heading says "${h1Text()}"`);
    stub().cats.splice(stub().cats.findIndex(c => c.id === 'pumpkin'), 1);
    stub().changed(); await wait(40);
    expect(h1Text() === 'NOT HERE' && pageName() === 'NOT HERE', `cat page, cat gone: named "${pageName()}", heading "${h1Text()}"`);
    await go('#/add?photos=b-tom-jerry-b'); await wait(40);
    expect(pageName() === h1Text(), `edit page named "${pageName()}", heading "${h1Text()}"`);
    stub().cats.splice(stub().cats.findIndex(c => c.id === 'b-tom-jerry-b'), 1);
    stub().changed(); await wait(40);
    expect(h1Text() === 'NOT HERE' && pageName() === 'NOT HERE', `add page, cat gone: named "${pageName()}", heading "${h1Text()}"`);

    // The away banners come and go with `hidden`, which a screen reader may miss: their words are also put in an
    // always-rendered polite region.
    await go('#/cats'); await wait(40);
    const say = $('#announce');
    expect(say && say.getAttribute('role') === 'status' && say.getAttribute('aria-live') === 'polite' && say.getClientRects().length > 0, 'no rendered polite region for the away banners');
    expect(say.textContent === '', `the announcer says "${say.textContent}" with no banner`);
    stub().away({ reasons: { hide: true }, backLabel: 'back in 14 min', hideUntil: Date.now() + 14 * 60e3 });
    await wait(40);
    expect(say.textContent.includes('OUT OF THE WAY') && say.textContent.includes('back in 14 min'), `the hide banner was announced as "${say.textContent}"`);
    stub().away({ backLabel: 'back in 13 min' });
    await wait(40);
    expect(say.textContent.includes('back in 14 min'), `a countdown tick re-announced the banner: "${say.textContent}"`);
    stub().away({ reasons: { hide: false }, hideUntil: null, backLabel: null });
    stub().away({ reasons: { presenting: true } });
    await wait(40);
    expect(say.textContent.includes('STEPPED OUT'), `stepped out was announced as "${say.textContent}"`);

    await go('#/settings'); await wait(40);
    expect(say.textContent === '', `the announcer still says "${say.textContent}" after leaving the Cats page`);
    await go('#/cats'); await wait(40);

    // The toast: a failed reload says so, in a rendered polite live region.
    api().reloadCats = () => Promise.reject(ipcError('cats:reload', 'no answer'));
    button('RELOAD CATS').click();
    await wait(60);
    const toast = $('#toast');
    expect(toast.textContent === "Couldn't reload the cats.", `toast says "${toast.textContent}"`);
    expect(toast.getAttribute('role') === 'status' && toast.getAttribute('aria-live') === 'polite', 'the toast is not a polite status region');
    expect(toast.getBoundingClientRect().width > 50, 'the toast with text has no size');
    return `${controls} controls named, ${regions} live regions rendered, a page area named from its current h1 on ${pages.length} pages and after re-renders, one h1 each, banners announced, toast announced`;
  },
  // The Add page offers ready-made cats: an empty name is refused before main hears of it, a typed name is
  // passed on, the new cat lands on her own page as an ordinary user cat, and editing a cat shows no section.
  async adopt() {
    await go('#/add');
    expect(innerWidth === 920 && innerHeight === 640, `window is ${innerWidth}x${innerHeight}, not 920x640`);
    $('#tab-adopt').click();
    for (let i = 0; i < 50 && $$('.adopt-card').length < 4; i++) await wait(50);
    expect($$('.adopt-card').length === 4, `${$$('.adopt-card').length} ready-made cats shown`);
    const main = $('#page');
    expect(main.scrollHeight - main.clientHeight <= 0, `the Add page scrolls by ${main.scrollHeight - main.clientHeight} px on the ready-made tab`);
    expect(!stub().cats.some(c => c.id === 'marmalade'), 'a ready-made cat is already among the user cats');
    const card = $('.adopt-card[data-stock="marmalade"]');
    const input = card.querySelector('input'), adopt = button('ADOPT', card);
    expect(input.value === 'Marmalade', `name field reads "${input.value}"`);
    type(input, '   ');
    adopt.click();
    await wait(30);
    expect(count('adoptCat') === 0, 'adoptCat was called with an empty name');
    expect(card.querySelector('.err').textContent !== '', 'no message for the empty name');
    type(input, 'Pip');
    adopt.click();
    for (let i = 0; i < 50 && location.hash !== '#/cat/pip'; i++) await wait(20);
    expect(count('adoptCat') === 1 && window.calls.adoptCat[0][0] === 'marmalade' && window.calls.adoptCat[0][1] === 'Pip', 'adoptCat did not get the stock id and the typed name');
    expect(location.hash === '#/cat/pip', `went to ${location.hash}`);
    const pip = stub().cats.find(c => c.id === 'pip');
    expect(pip && pip.source === 'user' && pip.name === 'Pip' && pip.pixel.coat === '#d9893a', 'Pip is not a user cat with the stock design');
    expect($('.cat-name')?.textContent === 'Pip', 'her page does not show her');
    await go('#/add?edit=pip');
    expect(!$('.adopt-box') && !$('#tab-adopt'), 'the tab shows while editing a cat');
    return 'four cats, fits 920x640, empty name refused, adopted as Pip, no section when editing';
  },

  // Six cats are out (?full): adopting still works, but she starts hidden, so the card says so and offers her page.
  async 'adopt-full'() {
    await go('#/add');
    $('#tab-adopt').click();
    for (let i = 0; i < 50 && $$('.adopt-card').length < 4; i++) await wait(50);
    const card = $('.adopt-card[data-stock="midnight"]');
    button('ADOPT', card).click();
    for (let i = 0; i < 50 && !card.querySelector('.adopt-said').textContent; i++) await wait(20);
    const said = card.querySelector('.adopt-said');
    expect(/Six cats are already out.*Hide one/.test(said.textContent), `message: "${said.textContent}"`);
    expect(said.querySelector('a')?.getAttribute('href') === '#/cat/midnight', 'no link to her page');
    expect(location.hash === '#/add', `left the Add page for ${location.hash}`);
    return 'adopted with six out: the card says she starts hidden and links to her page';
  },

  /* T3 presence */
  // Settings > Behaviours: "Day and presence" is a switch with a hint, saves dayPresence, follows the tray, and the page keeps one box.
  async 'presence-row'() {
    await go('#/settings');
    await wait(30);
    expect($$('.behaviours-box').length === 1, 'the Behaviours box is missing or built twice');
    const sw = $('input[role="switch"][aria-label="Day and presence"]');
    expect(sw && sw.offsetParent, 'the Day and presence switch is missing');
    expect($$('.behaviours-box .switch-row small').some(t => /night/.test(t.textContent) && /come back/.test(t.textContent)), 'its hint is missing');
    stub().tray({ dayPresence: true });
    await wait(30);
    expect(sw.checked, 'a saved On did not show');
    sw.click();
    await wait(30);
    expect(stub().settings.dayPresence === false && !sw.checked, 'turning it off did not save');
    sw.click();
    await wait(30);
    expect(stub().settings.dayPresence === true && sw.checked, 'turning it on did not save');
    return 'Day and presence: a switch with a hint in the Behaviours box, saves both ways, follows the tray';
  },
  /* T1 friends */
  // The friends line on the cat page ("♥♥♥♥ Friends with Ciggy"): none until bonded, hearts from the saved bond, on the cat page only,
  // gone when friendships are off; and the Behaviours box carries the friendship switch. Run with &bond=70 (app-preview gives Molly and Ciggy that bond).
  async 'friends-line'() {
    expect(new URLSearchParams(location.search).get('bond') === '70', 'run this check with &bond=70');
    const hearts = n => '♥'.repeat(n);
    await go('#/cats');
    expect(!$('.fond-line'), 'the friends line is on the Cats page');
    await go('#/cat/molly'); await wait(30);
    const line = $('#friend-line');
    expect(line && !line.hidden && line.offsetParent, 'Molly has no friends line');
    expect(line.textContent === `${hearts(4)} Friends with Ciggy`, `Molly's line reads "${line.textContent}"`);
    await go('#/cat/ciggy'); await wait(30);
    expect($('#friend-line').textContent === `${hearts(4)} Friends with Molly`, `Ciggy's line reads "${$('#friend-line').textContent}"`);
    await go('#/cat/pumpkin'); await wait(30);
    expect($('#friend-line')?.hidden, 'Pumpkin, who has no friends yet, has a visible line');
    // a settings change made elsewhere (a bond saved by the app) updates the open page in place
    await go('#/cat/molly'); await wait(30);
    stub().tray({ bonds: { 'ciggy+molly': 15 } }); await wait(30);
    expect($('#friend-line').textContent === `${hearts(1)} Friends with Ciggy`, `after a weaker bond: "${$('#friend-line').textContent}"`);
    stub().tray({ bonds: {} }); await wait(30);
    expect($('#friend-line').hidden, 'no bond, but the line shows');
    stub().tray({ bonds: { 'ciggy+molly': 70 } }); await wait(30);
    expect(!$('#friend-line').hidden, 'the line did not come back');
    // the switch: in the Behaviours box on Settings; off hides the line
    await go('#/settings'); await wait(30);
    const sw = $$('.behaviours-box input[role="switch"]').find(i => i.getAttribute('aria-label') === 'Cat friendships');
    expect(sw && sw.checked, 'no Cat friendships switch, or it is off');
    const before = count('setSettings');
    sw.click(); await wait(30);
    expect(count('setSettings') === before + 1 && stub().settings.friendship === false, 'the switch did not turn friendships off');
    await go('#/cat/molly'); await wait(30);
    expect($('#friend-line').hidden, 'friendships are off but the line shows');
    return "no line on Cats or for a cat without friends, hearts on both cats' pages and live, hidden when off, the switch in the Behaviours box";
  },
  /* end T1 friends */
  /* T2 personalities */
  // PERSONALITY on a cat's page: six choices for a user cat that save at once (and keep her other traits), shown read-only for a
  // starter (Molly is curious); a failed save says so and shows the saved one again; the Add page has the dropdown, new and editing.
  async personality() {
    await go('#/cat/pumpkin');
    await wait(30);
    const box = () => $('.mood-box');
    expect(box() && box().getAttribute('aria-labelledby') === 'mood-h' && $('#mood-h').textContent === 'PERSONALITY', 'pumpkin: no PERSONALITY box');
    const picks = () => $$('.mood-box input[name="personality"]');
    expect(picks().length === 6 && picks().map(i => i.value).join() === 'balanced,lazy,zoomies,shy,clingy,curious', `pumpkin: choices ${picks().map(i => i.value)}`);
    expect(radio('personality', 'balanced').checked && !picks().some(i => i.disabled), 'pumpkin: balanced should be picked and every choice enabled');
    expect($('.mood-box [role=radiogroup]').getAttribute('aria-labelledby') === 'mood-h' && $('#mood-note').textContent === 'A bit of everything.', 'pumpkin: group name or note');
    expect(radio('personality', 'shy').getAttribute('aria-label').startsWith('Shy: '), 'pumpkin: spoken name');
    reread('pumpkin', { traits: { ...stub().cats.find(c => c.id === 'pumpkin').traits, likesHeights: true } });
    const before = count('updateCat');
    radio('personality', 'shy').click();
    await wait(60);
    const pumpkin = () => stub().cats.find(c => c.id === 'pumpkin');
    expect(count('updateCat') === before + 1 && JSON.stringify(window.calls.updateCat.at(-1)) === '["pumpkin",{"traits":{"personality":"shy"}}]', `pumpkin: save call ${JSON.stringify(window.calls.updateCat?.at(-1))}`);
    expect(pumpkin().traits.personality === 'shy' && pumpkin().traits.likesHeights === true, 'pumpkin: shy not saved, or likesHeights lost');
    expect(radio('personality', 'shy').checked && /distance/.test($('#mood-note').textContent), `pumpkin: shows ${$('#mood-note').textContent}`);
    expect(/shy/.test($('.summary').textContent), `pumpkin: summary "${$('.summary').textContent}"`);
    // a failed save: said, and the saved choice comes back
    const good = api().updateCat;
    api().updateCat = async () => { throw ipcError('cats:updateUser', 'disk full'); };
    radio('personality', 'lazy').click();
    await wait(60);
    expect(/Couldn't save/.test($('.mood-box .err').textContent) && radio('personality', 'shy').checked && !radio('personality', 'lazy').checked, `pumpkin: failed save shows "${$('.mood-box .err').textContent}"`);
    api().updateCat = good;
    radio('personality', 'clingy').click();
    await wait(60);
    expect($('.mood-box .err').textContent === '' && radio('personality', 'clingy').checked, 'pumpkin: the error stayed after a good save');

    // a starter cat: shown, not editable
    await go('#/cat/molly');
    await wait(30);
    const saves = count('updateCat');
    expect(box() && !box().querySelector('input'), 'molly: the starter cat has a control');
    expect($('#mood-read').textContent === 'CURIOUS' && /Starter cats keep theirs/.test($('#mood-note').textContent), `molly: reads "${$('#mood-read').textContent}" / "${$('#mood-note').textContent}"`);
    expect(count('updateCat') === saves, 'molly: a save was made');

    // the Add page: a dropdown, kept when editing
    await go('#/add');
    const sel = $('#cat-personality');
    expect(sel && sel.options.length === 6 && sel.value === 'balanced', 'add: no personality dropdown');
    type($('#cat-name'), 'Zippy');
    sel.value = 'zoomies';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    $('.designer .actions .btn').click();
    await wait(100);
    expect(stub().cats.find(c => c.id === 'zippy')?.traits.personality === 'zoomies', `add: saved ${JSON.stringify(stub().cats.find(c => c.id === 'zippy')?.traits)}`);
    await go('#/add?edit=zippy');
    expect($('#cat-personality').value === 'zoomies', 'edit: not preselected');
    return 'six choices save at once and keep her other traits, a failed save says so, a starter is read-only, the Add page saves and keeps it';
  },
  /* end T2 personalities */
  /* T6 diary */
  // The TODAY box on a cat's page: four lines from the seeded numbers, seven bars with text labels, a zero state for a cat with
  // no history, and the Settings switch (on by default) that turns it off and clears it; no live region in the box.
  async diary() {
    await go('#/cat/molly');
    for (let i = 0; i < 40 && !$('.diary-lines li'); i++) await wait(25);
    const lines = $$('.diary-lines li').map(l => l.textContent);
    expect(lines.length === 4, `${lines.length} lines: ${lines.join(' | ')}`);
    expect(lines[0] === 'Napped 2 h 10 min, mostly at the bottom of the screen', `first line: "${lines[0]}"`);
    expect(lines.includes('Climbed onto 6 windows') && lines.includes('Petted 4 times') && lines.includes('Cuddled with Ciggy twice'), `lines: ${lines.join(' | ')}`);
    expect(!lines.some(l => /!|\d:\d\d|taskbar/i.test(l)), 'a line has an exclamation mark, a clock time or "taskbar"');
    const box = $('.diary-box');
    expect(box && box.getAttribute('aria-labelledby') === 'diary-h' && $('#diary-h').textContent === 'TODAY', 'the box is not labelled');
    expect(!box.querySelector('[aria-live], [role="status"], [role="alert"]'), 'the box has a live region');
    const bars = $$('.diary-strip .day');
    expect(bars.length === 7 && bars[6].classList.contains('today'), `${bars.length} bars, last is today: ${bars[6]?.classList.contains('today')}`);
    expect(bars.every(b => b.querySelector('.bar').style.getPropertyValue('--n') !== ''), 'a bar has no height');
    expect(bars.every(b => b.querySelector('.diary-sr')?.textContent.includes(':')), 'a bar has no text equivalent');
    expect(bars[6].textContent.includes('Today: 2 h 10 min asleep'), `today's bar says "${bars[6].textContent}"`);
    expect(bars.every(b => b.querySelector('.bar').getAttribute('aria-hidden') === 'true'), 'a bar is read twice');

    await go('#/cat/pumpkin');
    for (let i = 0; i < 40 && !$('.diary-lines li'); i++) await wait(25);
    expect($$('.diary-lines li').length === 1 && $('.diary-lines li').textContent.startsWith("Nothing in Pumpkin's diary yet"), `zero state: "${$('.diary-lines')?.textContent}"`);
    expect($$('.diary-strip .bar').every(b => b.style.getPropertyValue('--n') === '0'), 'a new cat has naps in her strip');

    await go('#/settings');
    const sw = $$('.behaviours-box input[role="switch"]').find(i => i.getAttribute('aria-label') === 'Keep a diary');
    expect(sw && sw.checked, 'no "Keep a diary" switch, or it starts off');
    expect(/deleted when you turn it off/.test(sw.closest('.switch-row').textContent), 'the switch has no hint about deleting');
    sw.click();
    await wait(60);
    expect(stub().settings.diary === false, 'the switch did not turn the diary off');
    await go('#/cat/molly');
    for (let i = 0; i < 40 && !$('#diary-off:not([hidden])'); i++) await wait(25);
    expect($('#diary-off:not([hidden])')?.textContent.startsWith('The diary is off.') && !$('.diary-lines li') && $('.diary-week').hidden, 'the page still shows a diary when it is off');
    return 'four lines from the numbers, 7 labelled bars, zero state, no live region, and the switch clears the page';
  },
  /* end T6 diary */
  /* T5 bed */
  // Settings > Behaviours: "Cat bed" is the Settings mirror of the tray item: a switch with a hint; it writes bed.on and keeps the placed x, and follows the tray.
  async 'bed-row'() {
    await go('#/settings');
    await wait(30);
    expect($$('.behaviours-box').length === 1, 'the Behaviours box is missing or built twice');
    const sw = $$('.behaviours-box input[role="switch"]').find(i => i.getAttribute('aria-label') === 'Cat bed');
    expect(sw && sw.offsetParent, 'the Cat bed switch is missing');
    expect(/Place it from the tray/.test(sw.closest('.switch-row').textContent), 'its hint does not say where to place it');
    expect(!sw.checked, 'the bed starts on');
    stub().tray({ bed: { on: true, x: 640 } });
    await wait(30);
    expect(sw.checked, 'a saved On did not show');
    sw.click();
    await wait(30);
    expect(stub().settings.bed.on === false && stub().settings.bed.x === 640 && !sw.checked, `turning it off lost the spot: ${JSON.stringify(stub().settings.bed)}`);
    sw.click();
    await wait(30);
    expect(stub().settings.bed.on === true && stub().settings.bed.x === 640 && sw.checked, 'turning it on did not save');
    return 'Cat bed: a switch with a hint in the Behaviours box, writes on and keeps x, follows the tray';
  },
  /* end T5 bed */
  /* T8 focus */
  // Settings > Behaviours: the "Focus length" number field (1..180, default 40) saves focusMinutes, follows other changes, ignores an empty or out-of-range entry.
  async 'focus-field'() {
    await go('#/settings');
    await wait(30);
    expect($$('.behaviours-box').length === 1, 'the Behaviours box is missing or built twice');
    const input = $('#focus-minutes');
    expect(input && input.offsetParent, 'the Focus length field is missing');
    expect($('label[for="focus-minutes"]')?.textContent.trim().toUpperCase() === 'FOCUS LENGTH', 'the field has no label');
    expect(input.min === '1' && input.max === '180' && input.value === '40', `range ${input.min}..${input.max}, value ${input.value}`);
    expect($$('.behaviours-box .note').some(t => /Focus for/.test(t.textContent)), 'its hint is missing');
    type(input, '55'); input.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(30);
    expect(stub().settings.focusMinutes === 55, `saved ${stub().settings.focusMinutes}`);
    const before = count('setSettings');
    type(input, ''); input.dispatchEvent(new Event('change', { bubbles: true }));
    type(input, '500'); input.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(30);
    expect(count('setSettings') === before && stub().settings.focusMinutes === 55, 'an empty or out-of-range length was saved');
    input.blur();
    stub().tray({ focusMinutes: 20 });
    await wait(30);
    expect(input.value === '20', `the field did not follow the change: ${input.value}`);
    return 'Focus length: a labelled number field 1..180 in the Behaviours box, saves, ignores empty and out-of-range, follows other changes';
  },
  /* end T8 focus */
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
  // ?preset=<name> clicks that coat preset; ?preset=surprise presses SURPRISE ME.
  async 'add-preset'() {
    await go('#/add');
    type($('#cat-name'), 'Domino');
    const id = new URLSearchParams(location.search).get('preset');
    if (id === 'surprise') $('.preset.surprise').click();
    else if (id) $$('.preset').find(b => b.getAttribute('aria-label') === `${id} coat`).click();
  },
  async adopt() {
    await go('#/add');
    $('#tab-adopt').click();
    for (let i = 0; i < 50 && $$('.adopt-card').length < 4; i++) await wait(50);
  },
  async 'add-ai'() {
    await go('#/add');
    type($('#cat-name'), 'Biscuit');
    $('#tab-ai').click();
    button('PICK FOLDER…').click();
  },
};
export async function shot(name) { await SHOTS[name]?.(); }
