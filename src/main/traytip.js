// The tray tooltip as pure data (main.js sets it; traytip.mjs re-exports this for ES modules and tests).
// "DesktopPet: Molly napping, Ciggy playing". A running focus session keeps its own text ("Focus: 12 min left") and wins; with nobody out
// it is just "DesktopPet". A tooltip is plain text on every platform (only menu labels are read for mnemonics), so `&` is never doubled.
'use strict';
const { focusTooltip } = require('./focusmenu');

const BASE = 'DesktopPet';
// Windows cuts a tooltip at 127 UTF-16 code units (`.length` counts exactly those). Whole cats are dropped into " +N more": a name is never
// cut, so an emoji (a surrogate pair) is never split either.
const TIP_MAX = 127;

// The Cats page's own words (app/status.mjs) for the states it has, plus the ones a tooltip can meet that it does not name.
const WORDS = {
  sleep: 'napping', loaf: 'napping', cuddle: 'cuddling', walk: 'wandering',
  climb: 'climbing', jump: 'climbing', fall: 'climbing', held: 'being held', pet: 'purring',
  bat: 'playing', bellyroll: 'playing', stretch: 'stretching', sniff: 'sniffing',
};
const stateWord = state => WORDS[state] || 'resting';

const nameOf = c => String((c && (c.name || c.id)) ?? '').replace(/[\r\n\t]+/g, ' ').trim();

function trayTooltip({ focus, cats } = {}) {
  const focusText = focusTooltip(focus);
  if (focusText) return focusText;
  const entries = (Array.isArray(cats) ? cats : []).map(c => ({ name: nameOf(c), state: c && c.state })).filter(c => c.name)
    .map(c => `${c.name} ${stateWord(c.state)}`);
  if (!entries.length) return BASE;
  for (let k = entries.length; k >= 0; k--) {
    const shown = entries.slice(0, k).join(', '), more = entries.length - k;
    const tip = `${BASE}: ${more ? (shown ? `${shown} +${more} more` : `+${more} more`) : shown}`;
    if (tip.length <= TIP_MAX) return tip;
  }
  return BASE;
}

module.exports = { trayTooltip, stateWord, TIP_MAX, BASE_TOOLTIP: BASE };
