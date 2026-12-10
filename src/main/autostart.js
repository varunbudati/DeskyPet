// "Start at login" on Linux: an XDG autostart entry in
// ~/.config/autostart (or $XDG_CONFIG_HOME/autostart). Windows and macOS
// use Electron's app.setLoginItemSettings instead.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const FILE_NAME = 'desktoppet.desktop';

function autostartFile(env = process.env, home = os.homedir()) {
  const config = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(home, '.config');
  return path.join(config, 'autostart', FILE_NAME);
}

// One argument of an Exec line by the Desktop Entry rules: quoted unless it
// is plain, with ", `, $ and \ escaped inside the quotes; then every
// backslash doubled (the string escape) and every % doubled (field codes).
function execArg(arg) {
  const a = String(arg);
  if (/[\0\n\r]/.test(a)) throw new Error('a path with a line break cannot start at login');
  const quoted = /^[A-Za-z0-9_\-+=.,:@/]+$/.test(a) ? a : `"${a.replace(/["`$\\]/g, '\\$&')}"`;
  return quoted.replace(/\\/g, '\\\\').replace(/%/g, '%%');
}

// `opts` is loginItemOptions()'s result: { openAtLogin, path, args }.
function desktopEntry(opts) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=DesktopPet',
    'Comment=Desk cats that walk, climb onto your windows, nap and play',
    `Exec=${[opts.path, ...(opts.args || [])].map(execArg).join(' ')}`,
    'Icon=desktoppet',
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n');
}

// Writes the entry, or removes it when start at login is off.
function applyAutostart(opts, { file = autostartFile(), fsImpl = fs } = {}) {
  if (opts.openAtLogin) {
    fsImpl.mkdirSync(path.dirname(file), { recursive: true });
    fsImpl.writeFileSync(file, desktopEntry(opts));
  } else {
    fsImpl.rmSync(file, { force: true });
  }
}

module.exports = { autostartFile, execArg, desktopEntry, applyAutostart };
