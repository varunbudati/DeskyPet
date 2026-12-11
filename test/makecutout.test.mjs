import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../tools/make_cutout.py', import.meta.url));
const pythonWithPillow = () => {
  for (const exe of ['python', 'python3']) {
    const r = spawnSync(exe, ['-c', 'import PIL'], { encoding: 'utf8' });
    if (!r.error && r.status === 0) return exe;
  }
  return null;
};

// register_pose is what --add-to-states runs: called straight, with no photo to cut out.
const PROGRAM = `
import importlib.util, json, sys
from pathlib import Path
spec = importlib.util.spec_from_file_location("make_cutout", sys.argv[1])
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
d = Path(sys.argv[2])
m.register_pose(d, "Testy", "sit-a", {"file": "photos/sit-a.png", "h": 100, "facing": 0}, ["sit"])
m.register_pose(d, "Testy", "sit-b", {"file": "photos/sit-b.png", "h": 90, "facing": 0}, [], ["sit", "walk"])
m.register_pose(d, "Testy", "sit-b", {"file": "photos/sit-b.png", "h": 90, "facing": 0}, [], ["sit"])
m.register_pose(d, "Testy", "sit-c", {"file": "photos/sit-c.png", "h": 80, "facing": 0}, ["stand"])
print(json.dumps(json.load(open(d / "cat.json"))["photos"]["states"]))
`;

test('--add-to-states appends a pose to a state list (once) and --states replaces', t => {
  const py = pythonWithPillow();
  if (!py) { t.skip('no Python with Pillow on this machine'); return; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'makecutout-'));
  try {
    const dir = path.join(tmp, 'testy');
    fs.mkdirSync(dir);
    const r = spawnSync(py, ['-I', '-c', PROGRAM, script, dir], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), { sit: ['sit-a', 'sit-b'], walk: 'sit-b', stand: 'sit-c' });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
