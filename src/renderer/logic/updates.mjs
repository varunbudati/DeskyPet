// The "Check for updates" button's logic. Pure: the network call and the
// version come in as arguments, so main passes net.fetch and app.getVersion()
// and the tests pass stand-ins. Nothing here runs unless the user clicks.

export const LATEST_URL = 'https://api.github.com/repos/varunbudati/DeskyPet/releases/latest';
export const DOWNLOAD_PAGE = 'https://github.com/varunbudati/DeskyPet/releases/latest';
export const TIMEOUT_MS = 10000;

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

// One GET to GitHub for the latest release tag. Never throws and never
// returns more than { status, current, latest }:
//   'current' (nothing newer), 'available' (a newer release), 'error'.
// `latest` is the release's version without the "v", or null on an error.
export async function checkForUpdate({ fetch, version, timeoutMs = TIMEOUT_MS }) {
  const failed = { status: 'error', current: version, latest: null };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(LATEST_URL, {
      signal: ctl.signal,
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': `DesktopPet/${version}` },
    });
    if (!res || !res.ok) return failed;
    const body = await res.json();   // inside the timeout: a stalled body aborts too
    const tag = body && typeof body === 'object' ? body.tag_name : null;
    const parts = parseVersion(tag);
    if (!parts || !parseVersion(version)) return failed;
    const latest = parts.join('.');
    return { status: compareVersions(latest, version) > 0 ? 'available' : 'current', current: version, latest };
  } catch {
    return failed;
  } finally {
    clearTimeout(timer);
  }
}
