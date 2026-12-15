// Copies the few three.js files the 3D look needs into src/renderer/vendor/three/
// (flat, plain ES modules importing each other by relative path, so they load
// under script-src 'self' and ship in the packaged app). Idempotent; fails loudly
// when an expected file or import is missing. Run: npm run vendor-three
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', 'three');
const out = join(root, 'src', 'renderer', 'vendor', 'three');

// [source path inside the three package, name in the vendor folder]
const FILES = [
  ['build/three.module.js', 'three.module.js'],
  ['build/three.core.js', 'three.core.js'],
  ['examples/jsm/loaders/GLTFLoader.js', 'GLTFLoader.js'],
  ['examples/jsm/utils/SkeletonUtils.js', 'SkeletonUtils.js'],
  ['examples/jsm/utils/BufferGeometryUtils.js', 'BufferGeometryUtils.js'],
  ['LICENSE', 'LICENSE'],
];
const flat = new Map(FILES.map(([, name]) => [name, true]));

const pkg = JSON.parse(readFileSync(join(src, 'package.json'), 'utf8'));
if (pkg.version !== '0.187.0') throw new Error(`three ${pkg.version} installed, expected exactly 0.187.0 (npm install)`);

// Every module specifier in `code`, rewritten: 'three' -> ./three.module.js,
// '../utils/X.js' or './X.js' -> ./X.js. Anything else is an error.
function rewrite(name, code) {
  return code.replace(/^((?:import\b[^'"\n]*|\})\s*from\s*)(['"])([^'"]+)\2/gm, (m, pre, q, spec) => {
    if (spec === 'three') return `${pre}${q}./three.module.js${q}`;
    const base = spec.split('/').pop();
    if (/^\.{1,2}\//.test(spec) && flat.has(base)) return `${pre}${q}./${base}${q}`;
    throw new Error(`${name}: unexpected import '${spec}' (add its file to FILES)`);
  });
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const [from, name] of FILES) {
  const p = join(src, from);
  if (!existsSync(p)) throw new Error(`missing in three package: ${from}`);
  let text = readFileSync(p, 'utf8');
  if (name.endsWith('.js')) text = rewrite(name, text);
  writeFileSync(join(out, name), text);
}
writeFileSync(join(out, 'README.txt'),
`three.js ${pkg.version} (MIT, see LICENSE), vendored so the overlay loads it from app:// under script-src 'self'.
These files are generated: do not edit. Regenerate with:  npm install && npm run vendor-three
Kept unminified on purpose (owner decision); the folder is capped at 2.5 MB, checked by the tool.
(tools/vendor-three.mjs copies them from node_modules/three and rewrites the bare 'three' and
relative addon imports to ./ paths.)
`);
const CAP = 2.5 * 1048576; // owner decision: unminified three.js, folder capped at 2.5 MB
let total = 0;
for (const f of readdirSync(out)) total += statSync(join(out, f)).size;
if (total > CAP) throw new Error(`vendor folder is ${(total / 1048576).toFixed(2)} MB, over the 2.5 MB cap`);
console.log(`vendored three ${pkg.version}: ${readdirSync(out).length} files, ${(total / 1048576).toFixed(2)} MB -> ${out}`);
