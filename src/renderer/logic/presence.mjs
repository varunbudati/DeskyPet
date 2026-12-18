// Day and presence: the pure rules (no clock, no brain). The part (parts/presence.mjs) applies them.
// The cats never read a clock: the main process sends the local hour, the local date and the seconds since your
// last input (src/main/presence.mjs), and the part works from those numbers.

// Night: 23:00 to 06:00 on the PC's clock. Each weight is multiplied by NIGHT[k] ** strength; calm cats are the sleepiest,
// playful ones the least. Every multiplier is positive, so no choice is ever removed, only made rarer or likelier.
export const NIGHT = Object.freeze({ sleep: 5, loaf: 1.5, walk: 0.3, ascend: 0.3, descend: 0.5, roam: 0.2 });
export const NIGHT_STRENGTH = Object.freeze({ calm: 1, normal: 0.85, playful: 0.6 });
export const NIGHT_REST = 1.8;   // naps and sits last about this much longer at night (also scaled by strength)
// You left the PC: whatever decision comes up while she is not yet curled up leans hard towards sleep.
export const IDLE = Object.freeze({ sleep: 8, loaf: 1.5, walk: 0.2, ascend: 0.2, descend: 0.3, roam: 0.1 });
// Seconds with no input before the cats think you are away, by Activity (calm cats nap sooner).
export const AWAY_AFTER = Object.freeze({ calm: 360, normal: 600, playful: 900 });
export const GREET_WINDOW = 20;       // s after a pointer return in which the first pointer move is greeted
export const POINTER_RETURN = 2.5;    // s: the pointer moved at most this long before the return was seen = a pointer return
export const GREET_SPEED = 1.8;       // the trot to the cursor
export const GREET_SIT = 6;           // s she sits looking at the cursor
export const WAKE_STRETCH = 1.5;      // s
export const MORNING_STRETCH = 2.6;   // s
export const MORNING = Object.freeze({ from: 6, to: 11 });   // an app start inside these hours counts as a morning

export const isNight = hour => Number.isFinite(hour) && (hour >= 23 || hour < 6);
export const strengthOf = activity => NIGHT_STRENGTH[activity] ?? NIGHT_STRENGTH.normal;
export const awayAfter = activity => AWAY_AFTER[activity] ?? AWAY_AFTER.normal;

// Night as partial mods (see behavior.mjs combineMods): frozen objects built once per strength, all multipliers > 0.
const nightCache = new Map();
export function nightMods(activity) {
  const s = strengthOf(activity);
  let m = nightCache.get(s);
  if (!m) {
    const weights = {};
    for (const k of Object.keys(NIGHT)) weights[k] = NIGHT[k] ** s;
    m = Object.freeze({ weights: Object.freeze(weights), rest: NIGHT_REST ** s });
    nightCache.set(s, m);
  }
  return m;
}

// 'YYYY-MM-DD' of a Date in local time ('' when the date is not valid).
export function localDate(d) {
  if (!(d instanceof Date) || !Number.isFinite(d.getTime())) return '';
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export const localHour = d => (d instanceof Date && Number.isFinite(d.getTime()) ? d.getHours() + d.getMinutes() / 60 : NaN);

// A number of seconds from an untrusted source: finite and >= 0, else 0.
export const cleanSeconds = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

// Is the clock inside the morning window (06:00 to 11:00)?
export const inMorning = hour => Number.isFinite(hour) && hour >= MORNING.from && hour < MORNING.to;

// Does the clock now say a morning stretch is due? Only inside the morning window, only for a valid date that sorts after the
// latest done date (one stretch per date, never for an older one), and never at night.
export function morningDue({ hour, date, doneDate }) {
  if (!inMorning(hour) || isNight(hour)) return false;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  return date > (doneDate || '');
}
