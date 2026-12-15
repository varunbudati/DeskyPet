// The tray menu, built from the current settings. `change(patch)` saves a
// settings change; `actions` holds the non-setting commands.
'use strict';
const { displayLabel } = require('./displays');

// `cats` is the loaded cat list ({ id, name }); at most `maxShown` may be out at once.
function menuTemplate(settings, displays, primaryId, change, actions, cats = [], maxShown = 6) {
  const radio = (label, key, value) => ({ label, type: 'radio', checked: settings[key] === value, click: () => change({ [key]: value }) });
  const shown = id => settings.cats?.[id]?.shown !== false;
  const shownCount = cats.filter(c => shown(c.id)).length;
  // Windows menus read "&" as a mnemonic marker, so a literal one is doubled.
  const cat = ({ id, name }) => ({
    label: name.replace(/&/g, '&&'), type: 'checkbox', checked: shown(id),
    enabled: shown(id) || shownCount < maxShown,
    click: item => change({ cats: { [id]: { ...settings.cats?.[id], shown: item.checked } } }),
  });
  // "Steer a cat": a radio per cat that is out, checked for the steered one. Disabled while paused, with nobody out,
  // or where neither the keys nor the pointer can be had (`steerSupported` false: no tracker and no pointer).
  const steerables = actions.steerables || [];
  const steerItem = {
    label: 'Steer a cat', enabled: !settings.paused && steerables.length > 0 && actions.steerSupported !== false,
    submenu: [
      ...steerables.map(({ id, name }) => ({ label: name.replace(/&/g, '&&'), type: 'radio', checked: actions.steering === id, click: () => actions.steer(id) })),
      { type: 'separator' },
      { label: 'Stop steering', enabled: actions.steering != null, click: actions.stopSteer },
    ],
  };
  return [
    { label: 'Open DesktopPet', click: actions.openApp },
    { type: 'separator' },
    { label: 'Toss a toy', enabled: !settings.paused && !actions.quiet, click: actions.tossToy },
    { label: actions.placing ? 'Cancel perch placement' : 'Pin a perch…', enabled: !settings.paused, click: actions.beginPin },
    ...(actions.pinned ? [{ label: 'Remove perch', click: actions.removePin }] : []),
    steerItem,
    { label: actions.quiet ? 'End quiet time' : 'Settle down for 25 minutes', enabled: !settings.paused, click: actions.toggleQuiet },
    { type: 'separator' },
    { label: 'Look', submenu: [radio('Pixel art', 'look', 'pixel'), radio('Real photos', 'look', 'photo'), radio('3D', 'look', '3d')] },
    ...cats.map(cat),
    { label: 'Screens', submenu: [
      { label: 'All screens (roam freely)', type: 'radio', checked: !displays.some(d => d.id === settings.display), click: () => change({ display: null }) },
      { type: 'separator' },
      ...displays.map(d => ({
        label: `Only ${displayLabel(d, primaryId)}`, type: 'radio',
        checked: settings.display === d.id,
        click: () => change({ display: d.id }),
      })),
    ] },
    { label: 'Size', submenu: [radio('Small', 'size', 'S'), radio('Medium', 'size', 'M'), radio('Large', 'size', 'L')] },
    { label: 'Activity', submenu: [radio('Calm', 'activity', 'calm'), radio('Normal', 'activity', 'normal'), radio('Playful', 'activity', 'playful')] },
    { type: 'separator' },
    { label: 'React to cursor', type: 'checkbox', checked: settings.cursorPlay, click: item => change({ cursorPlay: item.checked }) },
    { label: 'Pause (hide cats)', type: 'checkbox', checked: settings.paused, click: item => change({ paused: item.checked }) },
    { label: actions.loginLabel || 'Start with Windows', type: 'checkbox', checked: settings.startWithWindows, click: item => change({ startWithWindows: item.checked }) },
    { type: 'separator' },
    { label: 'Quit', click: actions.quit },
  ];
}

module.exports = { menuTemplate };
