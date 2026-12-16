// First run = a brand-new profile: no settings.json and no cats folder in userData. Checked before start-up creates `cats`.
// An upgrade that never changed a setting has no settings.json but always has `cats/`, and a corrupt settings.json still
// exists, so neither is a first run. When the folder cannot be read at all, the answer is "not": the welcome never
// opens by itself on a doubt.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

function isFirstRun(userData, fsApi = fs) {
  try {
    return !fsApi.existsSync(path.join(userData, 'settings.json')) && !fsApi.existsSync(path.join(userData, 'cats'));
  } catch { return false; }
}

module.exports = { isFirstRun };
