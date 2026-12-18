// The first-run welcome: three short steps, each finished by the cats doing the thing when main can see it, and
// skippable at any point. Pure state, so the page only draws it. `closed` is null while open, then 'done' or 'skipped'.
// There is no setting behind it: main opens it by itself on a brand-new profile only (src/main/firstrun.js).
export const STEPS = ['meet', 'pickup', 'tray'];
export const LAST = STEPS.length - 1;

export const initialWelcome = () => ({ step: 0, done: STEPS.map(() => false), closed: null });

// What each step finishes on. Main sends these as the cats do them:
// 'pet' (hover and click), 'treat' (the treat was eaten), 'drop' (a picked-up cat landed).
const FINISHES = { meet: ['pet', 'treat'], pickup: ['drop'], tray: [] };

// A cat event completes the step being shown, and only that one.
export function welcomeEvent(s, type) {
  if (s.closed || !FINISHES[STEPS[s.step]].includes(type) || s.done[s.step]) return s;
  const done = s.done.slice();
  done[s.step] = true;
  return { ...s, done };
}

export const next = s => (s.closed ? s : s.step >= LAST ? { ...s, closed: 'done' } : { ...s, step: s.step + 1 });
export const back = s => (s.closed ? s : { ...s, step: Math.max(0, s.step - 1) });
export const skip = s => (s.closed ? s : { ...s, closed: 'skipped' });

// Where the tray icon is, in words, for each system (process.platform).
export function trayHint(platform) {
  if (platform === 'darwin') return 'Look in the menu bar at the top right of your screen for the small cat icon.';
  if (platform === 'linux') return 'Look in the system tray on your panel (top or bottom of the screen) for the small cat icon. On GNOME it needs the AppIndicator extension.';
  return 'Look at the bottom right of your screen, next to the clock, for the small cat icon. If you only see a little arrow, click it: the cat icon is inside. Drag it out to keep it in view. Click the cat icon to open this window; right-click it for the menu.';
}

// Step 3's body: what the tray icon does on each system (Windows opens the window on a click and keeps the menu for the right click).
export function restCopy(platform) {
  const what = '(which cats are out, size, a toy, quiet time)';
  if (platform === 'darwin' || platform === 'linux') return `DesktopPet has no window to keep open. Everything else ${what} is in the menu of its tray icon: click the icon to show it.`;
  return `Click the cat icon in the tray to open this window any time. Everything else ${what} is in its menu: right-click the icon to show it.`;
}

// The treat lands on the floor of the screen with the most cats: above the taskbar or the Dock, or the bottom edge where there is neither.
export function treatCopy(platform) {
  if (platform === 'darwin') return { hint: 'A treat appears just above the Dock, near the middle of the screen. Watch them trot over.', look: 'Look just above the Dock: here they come.' };
  if (platform === 'linux') return { hint: 'A treat appears at the bottom of your screen, near the middle. Watch them trot over.', look: 'Look at the bottom of your screen: here they come.' };
  return { hint: 'A treat appears on the taskbar, near the middle of the screen. Watch them trot over.', look: 'Look at the taskbar: here they come.' };
}

// Why the treat did not come out (the `why` of treat:give), in one short sentence each.
const REFUSALS = {
  held: 'Put her down first, then try again.',
  paused: 'The cats are hidden. Bring them back first, then try again.',
  away: 'The cats are away right now. Try again when they are back.',
  calm: "It's quiet time or a focus session, so the cats are settling down. Try again after.",
  laser: 'The laser pointer is on. Turn it off in the tray menu first.',
  nocats: 'No cats are out. Show one in the tray menu first.',
  out: 'A treat is out already. Wait for them to find it.',
};
export const treatRefusal = why => REFUSALS[why] || "They can't come for a treat right now. Try again in a moment.";
