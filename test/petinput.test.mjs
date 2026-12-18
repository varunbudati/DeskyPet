import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { cleanPetInput, welcomeTellFor } = require('../src/main/petinput.js');

test('cleanPetInput keeps only the five known types and finite numbers', () => {
  assert.deepEqual(cleanPetInput({ type: 'pin', x: 10, y: NaN, id: 5 }), { type: 'pin', id: undefined, x: 10, y: undefined });
  assert.deepEqual(cleanPetInput({ type: 'pet', id: 'molly' }), { type: 'pet', id: 'molly', x: undefined, y: undefined });
  for (const bad of [null, undefined, 'pet', {}, { type: 'quit' }, { type: 'toString' }]) assert.equal(cleanPetInput(bad), null);
});
test('welcomeTellFor: pet needs a string id; drop needs a cat that was held; nothing else is told', () => {
  assert.equal(welcomeTellFor({ type: 'pet', id: 'molly' }, false), 'pet');
  assert.equal(welcomeTellFor({ type: 'pet' }, false), null);
  assert.equal(welcomeTellFor({ type: 'pet', id: 7 }, false), null);
  assert.equal(welcomeTellFor({ type: 'release' }, true), 'drop');
  assert.equal(welcomeTellFor({ type: 'release' }, false), null);
  assert.equal(welcomeTellFor({ type: 'grab', id: 'molly' }, true), null);
});
test('main.js uses the module for pet:input', () => {
  const src = readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
  assert.ok(src.includes("require('./petinput.js')") && src.includes('welcomeTellFor('));
  assert.ok(!/ev\.type === 'pet' && typeof ev\.id === 'string'/.test(src), 'the inline guard is gone');
});
