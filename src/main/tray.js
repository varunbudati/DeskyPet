// The tray menu, built from the current settings. `change(patch)` saves a
// settings change; `actions` holds the non-setting commands.
//
// Structure (plan-1.7.0 section 2):
//   Open DesktopPet | [Bring the cats back + status | Stepped out + Show them anyway] | Toss a toy |
//   Play > | Quiet && away > | Pause | cats | Look && feel > | More > | Quit
// 1.9.0: Play gains "Laser pointer"; Quiet && away gains "Focus for..." (the old top-level "Settle down" is gone);
// Look && feel gains "Cat bed" and "Place the cat bed..." after Shadows; More gains "Behaviours".
// 1.11.0: Play gains "Let it snow"; Look && feel gains the "Falling snow" submenu after the bed items.
// Each later release adds ONE entry to the array of the group it belongs to; nothing is
// stubbed in advance. Top-level entries (separators excluded): <= 12 for 0 to 3 cats, <= 11 for
// 4 or more (cats fold into "Cats (n of m out)"); the away rows add up to two while hidden or
// presenting. Windows reads "&" as a mnemonic, so group labels and cat names double it.
'use strict';
const { displayLabel } = require('./displays');
const { focusMenuEntry } = require('./focusmenu');
// The Graphics default (a pure ES module with no imports, so require() can load it).
let GRAPHICS_DEFAULT = 'light';
try { ({ GRAPHICS_DEFAULT } = require('../renderer/logic/graphics.mjs')); } catch { console.warn('graphics module not loadable: using Light'); }

const INLINE_CATS = 3;   // up to this many cats are listed in the menu itself; more fold into "Cats (n of m out)"
const realEntries = items => items.filter(i => i.type !== 'separator');
// A group with fewer than two entries is not worth a submenu: its entry renders inline.
const group = (label, items) => realEntries(items).length < 2 ? realEntries(items) : [{ label, submenu: items }];

