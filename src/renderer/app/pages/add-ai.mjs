// The Add page's AI tab: the prompt that has an AI assistant turn your photos
// into a photo cat (or, for a cat being changed, `target`, add photos to
// her), then RELOAD CATS to see what it made. The app itself does no photo
// processing; main only builds the prompt text.
import { reloadNews, errorText } from '../catinfo.mjs';
import { h } from '../ui.mjs';

const PRIVACY = [
  "The cut-outs are made on your PC. The assistant does look at your photos to choose poses, so they're seen by whichever AI service you use.",
  'No AI? A photo cat can also start as a pixel cat and get photos later.',
];

// `name` is the Add page's name field. Returns { el, slot (where a new
// cat's name field goes), opened() (the tab was shown), stop() }.
export function aiTab(app, { target, name }) {
  const { state, api } = app;
  let folderPath = null, promptText = '', expected = target?.id ?? null, seq = 0, timer = 0;
  const pick = h('button', { type: 'button', class: 'btn ghost small', text: 'PICK FOLDER…' });
  const folder = h('code', { class: 'path dim', text: 'No folder picked yet' });
  const promptBox = h('pre', { class: 'prompt waiting', 'aria-label': 'The prompt' });
  const copy = h('button', { type: 'button', class: 'btn', text: 'COPY PROMPT', disabled: true });
  const copyMsg = h('p', { class: 'note copy-msg', role: 'status' });
  const kitWarn = h('p', { class: 'note copy-msg kit-warn', role: 'status' });
  const reload = h('button', { type: 'button', class: 'btn ghost small', text: 'RELOAD CATS' });
  const news = h('p', { class: 'news', role: 'status' });
  const slot = h('div', { class: 'name-slot' });
  const step = (n, ...kids) => h('li', { class: 'step' },
    h('span', { class: 'num', 'aria-hidden': 'true', text: String(n) }), h('div', { class: 'step-body' }, ...kids));

  const el = h('div', { class: 'panel ai', role: 'tabpanel', id: 'panel-ai', 'aria-labelledby': 'tab-ai' },
    h('div', { class: 'box ai-box' },
      target ? h('p', { class: 'for-cat' }, 'Adding photos for ', h('b', { text: target.name }), ". They go in the cat's own folder.") : slot,
      h('ol', { class: 'steps' },
        step(1, h('p', { text: 'Put 10–40 photos of your cat in a folder: the whole cat in frame, different poses. Short videos of walking or rolling are a bonus.' }),
          h('div', { class: 'row' }, pick, folder)),
        step(2, h('div', { class: 'step-head' }, h('p', { text: 'Open an AI coding assistant (e.g. Claude Code) and paste this prompt:' }), copy),
          promptBox, kitWarn, copyMsg),
        step(3, target
          ? h('p', {}, "When the assistant says it's done, press RELOAD CATS and the photos show up on ", h('span', { text: target.name }), "'s page.")
          : h('p', {}, "When the assistant says it's done, press RELOAD CATS and ", name.span('your cat'), ' shows up under YOUR CATS.'),
        h('div', { class: 'row' }, reload), news)),
      PRIVACY.map(t => h('p', { class: 'note privacy', text: t })),
      // for a cat that exists, the no-AI way (the cut-out page)
      target ? h('p', { class: 'note no-ai' }, 'No AI assistant? ', h('a', { href: `#/cutout?cat=${target.id}`, text: 'CUT OUT A PHOTO HERE' })) : null));

  pick.addEventListener('click', async () => {
    pick.disabled = true;
    try {
      const p = await api.pickFolder();
      if (p) { folderPath = p; folder.textContent = p; folder.classList.remove('dim'); await makePrompt(); }
    } catch (err) { console.error(err); app.say("Couldn't open the folder picker."); }
    finally { pick.disabled = false; }
  });

  // The prompt for the name and folder as they are now; a newer call wins.
  async function makePrompt() {
    clearTimeout(timer);
    const nm = target ? target.name : name.value();
    const mine = ++seq;
    copyMsg.textContent = '';
    kitWarn.textContent = '';
    if (!nm || !folderPath) {
      promptText = '';
      copy.disabled = true;
      promptBox.classList.add('waiting');
      promptBox.textContent = !nm
        ? 'Give your cat a name above and pick the folder in step 1: the prompt appears here.'
        : 'Pick the folder in step 1: the prompt appears here.';
      return;
    }
    try {
      const r = await api.buildPrompt(target ? { name: nm, photosDir: folderPath, id: target.id } : { name: nm, photosDir: folderPath });
      if (mine !== seq) return;
      promptText = r.text;
      promptBox.textContent = r.text;
      promptBox.classList.remove('waiting');
      copy.disabled = false;
      kitWarn.textContent = r.warning || '';
      if (!target) expected = String(r.catDir).split(/[\\/]/).pop();
    } catch (err) {
      if (mine !== seq) return;
      console.error(err);
      promptText = '';
      copy.disabled = true;
      promptBox.textContent = `Couldn't make the prompt: ${errorText(err)}`;
    }
  }
  // A new cat's prompt follows her name as it's typed.
  name.onInput(() => { if (!target && folderPath) { clearTimeout(timer); timer = setTimeout(makePrompt, 250); } });

  copy.addEventListener('click', async () => {
    if (!promptText) return;
    try {
      await navigator.clipboard.writeText(promptText);
      copyMsg.textContent = 'Copied. Paste it into your AI assistant.';
    } catch (err) {
      console.error(err);
      const r = document.createRange();
      r.selectNodeContents(promptBox);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      copyMsg.textContent = 'Press Ctrl+C to copy the selected prompt.';
    }
  });

  reload.addEventListener('click', async () => {
    reload.disabled = true;
    news.replaceChildren();
    const before = state.cats;
    const ok = await app.reloadCats();
    reload.disabled = false;
    if (!ok) return;
    const n = reloadNews({ before, after: state.cats, problems: state.problems, target: expected, name: target?.name ?? (name.value() || undefined) });
    news.className = `news ${n.kind}`;
    news.replaceChildren(n.text);
    if (n.kind === 'new' || n.kind === 'photos' || n.kind === 'updated') news.append(' ', h('a', { href: `#/cat/${n.id}`, text: "OPEN THE CAT'S PAGE" }));
    if (n.kind === 'problem') news.append(' ', h('a', { href: '#/cats', text: 'SEE YOUR CATS' }));
  });

  return { el, slot, opened: makePrompt, stop() { clearTimeout(timer); seq++; } };
}
