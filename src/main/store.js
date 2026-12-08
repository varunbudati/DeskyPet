// Settings persistence: settings.json in the app's userData folder.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let mod = null;
const logic = async () => mod || (mod = await import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'logic', 'settings.mjs')).href));

function fileIn(dir) { return path.join(dir, 'settings.json'); }

async function loadSettings(dir) {
  const { normalizeSettings } = await logic();
  let raw;
  try { raw = JSON.parse(fs.readFileSync(fileIn(dir), 'utf8')); } catch { raw = undefined; }
  return normalizeSettings(raw);
}

async function normalize(raw) { return (await logic()).normalizeSettings(raw); }

function saveSettings(dir, settings) {
  fs.mkdirSync(dir, { recursive: true });
  const tmp = fileIn(dir) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2));
  fs.renameSync(tmp, fileIn(dir));
}

module.exports = { loadSettings, saveSettings, normalize };
