// The welcome: three short steps for a brand-new install (and SHOW THE WELCOME AGAIN in Help). Each step finishes by
// itself when the cats do the thing (main passes on what they did while this window is open), and every step can be
// skipped. The state lives in logic/welcome.mjs; this only draws it. Nothing is saved: whether it opens by itself is
// decided by main from the profile folder, never by a setting.
import { renderDesignPreview } from '../../looks/pixel.mjs';
import { h, fitCanvas, designOf } from '../ui.mjs';
import { STEPS, LAST, initialWelcome, welcomeEvent, next, back, skip, trayHint, treatCopy, treatRefusal } from '../../logic/welcome.mjs';

const NOTOUCH = "On this desktop the cats can't be petted or picked up";
const COPY = [
  { title: 'MEET THE CATS',
    body: 'They live on your desktop now. Slide the pointer over one and click her: she will enjoy it.',
    wait: 'Waiting for you to pet a cat...', ok: 'She liked that.',
    noTouch: `They live on your desktop now. ${NOTOUCH}, but you can give them a treat.` },
  { title: 'PICK ONE UP',
    body: 'Press on a cat and hold: she hangs by her scruff. Let go over a window and she lands on its top edge.',
    wait: 'Waiting for you to put a cat down...', ok: 'Landed. She will do that on her own too.',
    noTouch: `${NOTOUCH}, so there is nothing to try here. They still walk, climb and sleep on their own.` },
  { title: 'THE REST IS IN THE TRAY',
    body: 'DesktopPet has no window to keep open. Everything else (which cats are out, size, a toy, quiet time) is in the menu of its tray icon.',
    wait: '', ok: '' },
];

export function mount(root, app) {
  const { api, state } = app;
  let s = initialWelcome();
  let treatMsg = '';
  const fallback = { canTouch: true, platform: window.petApp?.platform };
  // null until main has said what the desktop can touch (a local call, milliseconds): the first frame shows no copy rather than a wrong one.
  // Without the call (no `welcomeInfo`) it starts as the default.
  let info = api.welcomeInfo ? null : fallback;
  let alive = true;

  const closeWelcome = () => { location.hash = '#/cats'; };

  const canvases = [];
  const cast = h('div', { class: 'welcome-cast', 'aria-hidden': 'true' });
  const pips = h('ol', { class: 'pips', 'aria-label': 'Steps' }, STEPS.map((_, i) => h('li', { text: String(i + 1) })));
  const title = h('h1', { class: 'lbl welcome-title', id: 'welcome-h' });
  const body = h('p', { class: 'welcome-body' });
  const status = h('p', { class: 'welcome-status', role: 'status', 'aria-live': 'polite' });
  const extra = h('div', { class: 'welcome-extra' });
  const skipBtn = h('button', { type: 'button', class: 'btn ghost', text: 'SKIP', onclick: () => { s = skip(s); closeWelcome(); } });
  const backBtn = h('button', { type: 'button', class: 'btn ghost', text: 'BACK', onclick: () => { s = back(s); draw(); } });
  const nextBtn = h('button', { type: 'button', class: 'btn', onclick: () => { s = next(s); if (s.closed) closeWelcome(); else draw(); } });

  root.append(h('section', { class: 'page welcome-page', 'aria-labelledby': 'welcome-h' },
    h('div', { class: 'box welcome' }, cast, pips, title, body, extra, status,
      h('div', { class: 'actions welcome-actions' }, skipBtn, h('span', { class: 'spacer' }), backBtn, nextBtn))));

  // Up to three of the cats, sitting on a floor.
  for (const cat of state.cats.filter(c => c.pixel).slice(0, 3)) {
    const canvas = h('canvas', { class: 'avatar' });
    fitCanvas(canvas, 3);
    cast.append(canvas);
    canvases.push({ canvas, cat });
  }
  const stopAnim = app.animate(t => {
    canvases.forEach(({ canvas, cat }, i) => renderDesignPreview(canvas, designOf(cat, state.settings), i % 2 ? 'loaf' : 'sit', t + i * 0.7));
  }, 4);

  function treatButton() {
    const btn = h('button', { type: 'button', class: 'btn', text: 'GIVE THEM A TREAT' });
    const note = h('p', { class: 'note', 'aria-live': 'polite', text: treatMsg || treatCopy(info.platform).hint });
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      let res = null;
      try { res = await api.giveTreat(); } catch (err) { console.error(err); }
      treatMsg = res && res.ok ? treatCopy(info.platform).look : treatRefusal(res && res.why);
      note.textContent = treatMsg;
      btn.disabled = false;
    });
    return [btn, note];
  }

  function trayStep() {
    const paused = !!state.settings.paused;
    const hide = h('button', { type: 'button', class: 'btn ghost', text: paused ? 'BRING THE CATS BACK' : 'HIDE THE CATS', onclick: () => app.setSettings({ paused: !paused }) });
    return [
      h('div', { class: 'tray-hint' }, h('img', { src: '/assets/icons/tray.png', alt: '', width: 24, height: 24 }), h('p', { text: trayHint(info.platform) })),
      h('p', { class: 'welcome-body' }, 'Want them out of your way? Pause hides every cat at once and stops all of it, and nothing is lost: the same switch in the tray menu (Pause (hide cats)) or in Settings brings them back.'),
      h('div', { class: 'row' }, hide),
      h('p', { class: 'note', text: paused ? 'The cats are hidden. Press the button again, or use the tray menu, to bring them back.' : 'You can try it now: they come right back.' }),
    ];
  }

  function draw() {
    const c = COPY[s.step], pending = info === null, touch = pending || info.canTouch !== false, untouchable = !touch && s.step < LAST;
    const done = s.done[s.step];
    [...pips.children].forEach((li, i) => {
      li.className = i === s.step ? 'now' : s.done[i] || i < s.step ? 'did' : '';
      if (i === s.step) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
    title.textContent = `${s.step + 1}/${STEPS.length}  ${c.title}`;
    body.textContent = pending ? '' : untouchable ? c.noTouch : c.body;
    status.textContent = pending || untouchable ? '' : done ? c.ok : c.wait;
    status.classList.toggle('ok', !pending && !untouchable && done);
    extra.replaceChildren(...(pending ? [] : s.step === 0 ? treatButton() : s.step === LAST ? trayStep() : []));
    backBtn.hidden = s.step === 0;
    nextBtn.textContent = s.step === LAST ? 'DONE' : 'NEXT';
    // NEXT is the main button once the step is done, and always where nothing here can be touched.
    nextBtn.classList.toggle('ghost', !done && !untouchable && s.step !== LAST);
    skipBtn.hidden = s.step === LAST;
  }

  const off = api.onWelcomeEvent?.(ev => { s = welcomeEvent(s, ev?.type); draw(); });
  draw();
  if (api.welcomeInfo) {
    const answer = r => {
      if (!alive) return;
      info = r && typeof r === 'object' ? { canTouch: r.canTouch !== false, platform: typeof r.platform === 'string' ? r.platform : fallback.platform } : fallback;   // no answer: today's copy
      draw();
    };
    Promise.resolve(api.welcomeInfo()).then(answer, () => answer(null));
  }
  return {
    unmount() { alive = false; stopAnim(); if (typeof off === 'function') off(); },
    update(what) { if (what === 'settings' && s.step === LAST) draw(); },
  };
}
