import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions, parseVersion, checkForUpdate, LATEST_URL, DOWNLOAD_PAGE } from '../src/renderer/logic/updates.mjs';

test('compareVersions: equal, with and without a leading v', () => {
  assert.equal(compareVersions('1.0.1', '1.0.1'), 0);
  assert.equal(compareVersions('v1.0.1', '1.0.1'), 0);
  assert.equal(compareVersions('v1.0.1', 'v1.0.1'), 0);
});

test('compareVersions: patch, minor and major differences', () => {
  assert.equal(compareVersions('1.0.2', '1.0.1'), 1);
  assert.equal(compareVersions('1.0.1', '1.0.2'), -1);
  assert.equal(compareVersions('1.1.0', '1.0.9'), 1);
  assert.equal(compareVersions('1.0.9', '1.1.0'), -1);
  assert.equal(compareVersions('2.0.0', '1.99.99'), 1);
  assert.equal(compareVersions('1.99.99', '2.0.0'), -1);
  assert.equal(compareVersions('1.10.0', '1.9.0'), 1, 'numbers, not strings');
  assert.equal(compareVersions('1.11.0', '2.0.0'), -1);
});

test('compareVersions: invalid input throws', () => {
  for (const bad of ['', 'latest', '1.0', '1.0.0.0', '1.0.x', 'v1.0.1-beta', '1.0.1\n2', null, undefined, 5, {}]) {
    assert.throws(() => compareVersions(bad, '1.0.1'), TypeError, String(bad));
    assert.throws(() => compareVersions('1.0.1', bad), TypeError, String(bad));
  }
});

test('parseVersion accepts only plain x.y.z', () => {
  assert.deepEqual(parseVersion('v1.2.3'), [1, 2, 3]);
  assert.equal(parseVersion('1.2.3-rc1'), null);
  assert.equal(parseVersion('<script>'), null);
});

const reply = (body, { ok = true, status = 200 } = {}) => async () => ({ ok, status, json: async () => body });
const run = (fetch, version = '1.0.1', timeoutMs) => checkForUpdate({ fetch, version, timeoutMs });

test('up to date', async () => {
  assert.deepEqual(await run(reply({ tag_name: 'v1.0.1' })), { status: 'current', current: '1.0.1', latest: '1.0.1' });
});

test('a release older than the app counts as current', async () => {
  assert.equal((await run(reply({ tag_name: 'v1.0.0' }))).status, 'current');
});

test('update available', async () => {
  assert.deepEqual(await run(reply({ tag_name: 'v1.1.0' })), { status: 'available', current: '1.0.1', latest: '1.1.0' });
});

test('the request is the one GET with only the two headers', async () => {
  const seen = [];
  await run(async (url, opts) => { seen.push([url, opts]); return { ok: true, json: async () => ({ tag_name: 'v1.0.1' }) }; }, '1.0.1');
  assert.equal(seen.length, 1);
  assert.equal(seen[0][0], LATEST_URL);
  assert.equal(seen[0][0], 'https://api.github.com/repos/varunbudati/DeskyPet/releases/latest');
  assert.deepEqual(seen[0][1].headers, { Accept: 'application/vnd.github+json', 'User-Agent': 'DesktopPet/1.0.1' });
  assert.ok(seen[0][1].signal);
  assert.equal(seen[0][1].method, undefined);
  assert.equal(DOWNLOAD_PAGE, 'https://github.com/varunbudati/DeskyPet/releases/latest');
});

test('HTTP errors are errors', async () => {
  for (const status of [404, 403, 500]) {
    assert.deepEqual(await run(reply({ tag_name: 'v9.9.9' }, { ok: false, status })), { status: 'error', current: '1.0.1', latest: null });
  }
});

test('bad JSON, wrong shapes and non-semver tags are errors', async () => {
  const badJson = async () => ({ ok: true, json: async () => { throw new SyntaxError('Unexpected token'); } });
  assert.equal((await run(badJson)).status, 'error');
  for (const body of [null, 'v1.2.3', [], {}, { tag_name: 5 }, { tag_name: 'nightly' }, { tag_name: 'v1.2' }, { tag_name: 'v2.0.0-beta.1' }, { tag_name: '' }]) {
    assert.equal((await run(reply(body))).status, 'error', JSON.stringify(body));
  }
});

