// What the diary says: a few short, friendly lines for today and a 7-day strip of sleep. Pure, so node tests load it.
// No exclamation marks, no clock times. The nap line is minutes asleep that day, never a claim about one long stretch.
import { keyBefore, keyDate, KEEP_DAYS } from './diary.mjs';

const TIMES = ['', 'once', 'twice'];
export const times = n => TIMES[n] || `${n} times`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// 130 -> "2 h 10 min", 120 -> "2 h", 45 -> "45 min"; nothing under a minute.
export function duration(minutes) {
  const m = Math.round(minutes);
  if (m < 1) return '';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

const WHERE = { floor: 'at the bottom of the screen', window: 'on a window', cushion: 'on her cushion' };
// ", mostly at the bottom of the screen" when one place has at least 60% of her nap time.
function mostly(at) {
  if (!at) return '';
  const total = Object.values(at).reduce((a, b) => a + b, 0);
  const [place, mins] = Object.entries(at).sort((a, b) => b[1] - a[1])[0] || [];
  return place && WHERE[place] && total > 0 && mins / total >= 0.6 ? `, mostly ${WHERE[place]}` : '';
}

// Today's lines for one cat, most interesting first, at most `max`.
// `day` is her record for today (or undefined); `nameOf(id)` names a cuddle partner.
export function todayLines(day, nameOf = id => id, max = 4) {
  const d = day || {};
  const nap = duration(d.sleep || 0);
  const out = [];
  if (nap) out.push(`Napped ${nap}${mostly(d.sleepAt)}`);
  if (d.windows) out.push(`Climbed onto ${plural(d.windows, 'window', 'windows')}`);
  if (d.pets) out.push(`Petted ${times(d.pets)}`);
  const partners = Object.entries(d.cuddles || {}).sort((a, b) => b[1] - a[1]);
  if (partners.length) {
    const [id, n] = partners[0];
    out.push(`Cuddled with ${nameOf(id)} ${times(n)}`);
  }
  if (d.plays) out.push(`Played ${times(d.plays)}`);
  const widths = Math.round(d.walk || 0);
  if (widths >= 1) out.push(`Wandered about ${widths === 1 ? 'a screen width' : `${widths} screen widths`}`);
  return out.slice(0, max);
}

// What to say when there are no lines. `hasHistory`: any earlier day has something.
export function emptyLine(name, hasHistory) {
  return hasHistory
    ? `${name} hasn't got up to much yet today.`
    : `Nothing in ${name}'s diary yet. Once she has been out for a while, what she gets up to shows up here.`;
}

// Seven bars, oldest first, ending today: { key, letter, minutes, blocks (0-8), label }.
export function weekStrip(days, id, todayKey, max = 8) {
  const keys = [];
  for (let i = KEEP_DAYS - 1; i >= 0; i--) keys.push(keyBefore(todayKey, i));
  const mins = keys.map(k => Math.round(days?.[k]?.[id]?.sleep || 0));
  const top = Math.max(...mins);
  return keys.map((key, i) => {
    const m = mins[i], dow = keyDate(key).getDay();
    const blocks = m > 0 ? Math.max(1, Math.round((max * m) / top)) : 0;
    const name = i === KEEP_DAYS - 1 ? 'Today' : keyDate(key).toLocaleDateString('en-US', { weekday: 'long' });
    return { key, letter: 'SMTWTFS'[dow], minutes: m, blocks, label: m ? `${name}: ${duration(m)} asleep` : `${name}: no naps seen` };
  });
}

export const hasAnyHistory = (days, id, todayKey) => Object.keys(days || {}).some(k => k !== todayKey && days[k]?.[id]);
