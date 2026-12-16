// Two small seams between main.js and the brain's parts (logic/parts/index.mjs), kept pure so they can be tested without Electron.
'use strict';

// What the tray shows, as one string: when it changes main rebuilds the tray. It includes every key the parts report in
// `brain.activities` (laser, focus, bed, bird, ...), so a part's session ending (say the laser, by hiding) updates the menu.
function activityKey(brain) {
  const a = brain.activities;
  let extra = '';
  for (const k of Object.keys(a)) if (k !== 'placing' && k !== 'pinned' && k !== 'quiet') extra += `|${k}=${JSON.stringify(a[k])}`;
  return `${a.placing}|${a.pinned}|${a.quiet}|${brain.steering}|${[...brain.cats.keys()].join(',')}${extra}`;
}

// Before quit: let the parts flush what they keep (bonds, diary naps). Never throws: a failing part must not stop the quit.
function finishBrain(brain, warn = () => {}) {
  try { brain?.finish?.(); } catch (e) { warn(`brain.finish failed: ${e?.message || e}`); }
}

module.exports = { activityKey, finishBrain };
