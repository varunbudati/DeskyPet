import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GLB = join(ROOT, 'assets', 'model', 'cat.glb');

// A GLB is a 12-byte header (magic, version, length) and then chunks; the
// first chunk is the glTF JSON. No dependencies needed to read it.
function readGlbJson(file) {
  const buf = readFileSync(file);
  assert.equal(buf.toString('latin1', 0, 4), 'glTF', 'GLB magic');
  assert.equal(buf.readUInt32LE(4), 2, 'glTF version 2');
  assert.equal(buf.readUInt32LE(8), buf.length, 'GLB length field');
  const jsonLen = buf.readUInt32LE(12);
  assert.equal(buf.readUInt32LE(16), 0x4E4F534A, 'first chunk is JSON');
  return JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
}

test('cat.glb has every clip, material, morph target, one skin, and fits the size budget', () => {
  const gltf = readGlbJson(GLB);
  const clips = gltf.animations.map(a => a.name).sort();
  assert.deepEqual(clips, ['bat', 'bellyroll', 'climb', 'cuddle', 'fall', 'held', 'jump', 'loaf', 'pet', 'sit', 'sleep', 'stand', 'stretch', 'walk']);
  // Shine (the eye catchlight) was added after the plan was written
  assert.deepEqual(new Set(gltf.materials.map(m => m.name)), new Set(['Coat', 'Eye', 'Pupil', 'Shine', 'Nose', 'EarIn', 'Collar', 'Tag']));
  const targets = gltf.meshes.flatMap(m => m.extras?.targetNames || []);
  for (const n of ['blink', 'happy', 'sleep', 'wide', 'twitch', 'fluffCheeks', 'fluffTail']) assert.ok(targets.includes(n), n);
  assert.equal(gltf.skins.length, 1);
  assert.ok(statSync(GLB).size <= 1.5e6);
});

test('every clip is animated, has a sane length, and does not key the face', () => {
  const gltf = readGlbJson(GLB);
  for (const a of gltf.animations) {
    assert.ok(a.channels.length > 0, a.name + ' has channels');
    assert.ok(a.channels.every(c => c.target.path !== 'weights'), a.name + ' must not key morph weights');
    const times = a.samplers.map(s => gltf.accessors[s.input].max[0]);
    const len = Math.max(...times);
    assert.ok(len >= 0.3 && len <= 6, a.name + ' length ' + len);
  }
});
