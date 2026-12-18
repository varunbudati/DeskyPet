// Writes SHA256SUMS.txt for a published release, from the SHA-256 digests GitHub
// itself records for each asset (nothing is downloaded or hashed here).
//   gh api repos/<owner>/<repo>/releases/tags/v<version> > release.json
//   node tools/release-sums.mjs release.json > SHA256SUMS.txt
// Then upload SHA256SUMS.txt to the release. Check a download with:
//   sha256sum -c SHA256SUMS.txt --ignore-missing
// Each line is "<sha256>  <name>" (two spaces), sorted by name, LF line ends.
// An asset with no sha256 digest is an error naming it. SHA256SUMS.txt itself is skipped.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SUMS_NAME = 'SHA256SUMS.txt';

export function sumsFromRelease(release) {
  const assets = (release && Array.isArray(release.assets) ? release.assets : []).filter(a => a && a.name !== SUMS_NAME);
  if (!assets.length) throw new Error('the release has no assets to list');
  const missing = assets.filter(a => !/^sha256:[0-9a-f]{64}$/i.test(String(a.digest ?? '')));
  if (missing.length) throw new Error(`no sha256 digest for: ${missing.map(a => a.name).join(', ')}`);
  const lines = assets.map(a => `${a.digest.slice(7).toLowerCase()}  ${a.name}`);
  // Sort by name (bytewise), not by digest.
  lines.sort((x, y) => { const a = x.slice(66), b = y.slice(66); return a < b ? -1 : a > b ? 1 : 0; });
  return lines.join('\n') + '\n';
}

// Real paths on both sides: run through a symlink or a junction, argv[1] is not the module's own path.
const realPath = p => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
if (process.argv[1] && realPath(process.argv[1]) === realPath(fileURLToPath(import.meta.url))) {
  const file = process.argv[2];
  if (!file) { console.error('usage: node tools/release-sums.mjs <release.json> > SHA256SUMS.txt'); process.exit(2); }
  try {
    process.stdout.write(sumsFromRelease(JSON.parse(fs.readFileSync(file, 'utf8'))));
  } catch (err) { console.error(`release-sums: ${err.message}`); process.exit(1); }
}
