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
