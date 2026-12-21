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
  // Falling snow: three choices under Snow in winter, All winter by default, saves, follows the tray, hidden while Snow in winter is Off.
  async 'settings-fall'() {
    await go('#/settings');
    await wait(30);
    for (const [v, visible] of [['off', 'OFF'], ['showers', 'SHOWERS'], ['all', 'ALL WINTER']]) expect(radio('fallingSnow', v).getAttribute('aria-label').toLowerCase().startsWith(visible.toLowerCase()), `option ${v}: the spoken name does not start with the visible word ${visible}`);
    for (const [v, spoken] of [['off', 'Off: no falling snow'], ['showers', 'Showers: now and then a shower'], ['all', 'All winter: light snow all winter']]) expect(radio('fallingSnow', v).getAttribute('aria-label') === spoken, `option ${v} is not labelled "${spoken}"`);
    expect(radio('fallingSnow', 'all').checked && (stub().settings.fallingSnow ?? 'all') === 'all', 'All winter is not the default');
    const field = radio('fallingSnow', 'all').closest('.fall-row');
    expect(field && field.classList.contains('switch-row') && !$('#fall-h').matches('h1,h2,h3,h4,h5,h6'), 'Falling snow is not a plain row of the switch list (no heading in the middle of the switches)');
    expect(field.nextElementSibling?.classList.contains('switch-row') && getComputedStyle(field.nextElementSibling).borderTopStyle === 'dashed', 'the row after Falling snow has no dashed separator');
    const snowRow = $('input[role="switch"][aria-label="Snow in winter"]').closest('.switch-row');
    expect(snowRow.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING, 'Falling snow is not under Snow in winter');
    radio('fallingSnow', 'showers').click();
    await wait(30);
    expect(stub().settings.fallingSnow === 'showers' && radio('fallingSnow', 'showers').checked, 'Showers did not save');
    stub().tray({ fallingSnow: 'off' });
    await wait(30);
    expect(radio('fallingSnow', 'off').checked, 'a change from the tray did not show');
    expect(field.offsetParent, 'the Falling snow choices are hidden while Snow in winter is on');
    stub().tray({ snow: 'off' });
    await wait(30);
    expect(!field.offsetParent, 'the Falling snow choices still show while Snow in winter is Off');
    const fallNote = $('.fall-row small')?.textContent || '';
    expect(/stop with the cats/.test(fallNote) && /runs on battery/.test(fallNote) && !/battery saver/i.test(fallNote), `the Falling snow note is missing or says battery saver: "${fallNote}"`);
    return 'Falling snow: three labelled choices under Snow in winter, All winter by default, saves, follows the tray, hidden when Snow in winter is Off';
  },

  // Graphics: three choices after Activity, Light/Balanced/Smooth with the visible word first in the spoken name, GRAPHICS_DEFAULT unless saved, saves, follows the tray, shown even with Snow in winter off.
  async 'settings-graphics'() {
    const { GRAPHICS_DEFAULT } = await import('../src/renderer/logic/graphics.mjs');
    await go('#/settings');
    await wait(30);
    for (const [v, visible, spoken] of [['light', 'LIGHT', 'Light: uses the least CPU'], ['balanced', 'BALANCED', 'Balanced: smoother snow and surprises'], ['smooth', 'SMOOTH', 'Smooth: looks best, uses the most CPU']]) {
      const r = radio('graphics', v);
      expect(r, `no ${v} radio`);
      expect(r.getAttribute('aria-label') === spoken, `option ${v} is not spoken as "${spoken}": "${r.getAttribute('aria-label')}"`);
      expect(r.getAttribute('aria-label').toLowerCase().startsWith(visible.toLowerCase()), `option ${v}: the spoken name does not start with the visible word`);
    }
    expect(radio('graphics', GRAPHICS_DEFAULT).checked && (stub().settings.graphics ?? GRAPHICS_DEFAULT) === GRAPHICS_DEFAULT, `${GRAPHICS_DEFAULT} is not the default`);
    const field = radio('graphics', 'light').closest('.field');
    expect(field && $('#graphics-h')?.textContent === 'GRAPHICS', 'no GRAPHICS field');
    expect($('#activity-h').closest('.field').compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING, 'Graphics is not after Activity');
    radio('graphics', 'smooth').click();
    await wait(30);
    expect(stub().settings.graphics === 'smooth' && radio('graphics', 'smooth').checked, 'Smooth did not save');
    stub().tray({ graphics: 'light' });
    await wait(30);
    expect(radio('graphics', 'light').checked, 'a change from the tray did not show');
    stub().tray({ snow: 'off' });
    await wait(30);
    expect(field.offsetParent, 'the Graphics field is hidden while Snow in winter is Off');
    return 'Graphics: three labelled choices after Activity, default level, saves, follows the tray, always shown';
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
  /* S1 surprises */
  // Settings > Behaviours: "Surprises" is a switch with a hint, saves surprises, follows the tray.
  async 'surprises-row'() {
    await go('#/settings');
    await wait(30);
    const sw = $('input[role="switch"][aria-label="Surprises"]');
    expect(sw && sw.offsetParent, 'the Surprises switch is missing');
    expect(sw.checked, 'Surprises is not on by default');
    expect($$('.behaviours-box .switch-row small').some(t => /snow plough/.test(t.textContent) && /shooting star/.test(t.textContent)), 'its hint is missing');
    const before = count('setSettings');
    sw.click();
    await wait(30);
    expect(stub().settings.surprises === false && !sw.checked && count('setSettings') === before + 1, 'turning it off did not save');
    stub().tray({ surprises: true });
    await wait(30);
    expect(sw.checked, 'a saved On from the tray did not show');
    return 'Surprises: a switch with a hint in the Behaviours box, on by default, saves, follows the tray';
  },
  /* end S1 surprises */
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
    expect(line.getAttribute('role') === 'img' && line.getAttribute('aria-label') === 'Friends with Ciggy, 4 of 5', `Molly's line is spoken as "${line.getAttribute('aria-label')}"`);
    expect($$('#friend-line > span[aria-hidden="true"]').length === 1 && $$('#friend-line > span[aria-hidden="true"]')[0].textContent === hearts(4), 'the hearts are one aria-hidden span');
    expect([...$('#friend-line').childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim() === 'Friends with Ciggy', 'the words outside the hidden span still read "Friends with Ciggy"');
    await go('#/cat/ciggy'); await wait(30);
    expect($('#friend-line').textContent === `${hearts(4)} Friends with Molly`, `Ciggy's line reads "${$('#friend-line').textContent}"`);
    await go('#/cat/pumpkin'); await wait(30);
    expect($('#friend-line')?.hidden, 'Pumpkin, who has no friends yet, has a visible line');
    // a settings change made elsewhere (a bond saved by the app) updates the open page in place
    await go('#/cat/molly'); await wait(30);
    stub().tray({ bonds: { 'ciggy+molly': 15 } }); await wait(30);
    expect($('#friend-line').textContent === `${hearts(1)} Friends with Ciggy`, `after a weaker bond: "${$('#friend-line').textContent}"`);
    expect($('#friend-line').getAttribute('aria-label') === 'Friends with Ciggy, 1 of 5', `the spoken bond did not follow: "${$('#friend-line').getAttribute('aria-label')}"`);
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
  // The first-run welcome: each step finishes on its own cat event only; the treat button asks main and puts a refusal in words;
  // the last step's button really pauses and brings back; nothing is saved (there is no welcomed setting); SKIP and DONE end on
  // the Cats page; Help brings it back and the steps tick again; leaving the page stops listening.
  async welcome() {
    const before = count('setSettings');
    await go('#/welcome');
    const step = () => $('.welcome-title').textContent.replace(/\s+/g, ' ');
    const ok = () => $('.welcome-status').classList.contains('ok');
    for (let i = 0; i < 40 && !count('welcomeInfo'); i++) await wait(25);
    expect(step().startsWith('1/3'), `The welcome should open on step 1 of 3, but it opened on "${step()}".`);
    expect(!button('BACK')?.offsetParent && button('SKIP')?.offsetParent, 'Step 1 should have a SKIP button and no BACK button.');
    expect(button('NEXT').classList.contains('ghost'), 'Before step 1 is done, NEXT should be the quiet (ghost) button.');
    stub().welcome('drop');
    await wait(20);
    expect(!ok(), 'Dropping a cat should not finish step 1, which is about petting.');
    stub().treatWhy = 'held';
    button('GIVE THEM A TREAT').click();
    await wait(30);
    expect(count('giveTreat') === 1, 'Pressing GIVE THEM A TREAT should have asked the app to give a treat, and it did not.');
    expect($('.welcome-extra .note').textContent === 'Put her down first, then try again.', `With a cat held, the treat note should say to put her down first, but it says "${$('.welcome-extra .note').textContent}".`);
    stub().treatWhy = 'calm';
    button('GIVE THEM A TREAT').click();
    await wait(30);
    expect(/quiet time or a focus/.test($('.welcome-extra .note').textContent), `In quiet time or a focus session, the treat note should say so, but it says "${$('.welcome-extra .note').textContent}".`);
    stub().treatWhy = null;
    button('GIVE THEM A TREAT').click();
    await wait(30);
    expect(/here they come/.test($('.welcome-extra .note').textContent) && !ok(), 'Step 1 should say "here they come" and stay unfinished until the treat is eaten.');
    stub().welcome('treat');
    await wait(20);
    expect(ok() && !button('NEXT').classList.contains('ghost'), 'Once the treat is eaten, step 1 should be finished and NEXT should be the main button.');
    button('NEXT').click();
    await wait(20);
    expect(step().startsWith('2/3') && !ok(), `After NEXT the welcome should be on step 2 of 3 and not yet finished, but it is on "${step()}" (finished: ${ok()}).`);
    stub().welcome('pet');
    await wait(20);
    expect(!ok(), 'Petting a cat should not finish step 2, which is about picking one up.');
    stub().welcome('drop');
    await wait(20);
    expect(ok(), 'Dropping a cat should finish step 2, and it did not.');
    button('NEXT').click();
    await wait(40);
    expect(step().startsWith('3/3'), `After NEXT the welcome should be on step 3 of 3, but it is on "${step()}".`);
    expect(!button('SKIP')?.offsetParent, 'The last step should not offer SKIP.');
    expect(/bottom right/.test($('.tray-hint').textContent), 'The last step should point to the tray at the bottom right, and it does not.');
    expect(/Pause/.test($('.welcome-extra').textContent), 'The last step should explain Pause, and it does not.');
    button('HIDE THE CATS').click();
    await wait(40);
    expect(stub().settings.paused === true && button('BRING THE CATS BACK'), 'HIDE THE CATS should pause the cats and turn into BRING THE CATS BACK, and it did not.');
    button('BRING THE CATS BACK').click();
    await wait(40);
    expect(stub().settings.paused === false && button('HIDE THE CATS'), 'BRING THE CATS BACK should end the pause and turn back into HIDE THE CATS, and it did not.');
    expect(!('welcomed' in stub().settings), 'The welcome should not save a "welcomed" setting, but one exists.');
    button('BACK').click();
    await wait(20);
    expect(step().startsWith('2/3') && ok(), 'BACK should return to step 2 with its finished mark kept, and it did not.');
    button('NEXT').click();
    await wait(20);
    button('DONE').click();
    await wait(60);
    expect(location.hash === '#/cats', `DONE should end on the Cats page, but it ended on ${location.hash}.`);
    expect(count('setSettings') === before + 2, `Only the two Pause presses should have saved settings, but ${count('setSettings') - before} were saved.`);

    // SKIP from step 1 closes it without saving anything.
    await go('#/welcome');
    button('SKIP').click();
    await wait(60);
    expect(location.hash === '#/cats', `SKIP should end on the Cats page, but it ended on ${location.hash}.`);
    expect(count('setSettings') === before + 2, 'SKIP should not save any setting, but one was saved.');

    // Help has the way back in, and the steps tick again (events are not gated on a setting).
    await go('#/settings');
    for (let i = 0; i < 40 && !$$('a').some(a => a.textContent === 'SHOW THE WELCOME AGAIN'); i++) await wait(25);
    const again = $$('a').find(a => a.textContent === 'SHOW THE WELCOME AGAIN');
    expect(again, 'The Help page should have a SHOW THE WELCOME AGAIN link, and it does not.');
    again.click();
    await wait(60);
    expect(location.hash === '#/welcome' && step().startsWith('1/3') && !ok(), `SHOW THE WELCOME AGAIN should reopen the welcome at step 1, but the page is ${location.hash}.`);
    stub().welcome('pet');
    await wait(20);
    expect(ok(), 'The reopened welcome should tick when a cat is petted, and it did not.');
    await go('#/cats');
    stub().welcome('pet');
    await wait(20);
    expect(!$('.welcome-title'), 'The welcome page should be gone after leaving it, but it is still there.');
    return 'steps finish on their own cat event only, treat refusals are in words, Pause button works, nothing is saved, SKIP/DONE end on Cats, Help reopens it';
  },
  // Where the cats can't be touched (no pointer: Wayland): steps 1-2 say so, NEXT is the main button, and the treat still works.
  async 'welcome-notouch'() {
    await go('#/welcome');
    for (let i = 0; i < 40 && !/can't be petted/.test($('.welcome-body').textContent); i++) await wait(25);
    const step = () => $('.welcome-title').textContent.replace(/\s+/g, ' ');
    expect(/On this desktop the cats can't be petted or picked up/.test($('.welcome-body').textContent), `Step 1 should say the cats can't be petted or picked up on this desktop, but it says "${$('.welcome-body').textContent}".`);
    expect($('.welcome-status').textContent === '', 'Step 1 should not wait for a pet that can never come, but it shows a status.');
    expect(!button('NEXT').classList.contains('ghost'), 'On step 1, NEXT should be the main button, but it is the quiet one.');
    expect(button('GIVE THEM A TREAT'), 'The GIVE THEM A TREAT button should still be there, and it is gone.');
    button('GIVE THEM A TREAT').click();
    await wait(30);
    expect(count('giveTreat') === 1 && /here they come/.test($('.welcome-extra .note').textContent), 'The treat should still work here: one request and "here they come", and it did not.');
    button('NEXT').click();
    await wait(20);
    expect(step().startsWith('2/3') && /can't be petted or picked up/.test($('.welcome-body').textContent), `Step 2 should say the cats can't be petted or picked up, but it says "${$('.welcome-body').textContent}".`);
    expect(!button('NEXT').classList.contains('ghost') && $('.welcome-status').textContent === '', 'Step 2 should be ready to move on, with NEXT as the main button and no status, and it is not.');
    button('NEXT').click();
    await wait(20);
    expect(step().startsWith('3/3') && /Pause/.test($('.welcome-extra').textContent), 'The step after step 2 should be step 3 of 3, about the tray and Pause, and it is not.');
    return "steps 1-2 say the cats can't be touched, NEXT is the main button, the treat still works";
  },
  // The welcome's first frame must not guess what the desktop can touch: with the answer 300 ms late, the body is empty first and then says it.
  // Run with &touch=no&infodelay=300.
  async 'welcome-early'() {
    expect(new URLSearchParams(location.search).get('infodelay') === '300', 'run this check with &touch=no&infodelay=300');
    await go('#/welcome');
    await wait(60);
    expect(!/Slide the pointer/.test($('.welcome-body').textContent), `Before main has answered, the welcome should not show the petting copy, but it says "${$('.welcome-body').textContent}".`);
    expect($('.welcome-body').textContent === '', `Before main has answered, the welcome body should be empty, but it says "${$('.welcome-body').textContent}".`);
    await wait(450);
    expect(/can't be petted or picked up/.test($('.welcome-body').textContent), `Once main has answered, the welcome should say the cats can't be petted or picked up, but it says "${$('.welcome-body').textContent}".`);
    return 'the welcome shows an empty body until welcome:info answers, then the right copy';
  },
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
  /* T3 windowplay */
  // Settings > Behaviours: "Window play" is a switch with a hint, on by default; it writes windowPlay and follows the tray.
  async 'windowplay-row'() {
    await go('#/settings');
    await wait(30);
    const sw = $$('.behaviours-box input[role="switch"]').find(i => i.getAttribute('aria-label') === 'Window play');
    expect(sw && sw.offsetParent, 'the Window play switch is missing');
    expect(sw.checked, 'Window play starts off');
    expect(/pounce/.test(sw.closest('.switch-row').textContent), 'its hint does not mention the pounce');
    sw.click();
    await wait(40);
    expect(stub().settings.windowPlay === false && !sw.checked, `turning it off wrote ${JSON.stringify(stub().settings.windowPlay)}`);
    sw.click();
    await wait(40);
    expect(stub().settings.windowPlay === true && sw.checked, `turning it on wrote ${JSON.stringify(stub().settings.windowPlay)}`);
    stub().tray({ windowPlay: false });
    await wait(40);
    expect(!sw.checked, 'a change from the tray did not show');
    stub().tray({ windowPlay: true });
    await wait(40);
    expect(sw.checked, 'turning it back on from the tray did not show');
    return 'Window play: a switch with a hint in the Behaviours box, on by default, writes windowPlay and follows the tray';
  },
  /* end T3 windowplay */
  // Cat files: a hostile file is refused with its reason and adds nothing; a good one adds a cat and opens her page; the
  // export button asks main for that cat only and says what happened; a starter cat has no export button; a .deskycat dropped
  // on the window adds a cat and any other file does nothing.
  async pack() {
    await go('#/add');
    const before = stub().cats.length;
    for (const [f, why] of [['evil-path', /climbs out/], ['evil-program', /not a png, jpg or webp/], ['evil-not-a-cat', /isn't a DesktopPet cat file/], ['evil-fake-picture', /not a PNG/]]) {
      await pickPack(`${f}.deskycat`);
      for (let i = 0; i < 40 && !$('#pack-err').textContent; i++) await wait(50);
      const said = $('#pack-err').textContent;
      expect(said.startsWith("Couldn't add that cat: ") && why.test(said), `${f}: reason shown is "${said}"`);
      expect(stub().cats.length === before, `${f} added a cat`);
      expect(location.hash === '#/add', `${f} left the Add page`);
      $('#pack-err').textContent = '';
    }
    expect(count('importPack') === 4, `importPack called ${count('importPack')} times`);
    await pickPack('demo-pumpkin.deskycat');
    for (let i = 0; i < 40 && location.hash === '#/add'; i++) await wait(50);
    expect(stub().cats.length === before + 1 && location.hash === '#/cat/pumpkin-2', `good file: ${stub().cats.length} cats, ${location.hash}`);
    expect($('.cat-name')?.textContent === 'Pumpkin', 'her page does not show her name');
    expect(!$('.head-msg').textContent, `her page says "${$('.head-msg').textContent}" though she is out`);
    expect($('.status').textContent !== 'hidden', 'she was added hidden');
    button('EXPORT CAT FILE').click();
    await wait(60);
    expect(count('exportPack') === 1 && window.calls.exportPack[0][0] === 'pumpkin-2', 'export did not ask for her');
    expect(/Saved Pumpkin\.deskycat/.test($('#toast').textContent), `toast says "${$('#toast').textContent}"`);
    await go('#/cat/molly');
    expect(!button('EXPORT CAT FILE'), 'a starter cat has an export button');
    // A drop on the window: another kind of file does nothing, a .deskycat adds a cat.
    const drop = async name => {
      const bytes = name.endsWith('.deskycat') ? await (await fetch(`../test/fixtures/packs/${name}`)).arrayBuffer() : new Uint8Array([1, 2, 3]);
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], name));
      const ev = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true });
      dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    const calls = count('importPack');
    expect(await drop('photo.png'), 'a dropped file would navigate the window');
    await wait(60);
    expect(count('importPack') === calls, 'a dropped png was sent to main');
    const n = stub().cats.length;
    await drop('demo-pumpkin.deskycat');
    for (let i = 0; i < 40 && stub().cats.length === n; i++) await wait(50);
    expect(stub().cats.length === n + 1, 'a dropped .deskycat added no cat');
    // A .deskycat dropped on the cut-out page's photo area is the window's to import: once, with no "can't open" message from the page.
    const until = async (f, ms = 4000) => { for (let t = 0; t < ms && !f(); t += 30) await wait(30); return f(); };
    await go('#/cutout?cat=pumpkin');
    await until(() => $('.cut-drop'));
    let said = false, loaded = 0;
    const page = $('#page');
    const watch = new MutationObserver(() => { if (/can't be opened/.test(page.textContent)) said = true; });
    watch.observe(page, { subtree: true, childList: true, characterData: true });
    page.addEventListener('cutout-loaded', () => { loaded++; });
    const m = stub().cats.length, calls2 = count('importPack');
    const bytes = await (await fetch('../test/fixtures/packs/demo-pumpkin.deskycat')).arrayBuffer();
    const dt = new DataTransfer(); dt.items.add(new File([bytes], 'demo-pumpkin.deskycat'));
    $('.cut-drop').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    await until(() => stub().cats.length === m + 1 && location.hash !== '#/cutout?cat=pumpkin', 4000);
    await wait(150);
    watch.disconnect();
    expect(stub().cats.length === m + 1 && count('importPack') === calls2 + 1, `a .deskycat on the cut-out page was imported ${count('importPack') - calls2} times`);
    expect(!said && loaded === 0, 'the cut-out page tried to open the .deskycat as a photo');
    return 'four hostile files refused with their reasons, good file added and opened, export asks for that cat, starter has no export, drop adds a cat (also on the cut-out page, once, no error)';
  },

  // Six cats are out already: the file's cat is added but not out, and her page says why (until she is shown).
  async 'pack-full'() {
    await go('#/add');
    const out = () => stub().cats.filter(c => stub().settings.cats?.[c.id]?.shown !== false).length;
    expect(out() === 6, `${out()} cats out to begin with`);
    await pickPack('demo-pumpkin.deskycat');
    for (let i = 0; i < 40 && location.hash === '#/add'; i++) await wait(50);
    expect(location.hash === '#/cat/pumpkin-2', `went to ${location.hash}`);
    expect(out() === 6 && stub().settings.cats['pumpkin-2']?.shown === false, 'the seventh cat is out');
    expect(/six cats are already out/i.test($('.head-msg').textContent), `her page says "${$('.head-msg').textContent}"`);
    expect($('.status').textContent === 'hidden', `status reads "${$('.status').textContent}"`);
    stub().tray({ cats: { ciggy: { shown: false } } });
    await wait(30);
    button('SHOW').click();
    await wait(60);
    expect(stub().settings.cats['pumpkin-2']?.shown !== false, 'she could not be shown after one was hidden');
    expect(!$('.head-msg').textContent, `the note stayed: "${$('.head-msg').textContent}"`);
    return 'added hidden with six out, her page says why, and the note goes once she is shown';
  },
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
  // The cut-out page (#/cutout?cat=<id>): starter and unknown cats are refused before anything can reach main;
  // a user cat's photo is loaded, painted over, snapped (MAGIC EDGES), given behaviours, height and facing, and
  // saved once, as a real PNG with a transparent background; main's refusal is shown and the page stays.
  async cutout() {
    const until = async (f, ms = 4000) => { for (let t = 0; t < ms && !f(); t += 30) await wait(30); return f(); };
    for (const [hash, title] of [['#/cutout?cat=molly', 'STARTER CAT'], ['#/cutout?cat=nobody', 'NOT HERE'], ['#/cutout', 'NOT HERE']]) {
      await go(hash);
      await wait(30);
      expect($('.gone h1')?.textContent === title, `${hash}: shows "${$('.gone h1')?.textContent}", expected ${title}`);
      expect(!$('#cutout-file'), `${hash}: the page was built`);
    }
    expect(count('addPhotoPose') === 0, 'addPhotoPose was called for a refused cat');
    // her page offers it, the AI tab links to it, a starter cat's page does not; the booth's #/photo is untouched
    await go('#/cat/pumpkin');
    expect($('a[href="#/cutout?cat=pumpkin"]')?.textContent === 'CUT OUT A PHOTO HERE', "no CUT OUT A PHOTO HERE link on a user cat's page");
    await go('#/cat/molly');
    expect(!$('a[href^="#/cutout"]'), "a starter cat's page offers the cut-out page");
    await go('#/add?photos=pumpkin');
    expect($('a[href="#/cutout?cat=pumpkin"]'), 'the AI tab for an existing cat has no link to the cut-out page');
    await go('#/add');
    expect(!$('a[href^="#/cutout"]'), 'the AI tab for a new cat links to the cut-out page');

    await go('#/cutout?cat=pumpkin');
    expect(/no AI/.test($('.cut-honest')?.textContent || ''), 'the honest "no AI" note is gone');
    const save = button('SAVE POSE');
    expect(save && save.disabled, 'SAVE POSE is on before any photo');
    // a test photo: an orange disc on stripes
    const W = 300, H = 240, c = document.createElement('canvas');
    c.width = W; c.height = H;
    const x = c.getContext('2d');
    for (let i = 0; i < 20; i++) { x.fillStyle = i % 2 ? '#3b5a8c' : '#6d7fa8'; x.fillRect(i * 15, 0, 15, H); }
    x.fillStyle = '#e0842a'; x.beginPath(); x.arc(150, 120, 70, 0, Math.PI * 2); x.fill();
    const file = new File([await new Promise(r => c.toBlob(r, 'image/png'))], 'cat.png', { type: 'image/png' });
    const dt = new DataTransfer(); dt.items.add(file);
    $('#cutout-file').files = dt.files;
    $('#cutout-file').dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => !$('.cut-editor').hidden, 6000);
    expect(!$('.cut-editor').hidden && $('.cut-drop').hidden, 'the photo did not open in the editor');
    expect($('.cut-stage').dataset.work === '300x240', `working size ${$('.cut-stage').dataset.work}`);
    expect(save.disabled, 'SAVE POSE is on before anything is painted');

    const stage = $('.cut-stage'), r = stage.getBoundingClientRect();
    const ev = (type, fx, fy) => stage.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: r.left + r.width * fx, clientY: r.top + r.height * fy }));
    $('#brush').value = '30'; $('#brush').dispatchEvent(new Event('input'));
    ev('pointerdown', 0.35, 0.5); ev('pointermove', 0.65, 0.5); ev('pointermove', 0.5, 0.35); ev('pointermove', 0.5, 0.68); ev('pointerup', 0.5, 0.68);
    expect(await until(() => !save.disabled), 'SAVE POSE is still off after painting');
    button('MAGIC EDGES').click();
    await until(() => $('.cut-box .note[role=status]').textContent.startsWith('Snapped'));
    expect($('.cut-box .note[role=status]').textContent.startsWith('Snapped'), 'MAGIC EDGES said nothing');
    // behaviours: loaf and sleep instead of sit
    const chip = v => $(`.cut-chips input[value="${v}"]`);
    chip('sit').click(); chip('loaf').click(); chip('sleep').click();
    expect(!chip('sit').checked && chip('loaf').checked && chip('sleep').checked, 'behaviour chips did not toggle');
    expect($('#pose-h').value === '70', `height did not follow the first behaviour: ${$('#pose-h').value}`);
    $('#pose-h').value = '80'; $('#pose-h').dispatchEvent(new Event('input'));
    radio('facing', '1').click();
    await until(() => /sleep\.png/.test($('.cut-right .note[role=status]').textContent));
    expect($('.cut-h-out').textContent === '80 px', `height shows ${$('.cut-h-out').textContent}`);
    expect(/Saves as photos\/sleep\.png/.test($('.cut-right .note[role=status]').textContent), `note: ${$('.cut-right .note[role=status]').textContent}`);

    // a refusal from main is shown and the page stays
    const real = api().addPhotoPose;
    api().addPhotoPose = async () => ({ ok: false, why: 'disk full' });
    save.click();
    await until(() => $('.cut-right .err').textContent);
    expect(location.hash === '#/cutout?cat=pumpkin', `left the page after a refusal: ${location.hash}`);
    expect($('.cut-right .err').textContent.includes('disk full'), `error text: "${$('.cut-right .err').textContent}"`);
    expect(!save.disabled, 'SAVE POSE stayed off after a refusal');
    api().addPhotoPose = async () => { throw ipcError('cats:addPhotoPose', 'not allowed'); };
    save.click();
    await until(() => $('.cut-right .err').textContent.includes('not allowed'));
    expect($('.cut-right .err').textContent.includes('not allowed') && location.hash === '#/cutout?cat=pumpkin', 'a thrown error was not shown');
    api().addPhotoPose = real;
    window.calls.addPhotoPose = [];

    save.click(); save.click();
    await until(() => location.hash === '#/cat/pumpkin');
    expect(count('addPhotoPose') === 1, `addPhotoPose was called ${count('addPhotoPose')} times`);
    const [id, req] = window.calls.addPhotoPose[0];
    expect(id === 'pumpkin', `for ${id}`);
    expect(req.name === 'sleep' && req.height === 80 && req.facing === 1 && JSON.stringify(req.states) === '["sleep","loaf"]', `request: ${JSON.stringify({ ...req, png: '…' })}`);
    expect(JSON.stringify(Object.keys(req).sort()) === '["facing","height","name","png","states"]', `request fields: ${Object.keys(req)}`);
    expect(req.png instanceof Uint8Array && req.png[1] === 0x50 && req.png[2] === 0x4e, 'not PNG bytes');
    const bmp = await createImageBitmap(new Blob([req.png], { type: 'image/png' }));
    expect(bmp.width < 190 && bmp.height < 190 && bmp.width > 100 && bmp.height > 100, `cut-out is ${bmp.width}x${bmp.height}, expected about the disc's 140`);
    const px = document.createElement('canvas'); px.width = bmp.width; px.height = bmp.height;
    const pc = px.getContext('2d'); pc.drawImage(bmp, 0, 0);
    expect(pc.getImageData(0, 0, 1, 1).data[3] === 0, 'the corner is not transparent');
    const mid = pc.getImageData(bmp.width >> 1, bmp.height >> 1, 1, 1).data;
    expect(mid[3] === 255 && mid[0] > 180 && mid[2] < 100, `the middle is ${[...mid]}, expected opaque orange`);
    expect(location.hash === '#/cat/pumpkin', `ended on ${location.hash}`);
    const cat = stub().cats.find(c => c.id === 'pumpkin');
    expect(JSON.stringify(cat.photos.states.sleep) === '["sleep"]' && JSON.stringify(cat.photos.states.loaf) === '["sleep"]', `states: ${JSON.stringify(cat.photos.states)}`);
    expect(cat.photos.poses.sleep.file === 'photos/sleep.png' && cat.photos.poses.sleep.facing === 1, 'pose not in her photos');
    expect($('a[href="#/cutout?cat=pumpkin"]'), 'her page lost the link after the pose was added');
    return `refused starter/unknown, painted + snapped, saved once as a ${bmp.width}x${bmp.height} transparent PNG, both kinds of refusal kept the page`;
  },

  // A picture this window cannot open (a HEIC phone photo renamed .jpg) gets a plain message and the page keeps
  // working; a huge photo (6000x4000) is worked on at 900 px, whichever order they come in.
  async 'cutout-bad'() {
    const until = async (f, ms = 4000) => { for (let t = 0; t < ms && !f(); t += 30) await wait(30); return f(); };
    const MSG = "This picture can't be opened here. Save it as a JPG or PNG first.";
    await go('#/cutout?cat=pumpkin');
    // Decoding and encoding run off the page's thread, in real time, while the runner's virtual clock jumps ahead on timers.
    // So wait by yielding to the event loop (a message, which moves no clock) until the thing is there.
    const yieldTurn = () => new Promise(res => { const ch = new MessageChannel(); ch.port1.onmessage = () => res(); ch.port2.postMessage(0); });
    const settled = async f => { for (let n = 0; n < 3_000_000 && !f(); n++) await yieldTurn(); return f(); };
    // Feeds a file and waits until the page has dealt with it.
    const feed = async f => {
      let done = false;
      $('#page').addEventListener('cutout-loaded', () => { done = true; }, { once: true });
      const dt = new DataTransfer(); dt.items.add(f);
      $('#cutout-file').files = dt.files;
      $('#cutout-file').dispatchEvent(new Event('change', { bubbles: true }));
      expect(await settled(() => done), 'the page never finished with the file');
    };
    const heic = new Uint8Array(4096); heic.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);   // "ftypheic"
    const err = () => $('.cut-box .err').textContent;
    const save = button('SAVE POSE');
    // Every decode the page asks for is recorded: the big photo must be asked for at the working size (Chromium may still decode it whole first), a refused one not decoded at all.
    const calls = [], realCib = window.createImageBitmap;
    window.createImageBitmap = function (f, o) { calls.push([f.size, o]); return realCib.apply(this, arguments); };
    // 1. nothing loaded yet
    await feed(new File([heic], 'IMG_0001.jpg', { type: 'image/jpeg' }));
    expect(err() === MSG, `message: "${err()}"`);
    expect(!$('.cut-drop').hidden && $('.cut-editor').hidden, 'the page did not stay on the choose step');
    expect(save.disabled && count('addPhotoPose') === 0, 'SAVE POSE on, or a save went out');
    await feed(new File([], 'empty.png', { type: 'image/png' }));
    expect(err() === MSG, 'an empty file got no message');
    await feed(new File(['not a picture at all'], 'notes.jpg', { type: 'image/jpeg' }));
    expect(err() === MSG, 'a text file renamed .jpg got no message');
    // 2. a huge photo: 6000x4000, cut down to 900 px on the long side
    const c = document.createElement('canvas');
    c.width = 6000; c.height = 4000;
    const x = c.getContext('2d');
    x.fillStyle = '#4a6a9a'; x.fillRect(0, 0, 6000, 4000);
    x.fillStyle = '#e0842a'; x.beginPath(); x.arc(3000, 2000, 1400, 0, Math.PI * 2); x.fill();
    let big = null;
    c.toBlob(b => { big = b; }, 'image/jpeg', 0.6);
    await settled(() => big);
    c.width = c.height = 1;
    expect(big, 'could not make the test photo');
    await feed(new File([big], 'big.jpg', { type: 'image/jpeg' }));
    expect(!$('.cut-editor').hidden, `the 6000x4000 photo did not open: "${err()}"`);
    expect($('.cut-stage').dataset.work === '900x600', `working size ${$('.cut-stage').dataset.work}, expected 900x600`);
    expect(err() === '', `the old message stayed: "${err()}"`);
    expect(JSON.stringify(calls.at(-1)[1]) === JSON.stringify({ resizeWidth: 900, resizeHeight: 600, resizeQuality: 'medium' }), `decode options ${JSON.stringify(calls.at(-1)[1])}`);
    // 2b. a header that claims 30000x20000 (600 MP) and nothing else: refused before any decode, the open editor untouched
    const claim = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x75, 0x30, 0, 0, 0x4e, 0x20, 8, 6, 0, 0, 0, 0, 0, 0, 0]);
    const before = calls.length;
    await feed(new File([claim], 'huge.png', { type: 'image/png' }));
    expect(err().includes('too many pixels'), `message: "${err()}"`);
    expect(calls.length === before, 'a decode was attempted for a picture past the limit');
    expect(!$('.cut-editor').hidden && $('.cut-stage').dataset.work === '900x600', 'the open photo was dropped by the refusal');
    // 3. a bad file with the editor open: message, the same photo and paint still there, painting still works
    await feed(new File([heic], 'IMG_0002.jpg', { type: 'image/jpeg' }));
    expect(err() === MSG, 'no message with the editor open');
    expect(!$('.cut-editor').hidden && $('.cut-stage').dataset.work === '900x600', 'the open photo was dropped');
    const stage = $('.cut-stage'), r = stage.getBoundingClientRect();
    const ev = (type, fx, fy) => stage.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: r.left + r.width * fx, clientY: r.top + r.height * fy }));
    ev('pointerdown', 0.4, 0.5); ev('pointermove', 0.6, 0.5); ev('pointerup', 0.6, 0.5);
    expect(await until(() => !save.disabled), 'SAVE POSE stayed off: painting no longer works after a bad file');
    expect(count('addPhotoPose') === 0, 'a save went out');
    // 4. a phone photo turned by EXIF (Orientation 6): 2400x1200 in the file, 1200x2400 on screen, so the working size is 450x900
    const c2 = document.createElement('canvas');
    c2.width = 2400; c2.height = 1200;
    const x2 = c2.getContext('2d');
    x2.fillStyle = '#4a6a9a'; x2.fillRect(0, 0, 2400, 1200);
    x2.fillStyle = '#e0842a'; x2.fillRect(0, 0, 1200, 1200);   // the left half is orange, so a squeezed or unturned result shows
    let flat = null;
    c2.toBlob(b => { flat = b; }, 'image/jpeg', 0.7);
    await settled(() => flat);
    c2.width = c2.height = 1;
    const jb = new Uint8Array(await flat.arrayBuffer());
    const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
    const seg1 = [0xff, 0xe1, 0, exif.length + 2, ...exif];
    const turned = new Uint8Array(jb.length + seg1.length);
    turned.set(jb.subarray(0, 2), 0); turned.set(seg1, 2); turned.set(jb.subarray(2), 2 + seg1.length);
    const n0 = calls.length;
    await feed(new File([turned], 'phone.jpg', { type: 'image/jpeg' }));
    const turnedDecodes = calls.length - n0;   // 1: the browser turns the picture before it resizes; 2: the page had to decode it whole
    expect($('.cut-stage').dataset.work === '450x900', `turned photo working size ${$('.cut-stage').dataset.work}, expected 450x900 (calls ${JSON.stringify(calls.slice(-2).map(c => c[1]))})`);
    window.createImageBitmap = realCib;
    return `undecodable files get the message on both steps and the page works; 6000x4000 is worked on at 900x600; a turned (EXIF 6) photo took ${turnedDecodes} decode(s)`;
  },
  // Two photos chosen back to back: the page shows the second, even when the first (large) one finishes decoding last.
  async 'cutout-twice'() {
    const yieldTurn = () => new Promise(res => { const ch = new MessageChannel(); ch.port1.onmessage = () => res(); ch.port2.postMessage(0); });
    const settled = async f => { for (let n = 0; n < 3_000_000 && !f(); n++) await yieldTurn(); return f(); };
    await go('#/cutout?cat=pumpkin');
    expect($('#cutout-file').tabIndex === -1, `the file input is a tab stop (tabIndex ${$('#cutout-file').tabIndex})`);
    const png = async (w, h, col) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d'); x.fillStyle = col; x.fillRect(0, 0, w, h);
      let b = null; c.toBlob(r => { b = r; }, 'image/png');
      await settled(() => b); c.width = c.height = 1;
      return new File([b], 'p.png', { type: 'image/png' });
    };
    const bigF = await png(6000, 4000, '#4a6a9a'), smallF = await png(200, 100, '#e0842a');
    let done = 0;
    $('#page').addEventListener('cutout-loaded', () => { done++; });
    for (const f of [bigF, smallF]) {
      const dt = new DataTransfer(); dt.items.add(f);
      $('#cutout-file').files = dt.files;
      $('#cutout-file').dispatchEvent(new Event('change', { bubbles: true }));
    }
    expect(await settled(() => done >= 2), 'the page never finished both loads');
    await wait(200);
    expect($('.cut-stage').dataset.work === '200x100', `working size ${$('.cut-stage').dataset.work}, expected 200x100 (the second photo)`);
    return 'the second of two quick photos is the one shown; the file input is not a tab stop';
  },
  // The cut-out page can be painted with the keyboard: Tab to the photo, Space lowers/lifts the pen, arrows move it,
  // Esc or leaving the photo lifts it, one lowered pen is one undo step.
  async 'cutout-keys'() {
    const until = async (f, ms = 4000) => { for (let t = 0; t < ms && !f(); t += 30) await wait(30); return f(); };
    await go('#/cutout?cat=pumpkin');
    const openPhoto = async () => {
      const W = 300, H = 240, c = document.createElement('canvas');
      c.width = W; c.height = H;
      const x = c.getContext('2d');
      for (let i = 0; i < 20; i++) { x.fillStyle = i % 2 ? '#3b5a8c' : '#6d7fa8'; x.fillRect(i * 15, 0, 15, H); }
      x.fillStyle = '#e0842a'; x.beginPath(); x.arc(150, 120, 70, 0, Math.PI * 2); x.fill();
      const file = new File([await new Promise(r => c.toBlob(r, 'image/png'))], 'cat.png', { type: 'image/png' });
      let done = false;
      $('#page').addEventListener('cutout-loaded', () => { done = true; }, { once: true });
      const dt = new DataTransfer(); dt.items.add(file);
      $('#cutout-file').files = dt.files;
      $('#cutout-file').dispatchEvent(new Event('change', { bubbles: true }));
      await until(() => done && !$('.cut-editor').hidden, 6000);
    };
    await openPhoto();
    const stage = $('.cut-stage'), save = button('SAVE POSE'), note = () => $('.cut-box .note[role=status]').textContent;
    expect(stage.tabIndex === 0, `the photo is not a tab stop (tabIndex ${stage.tabIndex})`);
    expect(save.disabled, 'SAVE POSE is on before anything is painted');
    $('#brush').value = '30'; $('#brush').dispatchEvent(new Event('input'));
    stage.focus();
    const key = (k, extra = {}) => { const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra }); stage.dispatchEvent(e); return e; };
    const cutPixels = async () => {
      await wait(250);
      const d = $('.cut-preview').getContext('2d').getImageData(0, 0, 300, 190).data;
      let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
      return n;
    };
    expect(stage.dataset.pen === 'up', `the pen starts up (got ${stage.dataset.pen})`);
    expect(key(' ').defaultPrevented, 'Space was not swallowed');
    expect(stage.dataset.pen === 'down' && note().startsWith('Pen down'), `Space: pen ${stage.dataset.pen}, note "${note()}"`);
    for (let i = 0; i < 8; i++) expect(key('ArrowRight').defaultPrevented, 'ArrowRight was not swallowed');
    for (let i = 0; i < 4; i++) expect(key('ArrowDown').defaultPrevented, 'ArrowDown was not swallowed');
    expect(await until(() => !save.disabled), 'SAVE POSE is still off after painting with the keys');
    expect(key(' ').defaultPrevented, 'the second Space was not swallowed');
    expect(stage.dataset.pen === 'up' && note().startsWith('Pen up.'), `second Space: pen ${stage.dataset.pen}, note "${note()}"`);
    const before = await cutPixels();
    expect(before > 0, 'nothing was cut out');
    for (const k of ['ArrowLeft', 'ArrowUp', 'ArrowLeft']) key(k);
    expect(await cutPixels() === before, 'arrows with the pen up painted');
    key('Enter');
    expect(stage.dataset.pen === 'down', 'Enter did not lower the pen');
    key('Enter');
    expect(stage.dataset.pen === 'up', 'Enter did not lift the pen');
    key(' ');
    const esc = key('Escape');
    expect(esc.defaultPrevented && stage.dataset.pen === 'up', `Escape with the pen down: swallowed ${esc.defaultPrevented}, pen ${stage.dataset.pen}`);
    expect(!key('Escape').defaultPrevented, 'Escape with the pen up was swallowed (it must reach the page)');
    expect(!key('a').defaultPrevented, 'a letter key was swallowed');
    key(' ');
    stage.dispatchEvent(new Event('blur'));
    expect(stage.dataset.pen === 'up', 'blur did not lift the pen');
    key(' ');
    expect(stage.dataset.pen === 'down', 'the pen did not go down again');
    await openPhoto();
    expect(stage.dataset.pen === 'up', 'a new photo left the pen down');
    expect(await until(() => save.disabled), 'SAVE POSE is on for a fresh photo');
    key(' '); for (let i = 0; i < 3; i++) key('ArrowRight'); key(' ');
    expect(await until(() => !save.disabled), 'SAVE POSE is off after a second stroke');
    button('UNDO').click();
    expect(await until(() => save.disabled), 'UNDO did not take back the whole keyboard stroke');
    return 'the photo is a tab stop; Space/Enter lower and lift the pen, arrows paint only while it is down, Esc/blur/new photo lift it, one stroke is one undo';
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

// Choose a fixture file the way the Add page's file picker would.
async function pickPack(name) {
  const bytes = await (await fetch(`../test/fixtures/packs/${name}`)).arrayBuffer();
  const dt = new DataTransfer();
  dt.items.add(new File([bytes], name));
  const input = $('#pack-file');
  input.files = dt.files;
  input.dispatchEvent(new Event('change'));
}

const SHOTS = {
  // Cat files: a good one added from the Add page, a hostile one refused (stays on the Add page, says why).
  async 'pack-ok'() { await go('#/add'); await pickPack('demo-pumpkin.deskycat'); },
  async 'pack-bad'() { await go('#/add'); await pickPack('evil-path.deskycat'); },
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
  async welcome1() { await go('#/welcome'); },
  async welcome2() { await go('#/welcome'); await wait(60); button('NEXT').click(); },
  async welcome3() { await go('#/welcome'); await wait(60); button('NEXT').click(); await wait(30); button('NEXT').click(); },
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
