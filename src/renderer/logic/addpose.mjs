// Adding one photo pose to a cat's `photos` (what the in-app cut-out editor
// saves). Pure: the renderer suggests names and checks the form with it, and
// the main process uses the same rules before it writes anything.
import { POSE_HEIGHT, MAX_STATE_POSES } from './catdef.mjs';

// The behaviours a photo can be for, as the editor offers them (the brain's
// photo states; tools/make_cutout.py's --states also allows stand, jump, cuddle).
export const POSE_STATES = ['sit', 'sleep', 'loaf', 'walk', 'stretch', 'bat', 'pet', 'fall', 'climb', 'held', 'bellyroll'];
// A starting height for each, from docs/ADD_A_CAT.md (pixels on screen at size M).
export const SUGGESTED_HEIGHT = { sit: 110, sleep: 70, loaf: 70, walk: 95, stretch: 62, bat: 100, pet: 105, fall: 100, climb: 100, held: 100, bellyroll: 70 };
export const POSE_NAME_RE = /^[A-Za-z0-9_-]{1,32}$/;
export const MAX_POSES = 60;   // most photo poses one cat may have (bounds her folder)

const FORBIDDEN = ['__proto__', 'constructor', 'prototype'];
// Windows cannot make a file with these names (con.png is the console), nor can a name end in a dot or space (the pattern has neither).
const DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

export function poseFile(name) { return `photos/${name}.png`; }

// The first free pose name for a base: sit, sit2, sit3...
export function freePoseName(poses, base) {
  // Taken: a pose key equal ignoring case, or a pose whose file or frames already name photos/<name>.png (a file system may ignore case).
  const taken = n => {
    if (!poses) return false;
    const want = poseFile(n).toLowerCase(), key = n.toLowerCase();
    const same = f => typeof f === 'string' && f.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase() === want;   // hand-written paths: \ is /, a leading ./ is nothing
    return Object.entries(poses).some(([k, p]) => k.toLowerCase() === key || same(p?.file) || (Array.isArray(p?.frames) && p.frames.some(same)));
  };
  const root = String(base).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 28) || 'pose';
  let name = root;
  for (let n = 2; taken(name); n++) name = `${root}${n}`;
  return name;
}

// Validates a request to add a pose ({ name, png, height, facing, states }; the picture is checked in catstore). Returns { ok: true, value } or { ok: false, error }.
export function checkPoseRequest(req, existingPoses) {
  const r = isObj(req) ? req : {};
  const { name, height: h, facing, states } = r;
  if (typeof name !== 'string' || !POSE_NAME_RE.test(name) || FORBIDDEN.includes(name) || DEVICE.test(name)) return { ok: false, error: 'bad pose name' };
  // A file system that ignores case (Windows, macOS) would put Sit.png over sit.png, so names that differ only in case clash.
  if (existingPoses && Object.keys(existingPoses).some(k => k.toLowerCase() === name.toLowerCase())) return { ok: false, error: `pose ${name} already exists` };
  if (existingPoses && Object.keys(existingPoses).length >= MAX_POSES) return { ok: false, error: `a cat can have ${MAX_POSES} photo poses at most` };
  if (!(typeof h === 'number' && Number.isFinite(h) && h >= POSE_HEIGHT.min && h <= POSE_HEIGHT.max)) {
    return { ok: false, error: `height must be ${POSE_HEIGHT.min} to ${POSE_HEIGHT.max}` };
  }
  if (![-1, 0, 1].includes(facing)) return { ok: false, error: 'facing must be -1, 0 or 1' };
  if (!Array.isArray(states) || states.length === 0 || !states.every(s => POSE_STATES.includes(s))) return { ok: false, error: 'pick at least one behaviour' };
  return { ok: true, value: { name, h: Math.round(h), facing, states: [...new Set(states)] } };
}

// A copy of a cat.json's `photos` with the pose added: it goes into `poses`,
// and is appended to each chosen state's list (the --add-to-states way: what
// the state already shows stays). A state written as one name becomes a list;
// one left with a single name is written as a plain string again. Everything
// else in `photos` is left as stored. A state already at its limit is an error.
export function appendPose(photos, { name, h, facing, states }) {
  const base = isObj(photos) ? photos : {};
  const poses = { ...(isObj(base.poses) ? base.poses : {}) };
  const out = { ...base, poses, states: { ...(isObj(base.states) ? base.states : {}) } };
  poses[name] = { file: poseFile(name), h, facing };
  for (const s of states) {
    const list = [].concat(out.states[s] ?? []).filter(n => typeof n === 'string');
    if (!list.includes(name)) list.push(name);
    if (list.length > MAX_STATE_POSES) throw new Error(`${s} already has ${MAX_STATE_POSES} photos`);
    out.states[s] = list.length === 1 ? list[0] : list;
  }
  return out;
}
