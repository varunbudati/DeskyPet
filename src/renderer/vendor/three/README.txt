three.js 0.187.0 (MIT, see LICENSE), vendored so the overlay loads it from app:// under script-src 'self'.
These files are generated: do not edit. Regenerate with:  npm install && npm run vendor-three
Kept unminified on purpose (owner decision); the folder is capped at 2.5 MB, checked by the tool.
(tools/vendor-three.mjs copies them from node_modules/three and rewrites the bare 'three' and
relative addon imports to ./ paths.)
