// The plain-text block "Copy diagnostics" puts on the clipboard. Pure: main
// gathers the facts, this writes them down. Window titles and display names
// are never collected. The home folder, the user name and the cats' names are
// replaced, but log lines can still carry other text, so the person reads the
// block before sending it anywhere. The redaction rules live in applog.js
// (one copy); log lines are cleaned again here.
import { createRequire } from 'node:module';
const { redact } = createRequire(import.meta.url)('./applog.js');

const GPU_MAX = 120;

const clean = (v, max = 200) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').slice(0, max);
const yn = v => (v ? 'on' : 'off');

export const redactLine = redact;

export const HEADER = [
  'DesktopPet diagnostics (nothing here is sent anywhere)',
  "Home folder, your user name and your cats' names are replaced. Read it before you send it.",
];

// env: { version, platform, osVersion, arch, sessionType, trackerKind, gpu, displays: [{ width, height, scale }],
//        settings, catCount, shownCount, log: [lines], reducedMotionOS, home, username, catWords }
export function buildDiagnostics(env) {
  const s = env.settings || {};
  const scrub = t => redact(t, { home: env.home, username: env.username, words: env.catWords });
  const displays = (env.displays || []).map((d, i) => `  ${i + 1}: ${Math.round(d.width)}x${Math.round(d.height)} at ${Number(d.scale) || 1}x`);
  const log = (env.log || []).slice(-20).map(l => `  ${scrub(clean(l, 400))}`);
  const lines = [
    ...HEADER,
    '',
    `App version: ${clean(env.version)}`,
    `System: ${clean(env.platform)} ${clean(env.osVersion)} (${clean(env.arch)})`,
    `Session: ${clean(env.sessionType)}`,
    `Window tracker: ${clean(env.trackerKind)}`,
    `Graphics: ${clean(env.gpu || 'unknown', GPU_MAX)}`,
    `Displays (${displays.length}):`,
    ...displays,
    '',
    'Settings:',
    `  look ${clean(s.look)}, size ${clean(s.size)}, activity ${clean(s.activity)}, 3D frames ${clean(s.fps3d)}`,
    `  react to cursor ${yn(s.cursorPlay)}, paused ${yn(s.paused)}, start at login ${yn(s.startWithWindows)}`,
    `  reduce motion ${clean(s.reduceMotion ?? 'auto')} (system asks for less motion: ${yn(env.reducedMotionOS)})`,
    `  one screen only: ${s.display == null ? 'no' : 'yes'}`,
    `Cats: ${Number(env.catCount) || 0} (${Number(env.shownCount) || 0} shown)`,
    '',
    `Recent warnings and errors (${log.length}):`,
    ...(log.length ? log : ['  none']),
  ];
  return scrub(lines.join('\n')) + '\n';
}
