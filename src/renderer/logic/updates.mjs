// The "Check for updates" and "Download and install" buttons' logic. Pure:
// the network call and the version come in as arguments, so main passes
// net.fetch and app.getVersion() and the tests pass stand-ins. Nothing here
// runs unless the user clicks. The download itself is src/main/updater.js.

export const LATEST_URL = 'https://api.github.com/repos/varunbudati/DeskyPet/releases/latest';
export const DOWNLOAD_PAGE = 'https://github.com/varunbudati/DeskyPet/releases/latest';
export const DOWNLOAD_PREFIX = 'https://github.com/varunbudati/DeskyPet/releases/download/';
export const TIMEOUT_MS = 10000;
export const MAX_ASSET_BYTES = 500 * 1024 * 1024;

const SEMVER = /^v?(\d{1,9})\.(\d{1,9})\.(\d{1,9})$/;

// [major, minor, patch] from "1.2.3" or "v1.2.3"; null for anything else
// (pre-release tags, extra parts, non-strings).
export function parseVersion(v) {
  const m = typeof v === 'string' ? SEMVER.exec(v.trim()) : null;
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

// -1, 0 or 1 as a is older than, the same as, or newer than b.
// Throws a TypeError when either is not a plain x.y.z version.
export function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) throw new TypeError('not a version: ' + (x ? b : a));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

// Where releases are read from. The CI checks point it at a release feed on
// the same computer (DP_UPDATE_FEED=http://127.0.0.1:<port>); any other value
// is ignored, so it can never send the app anywhere but GitHub.
export function updateFeed(value) {
  if (typeof value !== 'string' || !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(value)) {
    return { latestUrl: LATEST_URL, prefix: DOWNLOAD_PREFIX };
  }
  return { latestUrl: `${value}/releases/latest`, prefix: `${value}/download/` };
}

// The release file that updates a copy installed as `kind`:
//   'nsis' (the Windows installer), 'mac-arm64', 'mac-x64', 'appimage', 'deb'.
export function assetName(kind, version) {
  switch (kind) {
    case 'nsis': return `DesktopPet-Setup-${version}.exe`;
    case 'mac-arm64': return `DesktopPet-${version}-arm64.dmg`;
    case 'mac-x64': return `DesktopPet-${version}-x64.dmg`;
    case 'appimage': return `DesktopPet-${version}-x86_64.AppImage`;
    case 'deb': return `desktoppet_${version}_amd64.deb`;
    default: return null;
  }
}

// That file from a release, checked: its exact name, its address exactly
// <prefix>v<version>/<name>, a sane size, and GitHub's SHA-256 digest.
// { name, url, size, sha256 }, or null when any of that is missing.
export function pickAsset(release, kind, version, prefix = DOWNLOAD_PREFIX) {
  const name = assetName(kind, version);
  if (!name || !release || !Array.isArray(release.assets)) return null;
  const a = release.assets.find(x => x && x.name === name);
  if (!a || a.browser_download_url !== `${prefix}v${version}/${name}`) return null;
  const digest = typeof a.digest === 'string' ? /^sha256:([0-9a-f]{64})$/.exec(a.digest) : null;
  if (!digest || !Number.isSafeInteger(a.size) || a.size <= 0 || a.size > MAX_ASSET_BYTES) return null;
  return { name, url: a.browser_download_url, size: a.size, sha256: digest[1] };
}

// One GET to GitHub for the latest release. Never throws. Returns
// { status, current, latest }, plus `asset` when `kind` is given:
//   status 'current' (nothing newer), 'available' (a newer release), 'error';
//   `latest` is the release's version without the "v", or null on an error;
//   `asset` is the checked file that updates this copy (pickAsset), or null.
export async function checkForUpdate({ fetch, version, kind, feed = updateFeed(), timeoutMs = TIMEOUT_MS }) {
  const failed = kind === undefined ? { status: 'error', current: version, latest: null } : { status: 'error', current: version, latest: null, asset: null };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(feed.latestUrl, {
      signal: ctl.signal,
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': `DesktopPet/${version}` },
    });
    if (!res || !res.ok) return failed;
    const body = await res.json();   // inside the timeout: a stalled body aborts too
    const tag = body && typeof body === 'object' ? body.tag_name : null;
    const parts = parseVersion(tag);
    if (!parts || !parseVersion(version)) return failed;
    const latest = parts.join('.');
    const status = compareVersions(latest, version) > 0 ? 'available' : 'current';
    if (kind === undefined) return { status, current: version, latest };
    return { status, current: version, latest, asset: status === 'available' ? pickAsset(body, kind, latest, feed.prefix) : null };
  } catch {
    return failed;
  } finally {
    clearTimeout(timer);
  }
}