test('offline (fetch rejects) is an error, not a throw', async () => {
  assert.equal((await run(async () => { throw new TypeError('fetch failed'); })).status, 'error');
});

test('a request that never answers times out as an error', async () => {
  const hang = (_url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
  assert.deepEqual(await run(hang, '1.0.1', 20), { status: 'error', current: '1.0.1', latest: null });
});

test('a body that stalls after the headers also times out', async () => {
  const stall = (_url, { signal }) => Promise.resolve({ ok: true, json: () => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))) });
  assert.equal((await run(stall, '1.0.1', 20)).status, 'error');
});

import { assetName, pickAsset, updateFeed, DOWNLOAD_PREFIX, MAX_ASSET_BYTES } from '../src/renderer/logic/updates.mjs';

const SHA = 'a'.repeat(64);
const file = (name, extra = {}) => ({ name, size: 1000, digest: `sha256:${SHA}`, browser_download_url: `${DOWNLOAD_PREFIX}v1.3.0/${name}`, ...extra });
const release = (...assets) => ({ tag_name: 'v1.3.0', assets });

test('each kind of install gets its own release file', () => {
  assert.equal(assetName('nsis', '1.3.0'), 'DesktopPet-Setup-1.3.0.exe');
  assert.equal(assetName('mac-arm64', '1.3.0'), 'DesktopPet-1.3.0-arm64.dmg');
  assert.equal(assetName('mac-x64', '1.3.0'), 'DesktopPet-1.3.0-x64.dmg');
  assert.equal(assetName('appimage', '1.3.0'), 'DesktopPet-1.3.0-x86_64.AppImage');
  assert.equal(assetName('deb', '1.3.0'), 'desktoppet_1.3.0_amd64.deb');
  assert.equal(assetName(null, '1.3.0'), null);
  assert.equal(assetName('portable', '1.3.0'), null);
});

test('pickAsset returns the checked file for this install', () => {
  const r = release(file('DesktopPet-Setup-1.3.0.exe'), file('DesktopPet-1.3.0-arm64.dmg'));
  assert.deepEqual(pickAsset(r, 'mac-arm64', '1.3.0'), { name: 'DesktopPet-1.3.0-arm64.dmg', url: `${DOWNLOAD_PREFIX}v1.3.0/DesktopPet-1.3.0-arm64.dmg`, size: 1000, sha256: SHA });
  assert.equal(pickAsset(r, 'deb', '1.3.0'), null, 'no file for this install');
});

test('pickAsset refuses a file from anywhere but the release page, or without a checksum or size', () => {
  const name = 'DesktopPet-Setup-1.3.0.exe';
  for (const extra of [
    { browser_download_url: `https://evil.example/v1.3.0/${name}` },
    { browser_download_url: `${DOWNLOAD_PREFIX}v1.2.0/${name}` },
    { browser_download_url: `${DOWNLOAD_PREFIX}v1.3.0/../${name}` },
    { digest: undefined }, { digest: `sha1:${'a'.repeat(40)}` }, { digest: `sha256:${'A'.repeat(64)}` }, { digest: 'sha256:abc' },
    { size: 0 }, { size: -5 }, { size: 1.5 }, { size: '1000' }, { size: MAX_ASSET_BYTES + 1 },
  ]) assert.equal(pickAsset(release(file(name, extra)), 'nsis', '1.3.0'), null, JSON.stringify(extra));
  assert.equal(pickAsset({ tag_name: 'v1.3.0' }, 'nsis', '1.3.0'), null, 'no assets list');
  assert.equal(pickAsset(null, 'nsis', '1.3.0'), null);
});

test('the update feed is GitHub unless pointed at this computer', () => {
  assert.deepEqual(updateFeed(undefined), { latestUrl: LATEST_URL, prefix: DOWNLOAD_PREFIX });
  assert.deepEqual(updateFeed('http://127.0.0.1:8777'), { latestUrl: 'http://127.0.0.1:8777/releases/latest', prefix: 'http://127.0.0.1:8777/download/' });
  for (const v of ['https://evil.example', 'http://localhost:8777', 'http://127.0.0.1:8777/x', 'http://127.0.0.1.evil.example:80', 'http://10.0.0.1:80', '']) {
    assert.deepEqual(updateFeed(v), { latestUrl: LATEST_URL, prefix: DOWNLOAD_PREFIX }, v);
  }
});

