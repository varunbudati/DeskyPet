// The Help box on the Settings page: copy diagnostics (shown first, never sent
// anywhere), back up and restore settings and cats, and reset settings.
import { h } from '../ui.mjs';
import { resetDetail, DIAG_NOTE, savedMessage, restoredMessage } from '../helptext.mjs';

// The graphics card's name from a throwaway WebGL context (nothing is drawn); '' when unavailable.
export function graphicsName() {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
  } catch { return ''; }
}

// help.js never throws to the page: a failure comes back as { status: 'error', reason }.
const failed = r => r?.status === 'error';

export function helpBox() {
  const api = window.petApp;
  let alive = true;
  const preview = h('pre', { class: 'diag-text', tabindex: '0', 'aria-label': 'The diagnostics text that would be copied', hidden: true });
  const show = h('button', { type: 'button', class: 'btn ghost small', text: 'SHOW DIAGNOSTICS' });
  const copy = h('button', { type: 'button', class: 'btn small', text: 'COPY', hidden: true });
  const msg = h('p', { class: 'note', role: 'status', 'aria-live': 'polite' });

  show.addEventListener('click', async () => {
    show.disabled = true;
    try {
      const text = await api.getDiagnostics(graphicsName());
      if (typeof text !== 'string' || !text) throw new Error('no text');
      preview.textContent = text; preview.hidden = copy.hidden = false; msg.textContent = DIAG_NOTE;
    } catch { preview.hidden = copy.hidden = true; msg.textContent = "Couldn't gather the diagnostics."; }
    if (alive) show.disabled = false;
  });
  copy.addEventListener('click', async () => {
    try {
      if (failed(await api.copyText(preview.textContent))) throw new Error('copy failed');
      msg.textContent = 'Copied. Paste it into your bug report.';
    }
    catch { msg.textContent = "Couldn't copy. Select the text above and copy it by hand."; }
  });

  const save = h('button', { type: 'button', class: 'btn ghost small', text: 'BACK UP…' });
  const load = h('button', { type: 'button', class: 'btn ghost small', text: 'RESTORE…' });
  const bmsg = h('p', { class: 'note', role: 'status', 'aria-live': 'polite' });
  const guard = async (btn, fn) => {
    btn.disabled = true; bmsg.textContent = '';
    try { await fn(); } catch { bmsg.textContent = 'Something went wrong. Nothing was changed.'; }
    if (alive) btn.disabled = false;
  };
  save.addEventListener('click', () => guard(save, async () => {
    const r = await api.exportBackup();
    bmsg.textContent = r?.status === 'saved' ? savedMessage(r) : r?.status === 'error' ? `Couldn't back up: ${r.reason}` : '';
  }));
  load.addEventListener('click', () => guard(load, async () => {
    const r = await api.importBackup();
    bmsg.textContent = r?.status === 'restored' ? restoredMessage(r) : r?.status === 'error' ? `Couldn't restore: ${r.reason}` : '';
  }));

  // Reset asks first, in the page: the question replaces the button until answered.
  const welcome = h('a', { class: 'btn ghost small', href: '#/welcome', text: 'SHOW THE WELCOME AGAIN' });
  const reset = h('button', { type: 'button', class: 'btn ghost small', text: 'RESET SETTINGS' });
  const ask = h('p', { class: 'note', id: 'reset-q', text: resetDetail(window.petApp?.platform && window.petApp.platform !== 'win32' ? 'Start at login' : 'Start with Windows'), hidden: true });
  const yes = h('button', { type: 'button', class: 'btn danger small', text: 'YES, RESET', hidden: true });
  const no = h('button', { type: 'button', class: 'btn ghost small', text: 'CANCEL', hidden: true });
  const rmsg = h('p', { class: 'note', role: 'status', 'aria-live': 'polite' });
  const asking = on => { ask.hidden = yes.hidden = no.hidden = !on; reset.hidden = on; };
  reset.addEventListener('click', () => { rmsg.textContent = ''; asking(true); yes.focus(); });
  no.addEventListener('click', () => { asking(false); reset.focus(); });
  yes.addEventListener('click', async () => {
    yes.disabled = true;
    try {
      const r = await api.resetSettings();
      if (failed(r)) throw new Error('reset failed');
      rmsg.textContent = 'Settings are back to their defaults.';
    } catch { rmsg.textContent = "Couldn't reset the settings."; }
    yes.disabled = false; asking(false); reset.focus();
  });

  const box = h('div', { class: 'box wide help-box' },
    h('h2', { class: 'lbl', id: 'help-h', text: 'HELP AND BACKUP' }),
    h('div', { class: 'row' }, show, copy, h('span', { class: 'note', text: 'Shows what a bug report needs. Nothing is sent anywhere.' })),
    preview, msg,
    h('div', { class: 'row help-row' }, save, load, h('span', { class: 'note', text: 'One file with your settings and your own cats, kept on your computer.' })),
    bmsg,
    h('div', { class: 'row help-row' }, welcome, h('span', { class: 'note', text: 'The three-step tour of the cats and the tray icon.' })),
    h('div', { class: 'row help-row' }, reset), ask, h('div', { class: 'row' }, yes, no), rmsg);
  return { box, stop() { alive = false; } };
}
