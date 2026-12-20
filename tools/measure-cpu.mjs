// CPU measurement for the looks: runs headless Chrome on tools/sim.html and measures
//   - the renderer's main-thread time (DevTools Performance.getMetrics: TaskDuration, ScriptDuration), and
//   - the total CPU seconds of every process of that Chrome instance (found by its throwaway --user-data-dir),
// over a 60 s window after a 5 s settle. Windows only (uses PowerShell for the process times).
//   node tools/measure-cpu.mjs --look pixel|3d [--size L] [--cats 6, the only count the simulator honours] [--fps3d 12|20|30|60] [--runs 3] [--port 8765] [--extra 'sleepall=1&restms=1000'  (more sim.html query params)] [--gpu auto|on|off] [--seconds 60] [--width 1600] [--height 900]
// --gpu on tries a hardware-backed WebGL (ANGLE/D3D11); off forces SwiftShader (CPU WebGL, pessimistic).
// Prints per-run lines and the medians as one JSON line. Serves the repo itself unless port 8765 answers.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const look = arg('look', 'pixel'), size = arg('size', 'L'), cats = arg('cats', '6'), fps3d = arg('fps3d', '30');
const runs = +arg('runs', 3), gpu = arg('gpu', 'auto'), seconds = +arg('seconds', 60), settle = 5;
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = +arg('port', 8765), extra = arg('extra', ''), root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

async function up() { try { await fetch(`http://127.0.0.1:${PORT}/`); return true; } catch { return false; } }

// Sum of CPU seconds over the processes whose command line mentions the user-data-dir token.
function cpuByType(token) {
  const ps = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${token}*' } | ForEach-Object { $x = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; if ($x) { $t = if ($_.CommandLine -match '--type=([a-z-]+)') { $matches[1] } else { 'browser' }; "$t $($x.TotalProcessorTime.TotalSeconds)" } }`;
  const r = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' });
  const by = {};
  for (const line of r.stdout.trim().split(/\r?\n/)) { const [t, v] = line.split(' '); if (t && v) by[t] = (by[t] || 0) + parseFloat(v); }
  return by;
}
const cpuSeconds = token => Object.values(cpuByType(token)).reduce((a, b) => a + b, 0);
function killTree(token) {
  const ps = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${token}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  spawnSync('powershell', ['-NoProfile', '-Command', ps]);
}

async function once(n) {
  const dir = mkdtempSync(join(tmpdir(), 'petcpu-'));
  const token = dir.split(/[\\/]/).pop();
  const flags = gpu === 'off' ? ['--disable-gpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader']
    : ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'];
  const url = `http://127.0.0.1:${PORT}/tools/sim.html?look=${look}&size=${size}&cats=${cats}&activity=playful&fps3d=${fps3d}${extra ? '&' + extra : ''}`;
  const port = 9300 + n + Math.floor(Math.random() * 500);
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, '--no-first-run',
    `--window-size=${arg('width', '1600')},${arg('height', '900')}`, '--disable-background-timer-throttling', ...flags, url], { stdio: 'ignore' });
  try {
    let ws;
    for (let i = 0; i < 60 && !ws; i++) {
      await sleep(500);
      try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); ws = l.find(t => t.type === 'page')?.webSocketDebuggerUrl; } catch {}
    }
    if (!ws) throw new Error('chrome did not start');
    const sock = new WebSocket(ws); await new Promise((r, j) => { sock.onopen = r; sock.onerror = j; });
    let id = 0; const wait = new Map();
    sock.onmessage = e => { const m = JSON.parse(e.data); wait.get(m.id)?.(m); };
    const send = (method, params = {}) => new Promise(r => { const i = ++id; wait.set(i, r); sock.send(JSON.stringify({ id: i, method, params })); });
    await send('Performance.enable');
    const gl = (await send('Runtime.evaluate', { returnByValue: true, expression: `(() => { const c = document.createElement('canvas').getContext('webgl'); if (!c) return 'none'; const e = c.getExtension('WEBGL_debug_renderer_info'); return e ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown'; })()` })).result.result.value;
    await sleep(settle * 1000);
    const m = async () => Object.fromEntries((await send('Performance.getMetrics')).result.metrics.map(x => [x.name, x.value]));
    const a = await m(), t0 = cpuByType(token);
    await sleep(seconds * 1000);
    const b = await m(), t1 = cpuByType(token);
    const c0 = Object.values(t0).reduce((x, y) => x + y, 0), c1 = Object.values(t1).reduce((x, y) => x + y, 0);
    const byType = Object.fromEntries(Object.keys(t1).map(k => [k, +((t1[k] - (t0[k] || 0))).toFixed(2)]));
    sock.close();
    return { renderer: gl, taskMs: (b.TaskDuration - a.TaskDuration) * 1000, scriptMs: (b.ScriptDuration - a.ScriptDuration) * 1000, totalCpuS: c1 - c0, byType };
  } finally {
    killTree(token); try { chrome.kill(); } catch {}
    await sleep(1000);
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

let server = null;
if (!(await up())) {
  server = spawn('python', ['tools/serve.py', String(PORT)], { cwd: root, stdio: 'ignore' });
  for (let i = 0; i < 20 && !(await up()); i++) await sleep(500);
}
try {
  const res = [];
  for (let i = 0; i < runs; i++) {
    const r = await once(i); res.push(r);
    console.log(`run ${i + 1}: renderer=${r.renderer} taskMs=${r.taskMs.toFixed(0)} scriptMs=${r.scriptMs.toFixed(0)} totalCpuS=${r.totalCpuS.toFixed(2)} ${JSON.stringify(r.byType)}`);
  }
  console.log(JSON.stringify({ extra, look, size, cats: +cats, fps3d: +fps3d, gpu, seconds, renderer: res[0].renderer, taskMs: median(res.map(r => r.taskMs)), scriptMs: median(res.map(r => r.scriptMs)), totalCpuS: median(res.map(r => r.totalCpuS)), rendererCpuS: median(res.map(r => r.byType.renderer || 0)) }));
} finally {
  if (server) server.kill();
}