test('with a kind, the check also gives the file that updates this copy', async () => {
  const body = release(file('DesktopPet-1.3.0-x86_64.AppImage'));
  const fetch = async () => ({ ok: true, json: async () => body });
  const r = await checkForUpdate({ fetch, version: '1.2.0', kind: 'appimage' });
  assert.equal(r.status, 'available');
  assert.equal(r.asset.name, 'DesktopPet-1.3.0-x86_64.AppImage');
  assert.deepEqual(await checkForUpdate({ fetch, version: '1.3.0', kind: 'appimage' }), { status: 'current', current: '1.3.0', latest: '1.3.0', asset: null });
  assert.deepEqual(await checkForUpdate({ fetch, version: '1.2.0', kind: null }), { status: 'available', current: '1.2.0', latest: '1.3.0', asset: null }, 'a copy that cannot update itself');
  assert.deepEqual(await checkForUpdate({ fetch: async () => { throw new Error('offline'); }, version: '1.2.0', kind: 'deb' }), { status: 'error', current: '1.2.0', latest: null, asset: null });
});

test('a local feed is asked instead of GitHub, and its files are accepted', async () => {
  const feed = updateFeed('http://127.0.0.1:8777');
  const seen = [];
  const body = release(file('DesktopPet-Setup-1.3.0.exe', { browser_download_url: 'http://127.0.0.1:8777/download/v1.3.0/DesktopPet-Setup-1.3.0.exe' }));
  const r = await checkForUpdate({ fetch: async url => { seen.push(url); return { ok: true, json: async () => body }; }, version: '1.2.0', kind: 'nsis', feed });
  assert.deepEqual(seen, ['http://127.0.0.1:8777/releases/latest']);
  assert.equal(r.asset.url, 'http://127.0.0.1:8777/download/v1.3.0/DesktopPet-Setup-1.3.0.exe');
});

test('2.0.0 is offered to 1.11.0 and 1.11.1, and the installer is picked over the portable zip', async () => {
  const body = { tag_name: 'v2.0.0', assets: [
    { name: 'DesktopPet-Portable-2.0.0.zip', size: 1000, digest: `sha256:${SHA}`, browser_download_url: `${DOWNLOAD_PREFIX}v2.0.0/DesktopPet-Portable-2.0.0.zip` },
    { name: 'DesktopPet-Setup-2.0.0.exe', size: 1000, digest: `sha256:${SHA}`, browser_download_url: `${DOWNLOAD_PREFIX}v2.0.0/DesktopPet-Setup-2.0.0.exe` },
  ] };
  const fetch = async () => ({ ok: true, json: async () => body });
  for (const version of ['1.11.0', '1.11.1']) {
    const r = await checkForUpdate({ fetch, version, kind: 'nsis' });
    assert.equal(r.status, 'available'); assert.equal(r.latest, '2.0.0'); assert.equal(r.asset.name, 'DesktopPet-Setup-2.0.0.exe');
  }
});

test('2.0.1 is offered to 2.0.0, and the installer is picked over the portable zip', async () => {
  assert.equal(compareVersions('2.0.1', '2.0.0'), 1);
  const body = { tag_name: 'v2.0.1', assets: [
    { name: 'DesktopPet-Portable-2.0.1.zip', size: 1000, digest: `sha256:${SHA}`, browser_download_url: `${DOWNLOAD_PREFIX}v2.0.1/DesktopPet-Portable-2.0.1.zip` },
    { name: 'DesktopPet-Setup-2.0.1.exe', size: 1000, digest: `sha256:${SHA}`, browser_download_url: `${DOWNLOAD_PREFIX}v2.0.1/DesktopPet-Setup-2.0.1.exe` },
  ] };
  const r = await checkForUpdate({ fetch: async () => ({ ok: true, json: async () => body }), version: '2.0.0', kind: 'nsis' });
  assert.equal(r.status, 'available'); assert.equal(r.latest, '2.0.1'); assert.equal(r.asset.name, 'DesktopPet-Setup-2.0.1.exe');
});