// `cats` is the loaded cat list ({ id, name }); at most `maxShown` may be out at once.
function menuTemplate(settings, displays, primaryId, change, actions, cats = [], maxShown = 6) {
  const radio = (label, key, value) => ({ label, type: 'radio', checked: settings[key] === value, click: () => change({ [key]: value }) });
  const heading = label => ({ label, enabled: false });
  const shown = id => settings.cats?.[id]?.shown !== false;
  const shownCount = cats.filter(c => shown(c.id)).length;
  const cat = ({ id, name }) => ({
    label: name.replace(/&/g, '&&'), type: 'checkbox', checked: shown(id),
    enabled: shown(id) || shownCount < maxShown,
    click: item => change({ cats: { [id]: { ...settings.cats?.[id], shown: item.checked } } }),
  });

  // The shared away model's snapshot (src/main/away.js). Without one (older callers) only settings.paused counts.
  const snap = actions.away || null;
  const reasons = snap?.reasons || {};
  const paused = !!settings.paused || !!snap?.paused;
  const hidden = !!reasons.hide;
  const presenting = !!reasons.presenting && !snap?.override;   // "Show them anyway" ends the effect, not the poll
  const away = paused || hidden || presenting;
  // Steering follows the model's stopsSteering when it is given, else every reason that stops it
  // (never reasons.presenting alone: an overridden presentation allows steering again).
  const stopsSteering = typeof snap?.stopsSteering === 'boolean' ? snap.stopsSteering : (away || !!snap?.frozen || !!reasons.locked || !!reasons.suspended);

  // "Steer a cat": a radio per cat that is out, checked for the steered one. Disabled while away, with nobody out,
  // or where neither the keys nor the pointer can be had (`steerSupported` false: no tracker and no pointer).
  const steerables = actions.steerables || [];
  const steerItem = {
    label: 'Steer a cat', enabled: !stopsSteering && steerables.length > 0 && actions.steerSupported !== false && !actions.laser,   // not while the laser is on: the two never run together
    submenu: [
      ...steerables.map(({ id, name }) => ({ label: name.replace(/&/g, '&&'), type: 'radio', checked: actions.steering === id, click: () => actions.steer(id) })),
      { type: 'separator' },
      { label: 'Stop steering', enabled: actions.steering != null, click: actions.stopSteer },
    ],
  };

  const awayRows = [];
  if (hidden) {
    awayRows.push({ label: actions.hotkeyLabel ? `Bring the cats back (${actions.hotkeyLabel})` : 'Bring the cats back', click: actions.comeBack });
    awayRows.push({ label: `Out of the way: ${snap.backLabel || 'until you bring them back'}`, enabled: false });
  }
  if (reasons.presenting && !snap?.override) {
    awayRows.push({ label: 'Stepped out: presentation or full-screen game', enabled: false });
    awayRows.push({ label: 'Show them anyway', click: actions.showAnyway });
  }

  // The laser pointer: a checkbox that shows the session (actions.laser); it can start only when nothing refuses it. A session that is on
  // stays enabled, so it can always be switched off. Not while away, calm (quiet time or focus), steering, or without a pointer.
  const laserOn = !!actions.laser;
  const laserWhy = actions.laserWhy || null;
  const laserOk = !away && !actions.quiet && actions.steering == null && actions.laserAvailable !== false && laserWhy === null && !actions.treat && typeof actions.toggleLaser === 'function';   // not while a treat is out: the two never run together
  const laserItem = {
    label: laserWhy === 'pointer' ? 'Laser pointer (needs the pointer)' : 'Laser pointer', type: 'checkbox', checked: laserOn,
    enabled: laserOn || laserOk, click: () => actions.toggleLaser?.(),
  };

  const play = [
    { label: actions.placing ? 'Cancel perch placement' : 'Pin a perch…', enabled: !away, click: actions.beginPin },
    ...(actions.pinned ? [{ label: 'Remove perch', click: actions.removePin }] : []),
    steerItem,
    laserItem,
    // A biscuit for the cats: not while away, calm, a laser session or another treat is on, nor with nobody out (actions.treat: one is out).
    { label: 'Give them a treat', enabled: !away && !actions.quiet && !actions.laser && !actions.treat && steerables.length > 0 && typeof actions.giveTreat === 'function', click: () => actions.giveTreat?.() },
    // The picture needs cats on the desktop: off while they are away or none is out.
    { label: 'Take a photo of the cats', enabled: !away && steerables.length > 0, click: actions.takePhoto },
    // A heavy fall for two minutes: in snow season only, not when Snow in winter or Falling snow is Off, and with a cat out (the brain draws snow only then). Not greyed during a fall (a second click restarts it).
    { label: 'Let it snow', enabled: !away && steerables.length > 0 && !!actions.snowSeason && settings.snow !== 'off' && settings.fallingSnow !== 'off' && typeof actions.letItSnow === 'function', click: () => actions.letItSnow?.() },
    // One surprise right now (a snow plough when snow lies deep, a shooting star, Santa in December, a cat fact): on when the brain says one can run; the same gates as the scheduler.
    { label: 'Surprise me', enabled: !away && !actions.quiet && settings.surprises !== false && !!actions.surpriseReady && steerables.length > 0 && typeof actions.surpriseNow === 'function', click: () => actions.surpriseNow?.() },
  ];

  const hide = (label, choice) => ({ label, enabled: !paused, click: () => actions.hideFor?.(choice) });
  // "Focus for...": start is off while away (a session that is running can always be ended).
  const focusEntry = focusMenuEntry(actions.focus || { state: 'idle', presets: [25, 50] }, { startFocus: actions.startFocus, endFocus: actions.endFocus }, { enabled: true });
  if (away) focusEntry.submenu = focusEntry.submenu.map(i => (i.type === 'separator' || i.label === 'End focus session' ? i : { ...i, enabled: false }));
  if (away && actions.focus?.state !== 'focus') focusEntry.enabled = false;
  const quiet = [
    focusEntry,
    { type: 'separator' },
    hide('Hide for 15 minutes', '15m'), hide('Hide for 1 hour', '1h'), hide('Hide until tomorrow', 'tomorrow'), hide('Hide until I bring them back', 'forever'),
    ...(actions.presentingSupported ? [
      { type: 'separator' },
      { label: 'Hide in presentations', type: 'checkbox', checked: settings.hideInPresentations !== false, click: item => change({ hideInPresentations: item.checked }) },
    ] : []),
  ];

  const lookAndFeel = [
    heading('Look'), radio('Pixel art', 'look', 'pixel'), radio('Real photos', 'look', 'photo'), radio('3D', 'look', '3d'),
    { type: 'separator' },
    heading('Size'), radio('Small', 'size', 'S'), radio('Medium', 'size', 'M'), radio('Large', 'size', 'L'),
    { type: 'separator' },
    heading('Activity'), radio('Calm', 'activity', 'calm'), radio('Normal', 'activity', 'normal'), radio('Playful', 'activity', 'playful'),
    { type: 'separator' },
    heading('Graphics'), ...[['Light', 'light'], ['Balanced', 'balanced'], ['Smooth', 'smooth']].map(([label, value]) => ({ label, type: 'radio', checked: (settings.graphics ?? GRAPHICS_DEFAULT) === value, click: () => change({ graphics: value }) })),
    { type: 'separator' },
    { label: 'Shadows', type: 'checkbox', checked: settings.shadows !== false, click: item => change({ shadows: item.checked }) },
    { label: 'Cat bed', type: 'checkbox', checked: !!settings.bed?.on, click: item => change({ bed: { ...settings.bed, on: item.checked } }) },
    { label: actions.placingBed ? 'Cancel bed placement' : 'Place the cat bed...', enabled: !away && typeof actions.placeBed === 'function', click: () => (actions.placingBed ? actions.cancelBed?.() : actions.placeBed?.()) },
    { label: 'Falling snow', enabled: settings.snow !== 'off', submenu: [['Off', 'off'], ['Showers', 'showers'], ['All winter', 'all']].map(([label, v]) => ({ label, type: 'radio', checked: (settings.fallingSnow ?? 'all') === v, click: () => change({ fallingSnow: v }) })) },
  ];

  // The 1.9.0 behaviours: all on unless the setting says false.
  const behaviours = [
    ['Cat friendships', 'friendship'], ['Day and presence', 'dayPresence'], ['Bird visitors', 'birds'], ['Surprises', 'surprises'], ['Keep a diary', 'diary'], ['Window play', 'windowPlay'],
  ].map(([label, key]) => ({ label, type: 'checkbox', checked: settings[key] !== false, click: item => change({ [key]: item.checked }) }));

  const more = [
    { label: 'Screens', submenu: [
      { label: 'All screens (roam freely)', type: 'radio', checked: !displays.some(d => d.id === settings.display), click: () => change({ display: null }) },
      { type: 'separator' },
      ...displays.map(d => ({
        label: `Only ${displayLabel(d, primaryId)}`, type: 'radio',
        checked: settings.display === d.id,
        click: () => change({ display: d.id }),
      })),
    ] },
    { label: 'React to cursor', type: 'checkbox', checked: settings.cursorPlay, click: item => change({ cursorPlay: item.checked }) },
    { label: actions.loginLabel || 'Start with Windows', type: 'checkbox', checked: settings.startWithWindows, click: item => change({ startWithWindows: item.checked }) },
    { label: 'Behaviours', submenu: behaviours },
  ];

  const catItems = cats.length <= INLINE_CATS ? cats.map(cat) : [{ label: `Cats (${shownCount} of ${cats.length} out)`, submenu: cats.map(cat) }];

  return [
    { label: 'Open DesktopPet', click: actions.openApp },
    ...awayRows,
    { type: 'separator' },
    { label: 'Toss a toy', enabled: !away && !actions.quiet, click: actions.tossToy },
    ...group('Play', play),
    ...group('Quiet && away', quiet),
    { label: 'Pause (hide cats)', type: 'checkbox', checked: !!settings.paused, click: item => change({ paused: item.checked }) },
    { type: 'separator' },
    ...catItems,
    ...group('Look && feel', lookAndFeel),
    ...group('More', more),
    { type: 'separator' },
    { label: 'Quit', click: actions.quit },
  ];
}

module.exports = { menuTemplate, group, INLINE_CATS };
